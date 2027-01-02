import AppKit
import AVKit
import AVFoundation
import WebKit
import Foundation
import Darwin

private func canonicalPath(_ path:String)->String? {
    guard let p=realpath(path,nil) else{return nil};defer{free(p)};return String(cString:p)
}

struct InstalledTool:Decodable {let id:String;let version:String}
struct LibraryProvenance:Decodable,Equatable {let status:String;let count:Int}
struct LibraryTool:Decodable,Equatable {let id:String;let title:String;let version:String;let license:String;let digest:String;let previewable:Bool;let signedProvenance:LibraryProvenance?}
struct StarterSection:Decodable {let key:String;let label:String;let example:String}
struct StarterTemplate:Decodable {let id:String;let title:String;let description:String;let sections:[StarterSection]}
struct StarterForm:Equatable {let templateId:String;let id:String;let version:String;let title:String;let license:String;let values:[String:String]}
struct CanvasLiteralForm:Equatable {let id:String;let version:String;let title:String;let text:String;let license:String}
struct CanvasExportForm:Equatable {let title:String;let description:String;let author:String;let license:String;let theme:String;let swapped:Bool;let expanded:Bool;let includeCandidate:Bool}
struct BoardRect:Decodable,Equatable {
    let x:Int,y:Int,w:Int,h:Int
    var valid:Bool{x>=0 && y>=0 && x<=900 && y<=900 && w>=100 && h>=100 && w<=1000-x && h<=1000-y}
    var wire:[String:Int]{["x":x,"y":y,"w":w,"h":h]}
    func adjusted(dx:Int,dy:Int,resize:Bool)->BoardRect {
        let dx=max(-1000,min(1000,dx)),dy=max(-1000,min(1000,dy))
        if resize{return BoardRect(x:x,y:y,w:max(100,min(1000-x,w+dx)),h:max(100,min(1000-y,h+dy)))}
        return BoardRect(x:max(0,min(1000-w,x+dx)),y:max(0,min(1000-h,y+dy)),w:w,h:h)
    }
}
struct BoardItem:Decodable,Equatable { let id:String;let digest:String;let size:String;let title:String;let text:String;let rect:BoardRect? }
// Full exact text of the explicitly selected local card. Separate from action
// details (which may carry a pending exact review); never a host request.
final class CanvasSelectedReader:NSScrollView {
    let detail:NSTextView
    init(){
        let frame=NSRect(x:0,y:0,width:520,height:144)
        detail=NSTextView(frame:frame)
        super.init(frame:frame)
        hasVerticalScroller=true;autohidesScrollers=false;borderType = .lineBorder
        detail.isEditable=false;detail.isSelectable=true;detail.isRichText=false
        detail.isAutomaticLinkDetectionEnabled=false
        detail.isVerticallyResizable=true;detail.isHorizontallyResizable=false
        detail.autoresizingMask=[.width];detail.textContainerInset=NSSize(width:12,height:8)
        detail.font = .systemFont(ofSize:ParadiseTheme.bodySize);detail.backgroundColor=ParadiseTheme.surface;detail.textColor=ParadiseTheme.text
        detail.setAccessibilityLabel("Complete selected tool text")
        detail.textContainer?.widthTracksTextView=true
        detail.textContainer?.containerSize=NSSize(width:520,height:900_000)
        detail.minSize=NSSize(width:0,height:144);detail.maxSize=NSSize(width:900_000,height:900_000)
        documentView=detail;heightAnchor.constraint(equalToConstant:144).isActive=true;isHidden=true
    }
    required init?(coder:NSCoder){return nil}
    func show(_ row:BoardItem?){
        guard let row=row,row.rect?.valid==true,!row.text.isEmpty,row.text.utf8.prefix(1025).count<=1024 else{clear();return}
        if detail.string != row.text{detail.string=row.text;detail.setSelectedRange(NSRange(location:0,length:0));contentView.scroll(to:.zero);reflectScrolledClipView(contentView)}
        isHidden=false
    }
    func clear(){isHidden=true;detail.string="";detail.setSelectedRange(NSRange(location:0,length:0))}
    static func selfTest()->Bool{
        let reader=CanvasSelectedReader(),literal="Exact long card\n"+String(repeating:"界",count:300)
        let row=BoardItem(id:"fixture",digest:"fixture",size:"compact",title:"Exact long card",text:literal,rect:BoardRect(x:0,y:0,w:100,h:100))
        reader.show(row)
        guard !reader.isHidden,reader.detail.string==literal,!reader.detail.isEditable,reader.detail.isSelectable else{return false}
        reader.show(BoardItem(id:"fixture",digest:"fixture",size:"compact",title:"oversized",text:String(repeating:"x",count:1025),rect:row.rect))
        return reader.isHidden && reader.detail.string.isEmpty
    }
}
struct BoardHistoryItem:Decodable {let entryId:String;let actor:String;let kind:String;let undoOf:String?;let undone:Bool?}

// The camera is view-only. Coordinates in board files remain integer 0...1000;
// normalized offsets keep pan stable when a window changes size. Neither camera
// nor pointer motion is a host mutation or a private persisted recording.
struct BoardCamera:Equatable {
    private(set) var zoom:CGFloat=1
    private(set) var offset=NSPoint.zero
    private static func finite(_ p:NSPoint)->Bool{p.x.isFinite && p.y.isFinite}
    private static func usable(_ v:NSRect)->Bool{v.width.isFinite && v.height.isFinite && v.width>0 && v.height>0 && finite(v.origin)}
    private mutating func clampOffset(){
        offset.x=max(1-zoom,min(0,offset.x));offset.y=max(1-zoom,min(0,offset.y))
    }
    func screen(_ world:NSPoint,in viewport:NSRect)->NSPoint?{
        guard Self.usable(viewport),Self.finite(world) else{return nil}
        let p=NSPoint(x:viewport.minX+(world.x/1000*zoom+offset.x)*viewport.width,y:viewport.minY+(world.y/1000*zoom+offset.y)*viewport.height)
        return Self.finite(p) ? p : nil
    }
    func world(_ screen:NSPoint,in viewport:NSRect)->NSPoint?{
        guard Self.usable(viewport),Self.finite(screen) else{return nil}
        let p=NSPoint(x:((screen.x-viewport.minX)/viewport.width-offset.x)/zoom*1000,y:((screen.y-viewport.minY)/viewport.height-offset.y)/zoom*1000)
        return Self.finite(p) ? p : nil
    }
    func frame(_ rect:BoardRect,in viewport:NSRect)->NSRect{
        guard rect.valid,let origin=screen(NSPoint(x:CGFloat(rect.x),y:CGFloat(rect.y)),in:viewport),let end=screen(NSPoint(x:CGFloat(rect.x+rect.w),y:CGFloat(rect.y+rect.h)),in:viewport) else{return .zero}
        return NSRect(origin:origin,size:NSSize(width:end.x-origin.x,height:end.y-origin.y))
    }
    mutating func scale(by factor:CGFloat,at point:NSPoint,in viewport:NSRect){
        guard factor.isFinite,factor>0,viewport.contains(point),let anchor=world(point,in:viewport) else{return}
        let next=max(1,min(4,zoom*factor));guard next != zoom else{return}
        offset=NSPoint(x:(point.x-viewport.minX)/viewport.width-anchor.x/1000*next,y:(point.y-viewport.minY)/viewport.height-anchor.y/1000*next)
        zoom=next;clampOffset()
    }
    mutating func pan(by delta:NSPoint,in viewport:NSRect){
        guard Self.usable(viewport),Self.finite(delta) else{return}
        offset.x+=delta.x/viewport.width;offset.y+=delta.y/viewport.height;clampOffset()
    }
}

// Geometry previews are disposable, not authoritative. Only releasing a move
// or resize emits one intent carrying the revision observed at gesture start.
final class SpatialBoardView:NSView {
    private let interactionLatency=ParadiseLatencyProbe()
    private var items:[BoardItem]=[]
    // Selection is a transient presentation layer: lift the selected card so
    // its text and resize handle are not obscured. Hit testing uses this exact
    // same order; durable board geometry and ordering are never rewritten.
    private var presentationItems:[BoardItem]{
        guard let selected=selected,let front=items.first(where:{$0.id==selected}) else{return items}
        return items.filter{$0.id != selected}+[front]
    }
    private var revision:String?
    private var boardActive=false
    private var legacyText:String?
    private var legacyHeld=false
    private var camera=BoardCamera()
    private var drag:(id:String,origin:NSPoint,base:BoardRect,preview:BoardRect,resize:Bool,revision:String)?
    private var panGesture:(origin:NSPoint,base:BoardCamera)?
    private var spaceHeld=false
    var selected:String? {didSet{if oldValue != selected{updateAccessibility();needsDisplay=true}}}
    var enabled=true {didSet{if oldValue != enabled{if !enabled{cancelGesture()};needsDisplay=true}}}
    var snapping=false {didSet{if oldValue != snapping{cancelGesture();needsDisplay=true}}}
    var onSelect:((String)->Void)?
    var onGeometry:((String,BoardRect,String)->Void)?
    var onCamera:((CGFloat)->Void)?
    override var isFlipped:Bool{true}
    override var acceptsFirstResponder:Bool{true}
    override init(frame:NSRect){super.init(frame:frame);setAccessibilityElement(true);setAccessibilityRole(.group);updateAccessibility()}
    required init?(coder:NSCoder){return nil}
    func update(_ rows:[BoardItem],revision:String?,active:Bool=true,legacyText:String?=nil,legacyHeld:Bool=false){
        let validRows=rows.filter{$0.rect?.valid==true}
        let text=(!active && !legacyHeld && (legacyText?.utf8.count ?? 0)<=1024) ? legacyText:nil
        let held = !active && (legacyHeld || (legacyText?.utf8.count ?? 0)>1024)
        guard validRows != items || self.revision != revision || active != boardActive || text != self.legacyText || held != self.legacyHeld else{return}
        cancelGesture();items=validRows;self.revision=revision
        if boardActive != active{showCamera(BoardCamera())}
        boardActive=active;self.legacyText=text;self.legacyHeld=held
        if !items.contains(where:{$0.id==selected}){selected=items.last?.id}
        updateAccessibility();needsDisplay=true
    }
    @discardableResult private func cancelGesture()->Bool{
        let active=drag != nil || panGesture != nil
        drag=nil
        if let pan=panGesture{camera=pan.base;onCamera?(camera.zoom)}
        panGesture=nil;spaceHeld=false
        if active{needsDisplay=true};return active
    }
    private func updateAccessibility(){
        let title=items.first(where:{$0.id==selected})?.title ?? (!boardActive && legacyHeld ? "Original Canvas preview unavailable":(!boardActive && legacyText != nil ? "Original Canvas, read-only":"No tool selected"))
        let position=items.firstIndex(where:{$0.id==selected}).map{" Tool \($0+1) of \(items.count)."} ?? ""
        setAccessibilityLabel("Canvas spatial arrangement. "+title+"."+position+" Brackets choose a tool; arrow keys move, Shift-arrows resize, Option-arrows pan; plus and minus zoom, zero fits the board, Escape cancels.")
        if window?.firstResponder===self{NSAccessibility.post(element:self,notification:.valueChanged)}
    }
    private var viewport:NSRect{bounds.insetBy(dx:ParadiseTheme.spaceSM,dy:ParadiseTheme.spaceSM)}
    private func frame(_ r:BoardRect)->NSRect{camera.frame(r,in:viewport)}
    private func handle(_ f:NSRect)->NSRect{NSRect(x:f.maxX-12,y:f.maxY-12,width:12,height:12)}
    private func showCamera(_ next:BoardCamera){
        guard next != camera else{return};interactionLatency.begin();camera=next;onCamera?(camera.zoom);needsDisplay=true
    }
    func zoom(by factor:CGFloat,at anchor:NSPoint?=nil){
        guard enabled,drag==nil,panGesture==nil else{return};var next=camera
        next.scale(by:factor,at:anchor ?? NSPoint(x:viewport.midX,y:viewport.midY),in:viewport);showCamera(next)
    }
    func fitBoard(){guard enabled else{return};cancelGesture();showCamera(BoardCamera())}
    func panBy(dx:CGFloat,dy:CGFloat){
        guard enabled,drag==nil,panGesture==nil else{return};var next=camera
        next.pan(by:NSPoint(x:dx,y:dy),in:viewport);showCamera(next)
    }
    private func step(_ value:CGFloat)->Int{Int(max(-1000,min(1000,value)).rounded())}
    private func snapDelta(_ delta:Int,base:Int)->Int{((base+delta+1000)/25*25 + ((base+delta+1000)%25>=13 ? 25:0))-1000-base}
    private func drawGrid(in v:NSRect){
        guard snapping,v.width>0,v.height>0 else{return}
        let grid=NSBezierPath();grid.lineWidth=0.7
        for i in stride(from:0,through:1000,by:25){
            if let a=camera.screen(NSPoint(x:CGFloat(i),y:0),in:v),let b=camera.screen(NSPoint(x:CGFloat(i),y:1000),in:v){grid.move(to:a);grid.line(to:b)}
            if let a=camera.screen(NSPoint(x:0,y:CGFloat(i)),in:v),let b=camera.screen(NSPoint(x:1000,y:CGFloat(i)),in:v){grid.move(to:a);grid.line(to:b)}
        }
        ParadiseTheme.secondary.withAlphaComponent(0.16).setStroke();grid.stroke()
    }
    private func drawGuides(in v:NSRect){
        guard snapping,let d=drag,d.preview != d.base else{return}
        let f=frame(d.preview),guide=NSBezierPath();guide.lineWidth=0.75
        for x in [f.minX,f.maxX]{guide.move(to:NSPoint(x:x,y:v.minY));guide.line(to:NSPoint(x:x,y:v.maxY))}
        for y in [f.minY,f.maxY]{guide.move(to:NSPoint(x:v.minX,y:y));guide.line(to:NSPoint(x:v.maxX,y:y))}
        ParadiseTheme.focus.withAlphaComponent(0.6).setStroke();guide.stroke()
    }
    override func draw(_ dirtyRect:NSRect){
        super.draw(dirtyRect)
        let v=viewport;guard v.width>0,v.height>0 else{interactionLatency.cancel();return}
        defer{interactionLatency.finish()}
        let outline=NSBezierPath(roundedRect:v,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
        ParadiseTheme.background.setFill();outline.fill()
        NSGraphicsContext.saveGraphicsState();outline.addClip();drawGrid(in:v)
        if items.isEmpty{
            let attrs:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:ParadiseTheme.bodySize,weight:.medium),.foregroundColor:ParadiseTheme.secondary]
            if !boardActive && (legacyText != nil || legacyHeld){
                let box=v.insetBy(dx:ParadiseTheme.spaceLG,dy:ParadiseTheme.spaceLG)
                if box.width>24 && box.height>100{
                    let path=NSBezierPath(roundedRect:box,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
                    ParadiseTheme.surface.setFill();path.fill();ParadiseTheme.border.setStroke();path.lineWidth=1;path.stroke()
                    ("Original Canvas · read-only" as NSString).draw(in:NSRect(x:box.minX+12,y:box.minY+12,width:box.width-24,height:22),withAttributes:attrs)
                    let body=legacyHeld ? "The original projection is held. Its preview is unavailable until you review it.":(legacyText ?? "")
                    let bodyStyle:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:ParadiseTheme.bodySize),.foregroundColor:ParadiseTheme.text]
                    NSGraphicsContext.saveGraphicsState();NSBezierPath(rect:box.insetBy(dx:8,dy:8)).addClip()
                    (body as NSString).draw(in:NSRect(x:box.minX+12,y:box.minY+42,width:box.width-24,height:box.height-54),withAttributes:bodyStyle)
                    NSGraphicsContext.restoreGraphicsState()
                }
            }else{("Make it yours. Add or create a tool above." as NSString).draw(at:NSPoint(x:v.minX+16,y:v.minY+16),withAttributes:attrs)}
        }
        for item in presentationItems {
            guard let r=item.rect else{continue}
            let shown=drag.flatMap{$0.id==item.id ? $0.preview:nil} ?? r
            let f=frame(shown)
            guard f.width>0,f.height>0,f.intersects(v),f.insetBy(dx:-2,dy:-2).intersects(dirtyRect) else{continue}
            ParadiseTheme.surface.setFill();let path=NSBezierPath(roundedRect:f,xRadius:ParadiseTheme.spaceSM,yRadius:ParadiseTheme.spaceSM);path.fill()
            (selected==item.id ? ParadiseTheme.focus:ParadiseTheme.border).setStroke();path.lineWidth=selected==item.id ? 2:1;path.stroke()
            if f.width>20 && f.height>20{
                NSGraphicsContext.saveGraphicsState();NSBezierPath(rect:f.insetBy(dx:4,dy:4)).addClip()
                let attrs:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:ParadiseTheme.metadataSize,weight:.semibold),.foregroundColor:ParadiseTheme.text]
                (item.title as NSString).draw(in:NSRect(x:f.minX+8,y:f.minY+8,width:f.width-16,height:18),withAttributes:attrs)
                if f.height>42 {
                    let body=item.text.split(separator:"\n",omittingEmptySubsequences:false).dropFirst().joined(separator:"\n")
                    let bodyAttrs:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:ParadiseTheme.metadataSize),.foregroundColor:ParadiseTheme.secondary]
                    (body as NSString).draw(in:NSRect(x:f.minX+8,y:f.minY+29,width:f.width-16,height:f.height-37),withAttributes:bodyAttrs)
                }
                NSGraphicsContext.restoreGraphicsState()
            }
            if selected==item.id {ParadiseTheme.focus.setFill();NSBezierPath(rect:handle(f)).fill()}
        }
        drawGuides(in:v);NSGraphicsContext.restoreGraphicsState()
        (window?.firstResponder===self ? ParadiseTheme.focus:ParadiseTheme.border).setStroke()
        outline.lineWidth=window?.firstResponder===self ? 2:1;outline.stroke()
    }
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
    override func viewDidHide(){super.viewDidHide();interactionLatency.cancel()}
    func reportResponsiveness(){interactionLatency.report("canvas-preview-draw")}
    override func becomeFirstResponder()->Bool{let accepted=super.becomeFirstResponder();if accepted{needsDisplay=true};return accepted}
    override func resignFirstResponder()->Bool{let accepted=super.resignFirstResponder();if accepted{cancelGesture();needsDisplay=true};return accepted}
    override func mouseDown(with event:NSEvent){
        guard enabled,viewport.width>0,viewport.height>0 else{return}
        let point=convert(event.locationInWindow,from:nil)
        guard viewport.contains(point),let origin=camera.world(point,in:viewport) else{return}
        window?.makeFirstResponder(self)
        if !spaceHeld,let revision=revision,let item=presentationItems.reversed().first(where:{if let r=$0.rect{return frame(r).contains(point)};return false}),let base=item.rect{
            let resize=selected==item.id && handle(frame(base)).contains(point)
            interactionLatency.begin();selected=item.id;onSelect?(item.id)
            drag=(item.id,origin,base,base,resize,revision);needsDisplay=true
        }else{panGesture=(point,camera)}
    }
    override func mouseDragged(with event:NSEvent){
        guard enabled else{return};let point=convert(event.locationInWindow,from:nil)
        if let pan=panGesture{var next=pan.base;next.pan(by:NSPoint(x:point.x-pan.origin.x,y:point.y-pan.origin.y),in:viewport);showCamera(next);return}
        guard var d=drag,d.revision==revision,let world=camera.world(point,in:viewport) else{return}
        var dx=step(world.x-d.origin.x),dy=step(world.y-d.origin.y)
        if snapping {if dx != 0{dx=snapDelta(dx,base:d.resize ? d.base.x+d.base.w:d.base.x)};if dy != 0{dy=snapDelta(dy,base:d.resize ? d.base.y+d.base.h:d.base.y)}}
        let previous=d.preview
        d.preview=d.base.adjusted(dx:dx,dy:dy,resize:d.resize);drag=d
        if previous != d.preview {
            interactionLatency.begin()
            if snapping{needsDisplay=true}else{setNeedsDisplay(frame(previous).union(frame(d.preview)).insetBy(dx:-3,dy:-3))}
        }
    }
    override func mouseUp(with event:NSEvent){
        mouseDragged(with:event)
        if panGesture != nil{panGesture=nil;return}
        guard enabled,let d=drag,d.revision==revision else{cancelGesture();return};drag=nil;needsDisplay=true
        if d.preview != d.base {onGeometry?(d.id,d.preview,d.revision)}
    }
    override func magnify(with event:NSEvent){let point=convert(event.locationInWindow,from:nil);if viewport.contains(point){zoom(by:max(0.5,min(2,1+event.magnification)),at:point)}}
    override func scrollWheel(with event:NSEvent){
        let point=convert(event.locationInWindow,from:nil)
        guard enabled,event.modifierFlags.contains(.command),viewport.contains(point) else{super.scrollWheel(with:event);return}
        zoom(by:exp(max(-0.25,min(0.25,event.scrollingDeltaY*0.025))),at:point)
    }
    func nudge(dx:Int,dy:Int,resize:Bool){
        guard enabled,drag==nil,panGesture==nil,let id=selected,let row=items.first(where:{$0.id==id}),let base=row.rect,let revision=revision else{return}
        let sx=snapping && dx != 0 ? snapDelta(dx,base:resize ? base.x+base.w:base.x):dx
        let sy=snapping && dy != 0 ? snapDelta(dy,base:resize ? base.y+base.h:base.y):dy
        let next=base.adjusted(dx:sx,dy:sy,resize:resize)
        if next != base {onGeometry?(id,next,revision)}
    }
    // Selection is presentation-only and follows the existing authoritative
    // item order, not the lifted drawing order. No geometry or review changes.
    private func chooseAdjacent(_ direction:Int){
        guard enabled,boardActive,revision != nil,drag==nil,panGesture==nil,!items.isEmpty else{return}
        let next:Int
        if let current=items.firstIndex(where:{$0.id==selected}){
            next=(current+direction+items.count)%items.count
        }else{next=direction>0 ? 0:items.count-1}
        let id=items[next].id
        guard id != selected else{return}
        interactionLatency.begin();selected=id;onSelect?(id)
    }
    static func selectionAccessibilitySelfTest()->Bool{
        let board=SpatialBoardView(frame:NSRect(x:0,y:0,width:440,height:240))
        let rows=(0..<3).map{BoardItem(id:"tool-\($0)",digest:"fixture",size:"fixture",title:"Tool \($0)",text:"fixture",rect:BoardRect(x:$0*100,y:0,w:100,h:100))}
        board.update(rows,revision:"fixture")
        var selected:[String]=[],geometry=0
        board.onSelect={selected.append($0)};board.onGeometry={_,_,_ in geometry+=1}
        guard board.accessibilityRole() == .group,board.selected=="tool-2" else{return false}
        board.chooseAdjacent(1);board.chooseAdjacent(-1)
        guard board.selected=="tool-2",selected==["tool-0","tool-2"],board.items==rows,board.revision=="fixture" else{return false}
        board.enabled=false;board.chooseAdjacent(1)
        board.enabled=true;board.update(rows,revision:nil);board.chooseAdjacent(1)
        return selected.count==2 && geometry==0 && board.accessibilityLabel()?.contains("Tool 3 of 3")==true
    }
    override func keyDown(with event:NSEvent){
        if event.modifierFlags.intersection([.command,.control,.option,.shift]).isEmpty{
            if event.charactersIgnoringModifiers=="["{chooseAdjacent(-1);return}
            if event.charactersIgnoringModifiers=="]"{chooseAdjacent(1);return}
        }
        if event.keyCode==53 {cancelGesture();return}
        if event.keyCode==49 {spaceHeld=true;return}
        if event.charactersIgnoringModifiers=="+" || event.charactersIgnoringModifiers=="=" {zoom(by:1.25);return}
        if event.charactersIgnoringModifiers=="-" {zoom(by:0.8);return}
        if event.charactersIgnoringModifiers=="0" {fitBoard();return}
        let delta:(Int,Int)
        switch event.keyCode{case 123:delta=(-25,0);case 124:delta=(25,0);case 125:delta=(0,25);case 126:delta=(0,-25);default:super.keyDown(with:event);return}
        if event.modifierFlags.contains(.option){panBy(dx:-CGFloat(delta.0),dy:-CGFloat(delta.1));return}
        nudge(dx:delta.0,dy:delta.1,resize:event.modifierFlags.contains(.shift))
    }
    override func keyUp(with event:NSEvent){if event.keyCode==49{spaceHeld=false;return};super.keyUp(with:event)}
}

struct RetainedBoard:Decodable {let digest:String;let title:String;let slots:Int;let arrangementRemix:Bool?;let signedSource:Bool?}
struct AddedBoardOrigin:Decodable {let slotId:String;let widgetDigest:String;let creationId:String;let capsuleDigest:String;let title:String;let publisher:String;var wire:[String:String]{["slotId":slotId,"widgetDigest":widgetDigest,"creationId":creationId,"capsuleDigest":capsuleDigest]}}
struct ToolReply:Decodable { let ok:Bool;let text:String;let count:Int;let reviewTicket:String?;let reviewDigest:String?;let runtimeId:String?;let approvalNonce:String?;let installedId:String?;let placement:String?;let selectedDigest:String?;let items:[InstalledTool]?;let library:[LibraryTool]?;let appearance:String?;let templates:[StarterTemplate]?;let roomURL:String?;let currentDigest:String?;let previousAvailable:Bool?;let exportPath:String?;let canvasExport:CanvasExportReceipt?;let signedReceiptPath:String?;let signedReceiptDigest:String?;let signedSourceId:String?;let signedAncestorCount:Int?;let signedOriginStatus:String?;let signedOriginCount:Int?;let candidateHasWidget:Bool?;let boardItems:[BoardItem]?;let boardRevision:String?;let boardHistory:[BoardHistoryItem]?;let boardDraft:Bool?;let boardPrevious:Bool?;let boardActive:Bool?;let boardLegacyText:String?;let boardLegacyHeld:Bool?;let draftTitle:String?;let draftText:String?;let retainedBoards:[RetainedBoard]?;let retainedBoardDigest:String?;let addedOrigins:[AddedBoardOrigin]? }
final class ToolBridge {
    let child=Process(),input=Pipe(),output=Pipe()
    let queue=DispatchQueue(label:"paradise.workspace.tools")
    private static let requestLimit=12000,responseLimit=50000
    private let timeoutSeconds:UInt64
    private var closed=false
    init(node:String,script:String,root:String,appStore:String,workspace:String,diagnostic:Bool=false,timeoutSeconds:UInt64=45)throws{
        self.timeoutSeconds=max(1,min(120,timeoutSeconds))
        child.executableURL=URL(fileURLWithPath:node)
        child.arguments=[script,root,appStore,workspace];child.environment=["PATH":"/usr/bin:/bin"]
        child.standardInput=input;child.standardOutput=output;child.standardError=diagnostic ? FileHandle.standardError : FileHandle.nullDevice
        try child.run()
        let writeFD=input.fileHandleForWriting.fileDescriptor,readFD=output.fileHandleForReading.fileDescriptor
        guard fcntl(writeFD,F_SETFL,O_NONBLOCK) != -1,fcntl(readFD,F_SETFL,O_NONBLOCK) != -1,
            fcntl(writeFD,F_SETNOSIGPIPE,1) != -1 else{if child.isRunning{child.terminate()};throw NSError(domain:"Paradise",code:6)}
    }
    private func ready(_ fd:Int32,_ events:Int16,deadline:UInt64)throws{
        while true{
            let now=DispatchTime.now().uptimeNanoseconds
            guard now<deadline else{throw NSError(domain:"Paradise",code:7)}
            let millis=Int32(min(1000,(deadline-now+999_999)/1_000_000))
            var p=pollfd(fd:fd,events:events,revents:0)
            let n=Darwin.poll(&p,1,millis)
            if n==0 || (n<0 && errno==EINTR){continue}
            guard n>0,(p.revents & events) != 0 else{throw NSError(domain:"Paradise",code:8)}
            return
        }
    }
    private func failClosed(){
        guard !closed else{return}
        closed=true
        try? input.fileHandleForWriting.close();try? output.fileHandleForReading.close()
        if child.isRunning{child.terminate()}
    }
    func request(_ m:[String:Any],done:@escaping(ToolReply?)->Void){
        queue.async{
            let response:ToolReply?
            do{
                var data=try JSONSerialization.data(withJSONObject:m)
                defer{data.resetBytes(in:0..<data.count)}
                guard !self.closed,data.count<=Self.requestLimit,self.child.isRunning else{throw NSError(domain:"Paradise",code:1)}
                let deadline=DispatchTime.now().uptimeNanoseconds+self.timeoutSeconds*1_000_000_000
                let writeFD=self.input.fileHandleForWriting.fileDescriptor,readFD=self.output.fileHandleForReading.fileDescriptor
                data.append(10)
                var offset=0
                while offset<data.count{
                    try self.ready(writeFD,Int16(POLLOUT),deadline:deadline)
                    let n=data.withUnsafeBytes{raw in Darwin.write(writeFD,raw.baseAddress!.advanced(by:offset),raw.count-offset)}
                    if n<0 && (errno==EINTR || errno==EAGAIN){continue}
                    guard n>0 else{throw NSError(domain:"Paradise",code:2)}
                    offset+=n
                }
                var frame=Data()
                while !frame.contains(10){
                    try self.ready(readFD,Int16(POLLIN),deadline:deadline)
                    var chunk=[UInt8](repeating:0,count:4096)
                    let n=chunk.withUnsafeMutableBytes{raw in Darwin.read(readFD,raw.baseAddress!,raw.count)}
                    if n<0 && (errno==EINTR || errno==EAGAIN){continue}
                    guard n>0,frame.count+n<=Self.responseLimit else{throw NSError(domain:"Paradise",code:3)}
                    frame.append(contentsOf:chunk.prefix(n))
                }
                // Exactly one response per approved request. Extra bytes in the
                // frame cannot be mistaken for another request's response.
                guard frame.last==10,frame.firstIndex(of:10)==frame.count-1 else{throw NSError(domain:"Paradise",code:4)}
                response=try JSONDecoder().decode(ToolReply.self,from:Data(frame.dropLast()))
            }catch{
                self.failClosed()
                response=nil
            }
            DispatchQueue.main.async{done(response)}
        }
    }
    func close(){queue.async{
        // Serialized with any in-flight bounded request. Normal EOF permits
        // the child to run its own shutdown and finish committed state.
        guard !self.closed else{return}
        self.closed=true;try? self.input.fileHandleForWriting.close()
    }}
    deinit{try? input.fileHandleForWriting.close()}
}
// Built-in local preview. It never accepts URLs, opens a remote page, or runs page scripts.
// This is not the separately reviewed agent-controlled Chromium runtime.
final class LocalWebPreview:NSObject,WKNavigationDelegate,WKUIDelegate,NSWindowDelegate {
    let window:NSPanel?
    private(set) var contentSurface:NSView=NSView()
    var onVisibilityChanged:(()->Void)?
    let web:WKWebView
    let details=NSButton(title:"Open local details",target:nil,action:nil)
    let home=NSButton(title:"Home",target:nil,action:nil)
    let close=NSButton(title:"Close",target:nil,action:nil)
    var loaded=false,showingDetails=false
    init(hosted:Bool=false){
        window=hosted ? nil:NSPanel(contentRect:NSRect(x:0,y:0,width:480,height:340),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript=false
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        web=WKWebView(frame:.zero,configuration:config)
        super.init()
        web.navigationDelegate=self;web.uiDelegate=self
        window?.title="Paradise · Offline web preview";window?.delegate=self;window?.isReleasedWhenClosed=false
        for (button,action) in [(home,#selector(showHome)),(details,#selector(showDetails)),(close,#selector(stop))]{button.target=self;button.action=action}
        let row=NSStackView(views:[home,details,close]);row.orientation = .horizontal;row.spacing=8
        let stack=NSStackView(views:[NSTextField(labelWithString:"Local example only · no websites or accounts"),row,web])
        stack.orientation = .vertical;stack.spacing=8;stack.edgeInsets=NSEdgeInsets(top:12,left:12,bottom:12,right:12)
        web.heightAnchor.constraint(greaterThanOrEqualToConstant:220).isActive=true
        web.widthAnchor.constraint(greaterThanOrEqualToConstant:420).isActive=true
        contentSurface=stack
        if let window=window{window.contentView=stack;window.center()}else{contentSurface.isHidden=true}
    }
    static func permits(_ url:URL?)->Bool {url?.absoluteString=="about:blank"}
    func render(detail:Bool){
        loaded=false;showingDetails=detail;web.stopLoading()
        let title=detail ? "Local workspace details" : "Paradise offline preview"
        let text=detail ? "Your tools remain local. This preview does not connect to a website." : "A small native web surface for local content."
        let html="<html><head><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><title>"+title+"</title><style>body{font:16px system-ui;margin:24px;background:#211C21;color:#FAF6F7}h1{color:#F0A6B3}@media(prefers-color-scheme:light){body{background:#FFF8F8;color:#21161A}h1{color:#8C1D2C}}</style></head><body><h1>"+title+"</h1><p>"+text+"</p></body></html>"
        web.loadHTMLString(html,baseURL:URL(string:"about:blank"))
    }
    @objc func showHome(){render(detail:false)}
    @objc func showDetails(){render(detail:true)}
    @objc func stop(){web.stopLoading();loaded=false;if let window=window{window.orderOut(nil)}else{contentSurface.isHidden=true;onVisibilityChanged?()}}
    func show(){if let window=window{window.makeKeyAndOrderFront(nil)}else{contentSurface.isHidden=false;onVisibilityChanged?()};showHome()}
    func windowWillClose(_ n:Notification){web.stopLoading();loaded=false}
    func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        decisionHandler(Self.permits(navigationAction.request.url) && navigationAction.targetFrame?.isMainFrame==true ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,decidePolicyFor navigationResponse:WKNavigationResponse,decisionHandler:@escaping(WKNavigationResponsePolicy)->Void){
        decisionHandler(Self.permits(navigationResponse.response.url) && navigationResponse.isForMainFrame ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){loaded=true}
    func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{nil}
}

// One fixed entry route per launcher destination. No URL, command string or runtime path comes from navigation.
enum WorkspaceRoute:String {
    case catalog, media, browser, templates, canvas, remix
    var index:Int {
        switch self {case .catalog:return 0;case .media:return 1;case .browser:return 2;case .templates,.canvas,.remix:return 3}
    }
}
// One in-window disclosure per actual creative workflow. These contain
// original reviewed controls, not a second copy of data or approval state.
private final class CanvasWorkflowSection:NSStackView {
    private let disclosure=NSButton(title:"",target:nil,action:nil)
    private let body:NSStackView
    var onChange:(()->Void)?
    private let label:String
    private(set) var expanded=false
    init(_ label:String,views:[NSView]){
        self.label=label;body=NSStackView(views:views)
        super.init(frame:.zero)
        orientation = .vertical;alignment = .leading;spacing=ParadiseTheme.spaceSM
        body.orientation = .vertical;body.alignment = .leading;body.spacing=ParadiseTheme.spaceMD
        body.edgeInsets=NSEdgeInsets(top:4,left:12,bottom:12,right:12)
        disclosure.title=label;disclosure.setButtonType(.toggle);disclosure.isBordered=false;disclosure.alignment = .left
        disclosure.imagePosition = .imageLeading;disclosure.imageHugsTitle=true
        disclosure.setAccessibilityLabel(label);disclosure.target=self;disclosure.action=#selector(toggle)
        disclosure.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true
        disclosure.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold)
        addArrangedSubview(disclosure);addArrangedSubview(body)
        body.widthAnchor.constraint(equalTo:widthAnchor).isActive=true
        disclosure.widthAnchor.constraint(equalTo:widthAnchor).isActive=true
        for view in views{
            if let field=view as? NSTextField{
                if field.isBordered{field.widthAnchor.constraint(equalTo:body.widthAnchor,constant:-24).isActive=true}
                else{field.widthAnchor.constraint(lessThanOrEqualTo:body.widthAnchor,constant:-24).isActive=true}
            }
        }
        setExpanded(false)
    }
    required init?(coder:NSCoder){return nil}
    @objc private func toggle(){setExpanded(!expanded)}
    func setExpanded(_ value:Bool){
        expanded=value;body.isHidden = !value;disclosure.state=value ? .on:.off
        disclosure.image=NSImage(systemSymbolName:value ? "chevron.down":"chevron.right",accessibilityDescription:nil)
        disclosure.contentTintColor=ParadiseTheme.heading
        let title=NSAttributedString(string:label,attributes:[.font:disclosure.font ?? NSFont.systemFont(ofSize:ParadiseTheme.labelSize),.foregroundColor:ParadiseTheme.text])
        disclosure.attributedTitle=title;disclosure.attributedAlternateTitle=title
        disclosure.toolTip=value ? "Hide "+label:"Show "+label
        onChange?()
    }
}
final class ToolPanel:NSObject,NSWindowDelegate,NSTabViewDelegate,NSTextFieldDelegate {
    let window:NSWindow
    private let hosted:Bool
    private(set) var contentSurface:NSView=NSView()
    // Hosted tools use the shell's one vertical scroll; standalone tools
    // preserve their bounded tab scroll. The selected tab determines height.
    var onHostedTabChanged:(()->Void)?
    private var hostedTabContents:[NSStackView]=[]
    private var hostedTabHeight:NSLayoutConstraint?
    private var hostedBoardHeight:NSLayoutConstraint?
    private var createWorkflow:CanvasWorkflowSection?
    private var arrangeWorkflow:CanvasWorkflowSection?
    private var shareWorkflow:CanvasWorkflowSection?
    private let signedImport=NSButton(title:"Preview signed creation file…",target:nil,action:nil)
    private let signedRemix=NSButton(title:"Remix signed file…",target:nil,action:nil)
    private let signedReceiptReveal=NSButton(title:"Reveal original signed proof",target:nil,action:nil)
    private let signedReceiptLabel=NSTextField(wrappingLabelWithString:"")
    private var signedReceiptPath:String?,signedReceiptDigest:String?
    private let firstUse=NSStackView()
    private let firstNew=NSButton(title:"Create a tool",target:nil,action:nil)
    private let firstStarter=NSButton(title:"Choose a starter",target:nil,action:nil)
    private let firstLibrary=NSButton(title:"Installed tools",target:nil,action:nil)
    private let firstSigned=NSButton(title:"Open signed file…",target:nil,action:nil)
    private var boardHasLegacy=false
    private let libraryRows=NSStackView()
    private let libraryStatus=NSTextField(wrappingLabelWithString:"Refresh to see your local tools.")
    private let libraryRefresh=NSButton(title:"Refresh installed tools",target:nil,action:nil)
    private let libraryCreate=NSButton(title:"Create a tool",target:nil,action:nil)
    private var libraryItems:[LibraryTool]=[]
    private var libraryLoaded=false
    private var libraryButtons:[NSButton]=[]
    private var libraryOriginLabels:[Int:NSTextField]=[:]
    private var libraryPreviews:[Int:NSTextField]=[:]
    private let boardSummary=NSTextField(labelWithString:"Private Canvas")
    private let newLiteral=NSButton(title:"New tool",target:nil,action:nil)
    private let openArrangeWorkflow=NSButton(title:"Arrange",target:nil,action:nil)
    private let openShareWorkflow=NSButton(title:"Share",target:nil,action:nil)
    private let inlineWebPreviewSlot=NSStackView()
    private let titleLabel=NSTextField(labelWithString:"Tools")
    let player=AVPlayerView()
    let tabs=NSTabView()
    let status=NSTextField(wrappingLabelWithString:"Ready · local tools, no automatic downloads or public sharing")
    let output=NSTextView()
    var tabOutput:[Int:String]=[:],tabStatus:[Int:String]=[:]
    var visibleTab=0
    let search=NSTextField(),forkID=NSTextField(),forkTitle=NSTextField()
    let appearances=NSPopUpButton(),templates=NSPopUpButton(),templateID=NSTextField(),templateTitle=NSTextField(),templateVersion=NSTextField()
    let applyTheme=NSButton(title:"Save appearance",target:nil,action:nil)
    let readTheme=NSButton(title:"Read saved theme",target:nil,action:nil)
    let themePreview=NSTextField(labelWithString:"Sanguine #8C1D2C")
    let themeState=NSTextField(labelWithString:"Saved appearance unknown")
    let licenseChoice=NSPopUpButton()
    let templateDescription=NSTextField(wrappingLabelWithString:"Choose a built-in template to see its sections.")
    let templateSections=NSStackView()
    var sectionFields:[String:NSTextField]=[:]
    var reviewedForm:StarterForm?
    let listTemplates=NSButton(title:"List starter templates",target:nil,action:nil)
    let externalDraft=NSButton(title:"Preview agent draft…",target:nil,action:nil)
    let draftTemplate=NSButton(title:"Preview template",target:nil,action:nil)
    let installTemplate=NSButton(title:"Add to Canvas…",target:nil,action:nil)
    let applyLegacyLayout=NSButton(title:"Apply to Blood preview…",target:nil,action:nil)
    let canvasID=NSTextField(),canvasVersion=NSTextField(),canvasTitle=NSTextField(),canvasText=NSTextField()
    let canvasLicense=NSPopUpButton()
    let canvasState=NSTextField(wrappingLabelWithString:"No reviewed canvas candidate.")
    let canvasStage=NSButton(title:"Preview tool",target:nil,action:nil)
    private let findSavedTool=NSButton(title:"Find saved tool in Arrange",target:nil,action:nil)
    private var savedToolForArrange:String?
    let canvasLayoutImport=NSButton(title:"Preview shared layout…",target:nil,action:nil)
    private var detachedBoard:[String:(NSPanel,NSTextField)]=[:],visibleBoard:[String:BoardItem]=[:]
    let popBoard=NSButton(title:"Float selected tool",target:nil,action:nil)
    let boardApps=NSPopUpButton(),boardItems=NSPopUpButton()
    let spatialBoard=SpatialBoardView(frame:.zero)
    let selectedReader=CanvasSelectedReader()
    private let readSelected=NSButton(title:"Read selected tool",target:nil,action:nil)
    private var readerOpen=false
    private let literalEditLatency=ParadiseLatencyProbe()
    let addCreate=NSButton(title:"Add / Create…",target:nil,action:nil)
    let zoomOut=NSButton(title:"−",target:nil,action:nil),zoomIn=NSButton(title:"+",target:nil,action:nil),fitCanvas=NSButton(title:"Fit",target:nil,action:nil)
    let zoomLabel=NSTextField(labelWithString:"100%")
    let snapBoard=NSButton(checkboxWithTitle:"Snap to grid",target:nil,action:nil)
    let historyItems=NSPopUpButton(),undoProposal=NSButton(title:"Undo last proposal…",target:nil,action:nil)
    let reviewProposal=NSButton(title:"Review private proposal…",target:nil,action:nil),copyBoard=NSButton(title:"Copy canvas objects…",target:nil,action:nil)
    private var boardHistory:[BoardHistoryItem]=[]
    private var boardPrevious=false,boardIsActive=false
    private var boardRevision:String?
    var hasBoardSnapshot:Bool{boardRevision != nil && !closing}
    var canLeaveHostedRoute:Bool{!closing && !busy && !reviewModalActive}
    var canReceiveHostedRemix:Bool{canLeaveHostedRoute && !boardDraftMode && canvasSource != "community"}
    var onSearchInvalidated:(()->Void)?
    var onPublishExport:((CanvasExportReceipt)->Bool)?
    // Search is only the current mounted accepted Canvas presentation. A
    // complete successful host response supplies board titles, and the
    // paired publication-list response supplies enabled installed tool labels.
    // Drafts, widget bodies, review content, and other tabs are never indexed.
    private var searchGeneration:UInt64=0
    private var searchBoardReady=false,searchToolsReady=false,searchVisible=false
    private var searchRefreshInFlight=false
    private var searchRefreshCompletion:((Bool)->Void)?
    private var pendingHostedRemixGeneration:UInt64?
    private func invalidateCanvasSearch(){
        searchGeneration &+= 1
        onSearchInvalidated?()
    }
    // The shell supplies explicit visibility on mount/hide. A return to
    // Canvas refreshes its existing local view once, not the hidden route.
    func setHostedSearchVisible(_ visible:Bool){
        guard hosted,searchVisible != visible else{return}
        searchVisible=visible
        searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch()
        if visible{refreshHostedSearchSnapshot()}else{pendingHostedRemixGeneration=nil;webPreview?.stop();clearLibraryPresentation();closeSelectedReader()}
    }
    // An explicit open/return can re-read the exact two fixed local status
    // operations. Reserve the same busy boundary for both reads; no review,
    // network, installation, or mutation is introduced by the palette.
    // While the pair runs, static shell rows remain available. Its completion
    // may tell the still-open palette to rerank; only one callback is retained.
    func refreshHostedSearchSnapshot(after:((Bool)->Void)?=nil){
        guard hosted,searchVisible,contentSurface.window===window,!contentSurface.isHiddenOrHasHiddenAncestor,
              visibleTab==WorkspaceRoute.canvas.index,!closing,!reviewModalActive,!boardDraftMode,
              canvasReview==nil,templateReview==nil,canvasSource.isEmpty,bridge.child.isRunning else{after?(false);return}
        if searchRefreshInFlight{if let after=after{searchRefreshCompletion=after};return}
        guard !busy else{after?(false);return}
        searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch()
        searchRefreshInFlight=true;searchRefreshCompletion=after;busy=true;refresh()
        let generation=searchGeneration
        let current={ [weak self] in
            guard let self=self else{return false}
            return self.searchRefreshInFlight && self.searchGeneration==generation &&
                self.searchVisible && self.contentSurface.window===self.window &&
                !self.contentSurface.isHiddenOrHasHiddenAncestor &&
                self.visibleTab==WorkspaceRoute.canvas.index && !self.closing &&
                !self.reviewModalActive && !self.boardDraftMode &&
                self.canvasReview==nil && self.templateReview==nil && self.canvasSource.isEmpty &&
                self.bridge.child.isRunning
        }
        bridge.request(["kind":"publication-list","approved":true]){[weak self] list in
            guard let self=self else{return}
            guard current(),let list=list,list.ok,let items=list.items else{self.finishHostedSearchRefresh(false);return}
            self.bridge.request(["kind":"canvas-board-status","approved":true]){[weak self] board in
                guard let self=self else{return}
                guard current(),let board=board,board.ok,board.boardDraft != true,
                      board.boardItems != nil,board.boardRevision != nil else{self.finishHostedSearchRefresh(false);return}
                let selected=self.boardApps.selectedItem?.representedObject as? String
                self.boardApps.removeAllItems()
                for item in items{self.boardApps.addItem(withTitle:item.id+" · "+item.version);self.boardApps.itemArray.last?.representedObject=item.id}
                if let selected=selected,let index=self.boardApps.itemArray.firstIndex(where:{$0.representedObject as? String==selected}){self.boardApps.selectItem(at:index)}
                self.displayBoard(board)
                self.searchToolsReady=self.searchBoardReady
                self.finishHostedSearchRefresh(self.searchBoardReady)
            }
        }
    }
    private func finishHostedSearchRefresh(_ ready:Bool){
        guard searchRefreshInFlight else{return}
        searchRefreshInFlight=false
        if !ready{searchBoardReady=false;searchToolsReady=false}
        if !closing{busy=false;refresh()}
        let completion=searchRefreshCompletion;searchRefreshCompletion=nil
        completion?(ready && !closing)
        let pending=pendingHostedRemixGeneration;pendingHostedRemixGeneration=nil
        if ready,pending==searchGeneration,searchVisible,contentSurface.window===window,
           !contentSurface.isHiddenOrHasHiddenAncestor,!closing,!busy{
            _=receiveRemixRoute()
        }
    }
    func hostedSearchRevision()->String?{
        guard hosted,searchVisible,contentSurface.window===window,!contentSurface.isHiddenOrHasHiddenAncestor,
              canLeaveHostedRoute,visibleTab==WorkspaceRoute.canvas.index,!boardDraftMode,
              bridge.child.isRunning,searchBoardReady,let revision=boardRevision else{return nil}
        // Presentation generation also covers the installed tool list and
        // invalidation events, independent of the authoritative board digest.
        return revision+":"+String(searchGeneration)
    }
    func hostedSearchEntries()->[(id:String,title:String,kind:String)]{
        guard hostedSearchRevision() != nil else{return []}
        var entries:[(id:String,title:String,kind:String)]=[]
        if boardIsActive{
            entries += boardItems.itemArray.prefix(4).compactMap{item in
                guard let id=item.representedObject as? String,let row=visibleBoard[id] else{return nil}
                return (id:"canvas-widget:"+id,title:row.title,kind:"widget")
            }
        }
        if searchToolsReady{
            entries += boardApps.itemArray.prefix(150).compactMap{item in
                guard let id=item.representedObject as? String else{return nil}
                return (id:"canvas-tool:"+id,title:item.title,kind:"tool")
            }
        }
        return entries
    }
    @discardableResult func selectHostedSearchEntry(_ id:String,expectedRevision:String,expectedTitle:String)->Bool{
        guard hostedSearchRevision()==expectedRevision,
              let entry=hostedSearchEntries().first(where:{$0.id==id}),
              entry.title.utf8.elementsEqual(expectedTitle.utf8) else{return false}
        if entry.kind=="widget",id.hasPrefix("canvas-widget:"){
            let slot=String(id.dropFirst("canvas-widget:".count))
            guard visibleBoard[slot] != nil,
                  let index=boardItems.itemArray.firstIndex(where:{$0.representedObject as? String==slot}) else{return false}
            boardItems.selectItem(at:index);selectSpatialBoard()
            spatialBoard.scrollToVisible(spatialBoard.bounds);return true
        }
        if entry.kind=="tool",id.hasPrefix("canvas-tool:"),searchToolsReady{
            let tool=String(id.dropFirst("canvas-tool:".count))
            guard let index=boardApps.itemArray.firstIndex(where:{$0.representedObject as? String==tool}) else{return false}
            // Select the already loaded dropdown row, not the Add action.
            boardApps.selectItem(at:index);refresh()
            boardApps.scrollToVisible(boardApps.bounds);return true
        }
        return false
    }
    private var boardDraftMode=false
    let promoteBoardDraft=NSButton(title:"Review and place draft…",target:nil,action:nil)
    let cancelBoardDraft=NSButton(title:"Discard draft…",target:nil,action:nil)
    let moveLeft=NSButton(title:"←",target:nil,action:nil),moveRight=NSButton(title:"→",target:nil,action:nil),moveUp=NSButton(title:"↑",target:nil,action:nil),moveDown=NSButton(title:"↓",target:nil,action:nil)
    let wider=NSButton(title:"Wider",target:nil,action:nil),narrower=NSButton(title:"Narrower",target:nil,action:nil),taller=NSButton(title:"Taller",target:nil,action:nil),shorter=NSButton(title:"Shorter",target:nil,action:nil)
    let editSharedDraft=NSButton(title:"Preview shared draft edits…",target:nil,action:nil)
    let verifiedBoardExport=NSButton(title:"Save verified board…",target:nil,action:nil),verifiedBoardPreview=NSButton(title:"Preview verified board…",target:nil,action:nil)
    let verifiedBoardRemix=NSButton(title:"Save attributed board remix…",target:nil,action:nil)
    let verifiedBoardKeep=NSButton(title:"Keep verified board…",target:nil,action:nil),retainedBoardPlace=NSButton(title:"Review retained board placement…",target:nil,action:nil)
    let boardLegacy=NSButton(title:"Original Canvas…",target:nil,action:nil),boardImport=NSButton(title:"Import board…",target:nil,action:nil),boardExport=NSButton(title:"Export selected tool…",target:nil,action:nil),boardExportAll=NSButton(title:"Export all board tools…",target:nil,action:nil)
    let boardRefresh=NSButton(title:"Refresh tools",target:nil,action:nil),boardAdd=NSButton(title:"Add tool…",target:nil,action:nil),boardUp=NSButton(title:"Move up…",target:nil,action:nil),boardDown=NSButton(title:"Move down…",target:nil,action:nil),boardResize=NSButton(title:"Toggle compact…",target:nil,action:nil),boardRemove=NSButton(title:"Remove…",target:nil,action:nil),boardRestore=NSButton(title:"Undo selected change…",target:nil,action:nil),sharedDraft=NSButton(title:"Open shared draft…",target:nil,action:nil)
    let canvasRefresh=NSButton(title:"Refresh Canvas",target:nil,action:nil)
    let canvasCancel=NSButton(title:"Discard preview…",target:nil,action:nil)
    let canvasRollbackReview=NSButton(title:"Review previous version",target:nil,action:nil)
    let canvasRollback=NSButton(title:"Restore version…",target:nil,action:nil)
    let exportTitle=NSTextField(),exportDescription=NSTextField(),exportAuthor=NSTextField()
    let exportTheme=NSPopUpButton()
    let exportSwap=NSButton(checkboxWithTitle:"Swap panels",target:nil,action:nil)
    let exportExpand=NSButton(checkboxWithTitle:"Expand widget",target:nil,action:nil)
    let exportWidget=NSButton(checkboxWithTitle:"Include staged widget",target:nil,action:nil)
    let exportReview=NSButton(title:"Review CC0 layout export…",target:nil,action:nil)
    let exportSave=NSButton(title:"Approve local export…",target:nil,action:nil)
    let exportReveal=NSButton(title:"Show saved file",target:nil,action:nil)
    private let exportPublish=NSButton(title:"Review saved export in Community…",target:nil,action:nil)
    private let exportReceiptLabel=NSTextField(wrappingLabelWithString:"")
    private var canvasExportSelection:CanvasExportReceipt?
    var canvasReview:ToolReply?,canvasReviewKind="",canvasSource=""
    var reviewedLiteral:CanvasLiteralForm?,reviewedExport:CanvasExportForm?
    private var lastSavedLiteral:CanvasLiteralForm?
    var canvasCandidate=false,canvasPreviousAvailable=false,canvasCurrentDigest:String?,canvasExportPath:String?
    var templateReview:ToolReply?,copyReview:ToolReply?,roomReview:ToolReply?,roomURL:URL?
    var receivedCopy=false,roomRunning=false
    let prepareCopy=NSButton(title:"Prepare local copy",target:nil,action:nil)
    let acceptCopy=NSButton(title:"Accept exact copy",target:nil,action:nil)
    let stopCopy=NSButton(title:"Stop offer",target:nil,action:nil)
    let removeCopy=NSButton(title:"Remove received copy",target:nil,action:nil)
    let reviewRoom=NSButton(title:"Review local rooms",target:nil,action:nil)
    let startRoom=NSButton(title:"Start read-only gateway",target:nil,action:nil)
    let roomHealth=NSButton(title:"Room health",target:nil,action:nil)
    let stopRoom=NSButton(title:"Stop gateway",target:nil,action:nil)
    let openRoom=NSButton(title:"Open local board",target:nil,action:nil)
    let catalog=NSButton(title:"Import catalog file",target:nil,action:nil)
    let find=NSButton(title:"Search catalog",target:nil,action:nil)
    let inspect=NSButton(title:"Inspect signed tool",target:nil,action:nil)
    let install=NSButton(title:"Install reviewed tool",target:nil,action:nil)
    let installed=NSPopUpButton(),listInstalled=NSButton(title:"List installed",target:nil,action:nil)
    let project=NSButton(title:"Show on canvas",target:nil,action:nil)
    let restoreSample=NSButton(title:"Restore sample",target:nil,action:nil)
    let rollback=NSButton(title:"Restore reviewed version",target:nil,action:nil)
    let remixIndex=NSTextField(),remixText=NSTextField()
    let reviewRemix=NSButton(title:"Review text remix",target:nil,action:nil)
    let saveRemix=NSButton(title:"Save reviewed remix",target:nil,action:nil)
    var remixReview:ToolReply?
    let fork=NSButton(title:"Save fork draft",target:nil,action:nil)
    let media=NSButton(title:"Import video",target:nil,action:nil)
    let reopen=NSButton(title:"Open retained video",target:nil,action:nil)
    let remove=NSButton(title:"Remove local cache",target:nil,action:nil)
    let nativePreview=NSButton(title:"Open offline web preview",target:nil,action:nil)
    var webPreview:LocalWebPreview?
    let browser=NSButton(title:"Check optional browser",target:nil,action:nil)
    let read=NSButton(title:"Read preview",target:nil,action:nil)
    let details=NSButton(title:"Open preview details",target:nil,action:nil)
    let stop=NSButton(title:"Stop browser",target:nil,action:nil)
    let bridge:ToolBridge,root:URL
    var busy=false,hasCatalog=false,hasPublication=false,hasVideo=false,hasBrowser=false,closing=false
    private var reviewModalActive=false
    private var mediaInitialized=false,templatesInitialized=false
    var last:ToolReply?,publicationReview:ToolReply?,installedId:String?
    init(bridge:ToolBridge,root:URL,route:WorkspaceRoute = .catalog,hostedIn:NSWindow?=nil){
        self.bridge=bridge;self.root=root;self.hosted=hostedIn != nil
        self.window=hostedIn ?? NSWindow(contentRect:NSRect(x:0,y:0,width:800,height:810),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        super.init()
        if hosted{
            bridge.child.terminationHandler={[weak self] _ in
                DispatchQueue.main.async{[weak self] in
                    self?.searchBoardReady=false;self?.searchToolsReady=false
                    self?.invalidateCanvasSearch()
                }
            }
        }
        if !hosted{window.title="Paradise · Tools";window.delegate=self;window.contentMinSize=NSSize(width:760,height:650);window.backgroundColor=ParadiseTheme.background}
        search.placeholderString="Name or description";forkID.placeholderString="New fork ID";forkTitle.placeholderString="Fork title";remixIndex.placeholderString="Block index";remixText.placeholderString="New literal text"
        search.widthAnchor.constraint(greaterThanOrEqualToConstant:200).isActive=true
        for field in [forkID,forkTitle,templateID,templateTitle]{field.widthAnchor.constraint(greaterThanOrEqualToConstant:150).isActive=true}
        remixIndex.widthAnchor.constraint(greaterThanOrEqualToConstant:100).isActive=true
        remixText.widthAnchor.constraint(greaterThanOrEqualToConstant:260).isActive=true
        search.target=self;search.action=#selector(searchCatalog)
        search.toolTip="Search the imported Blood Watch metadata. Nothing is downloaded."
        inspect.toolTip="Choose a signed local declaration to inspect before installing."
        install.toolTip="Requires inspection of the exact signature, license and capabilities."
        media.toolTip="Choose a video you own or have permission to use."
        browser.toolTip="Checks installation and exact digest. Does not launch a runtime without approval."
        appearances.addItems(withTitles:["Dark · Sanguine","Light · Sanguine"]);templateID.placeholderString="New app ID";templateTitle.placeholderString="App title"
        appearances.target=self;appearances.action=#selector(previewTheme)
        licenseChoice.addItems(withTitles:["Private · UNLICENSED","CC0 · I own this content"])
        licenseChoice.target=self;licenseChoice.action=#selector(templateEdited)
        templates.target=self;templates.action=#selector(selectTemplate)
        templateID.delegate=self;templateTitle.delegate=self;templateVersion.delegate=self
        templateVersion.placeholderString="1.0.0";templateVersion.toolTip="Version · use a new version when updating a tool";templateVersion.widthAnchor.constraint(greaterThanOrEqualToConstant:90).isActive=true;templateVersion.setAccessibilityLabel("Template version")
        templateDescription.widthAnchor.constraint(lessThanOrEqualToConstant:650).isActive=true
        canvasID.placeholderString="Tool ID, e.g. my-notes";canvasVersion.stringValue="1.0.0";canvasVersion.placeholderString="Version"
        canvasTitle.placeholderString="Tool title";canvasText.placeholderString="Literal content (up to 900 UTF-8 bytes)"
        canvasLicense.addItems(withTitles:["Private · UNLICENSED","CC0 · I own this content"]);canvasLicense.target=self;canvasLicense.action=#selector(canvasLiteralEdited);canvasLicense.setAccessibilityLabel("Literal tool license")
        exportTitle.placeholderString="Layout title";exportDescription.placeholderString="Short description";exportAuthor.placeholderString="Your attribution name"
        exportTheme.addItems(withTitles:["Dark","Light"])
        canvasState.widthAnchor.constraint(lessThanOrEqualToConstant:650).isActive=true
        for field in [canvasID,canvasVersion,canvasTitle,canvasText,exportTitle,exportDescription,exportAuthor]{
            field.delegate=self;field.widthAnchor.constraint(greaterThanOrEqualToConstant:120).isActive=true
            field.setAccessibilityLabel(field.placeholderString ?? "Canvas editor field")
        }
        for control in [exportTheme,exportSwap,exportExpand,exportWidget]{control.target=self;control.action=#selector(canvasExportEdited)}
        if hosted{
            let height=spatialBoard.heightAnchor.constraint(equalToConstant:340);height.isActive=true;hostedBoardHeight=height
        }else{spatialBoard.heightAnchor.constraint(greaterThanOrEqualToConstant:340).isActive=true}
        spatialBoard.widthAnchor.constraint(greaterThanOrEqualToConstant:440).isActive=true
        spatialBoard.onSelect={[weak self] id in
            guard let self=self else{return}
            if let i=self.boardItems.itemArray.firstIndex(where:{$0.representedObject as? String == id}){self.boardItems.selectItem(at:i);self.refresh()}
        }
        spatialBoard.onGeometry={[weak self] id,rect,revision in self?.reviewGeometry(id:id,rect:rect,revision:revision)}
        spatialBoard.onCamera={[weak self] scale in self?.zoomLabel.stringValue="\(Int((scale*100).rounded()))%"}
        zoomLabel.setAccessibilityLabel("Canvas zoom percentage")
        historyItems.setAccessibilityLabel("Choose a reviewed Canvas history entry")
        let cameraControls:[(NSButton,Selector,String)]=[(zoomOut,#selector(zoomBoardOut),"Zoom out"),(zoomIn,#selector(zoomBoardIn),"Zoom in"),(fitCanvas,#selector(fitBoard),"Fit board"),(snapBoard,#selector(toggleBoardSnap),"Snap to 25-unit grid"),(addCreate,#selector(showBoardCreate),"Add or create a tool"),(reviewProposal,#selector(reviewBoardProposal),"Review selected private proposal file"),(copyBoard,#selector(copyBoardSnapshot),"Copy visible Canvas objects"),(undoProposal,#selector(restoreProposal),"Undo last private proposal")]
        for (button,action,label) in cameraControls{button.target=self;button.action=action;button.setAccessibilityLabel(label)}
        readSelected.target=self;readSelected.action=#selector(toggleSelectedReader)
        readSelected.setAccessibilityLabel("Read complete selected tool text")
        spatialBoard.toolTip="Drag a card; use its lower-right handle to resize. Space-drag or drag the empty board to pan. Pinch or Command-scroll to zoom."
        historyItems.target=self;historyItems.action=#selector(historySelectionChanged)
        boardApps.target=self;boardApps.action=#selector(historySelectionChanged)
        boardItems.target=self;boardItems.action=#selector(selectSpatialBoard)
        let spatialButtons:[(NSButton,Selector,String)]=[(moveLeft,#selector(nudgeLeft),"Move left"),(moveRight,#selector(nudgeRight),"Move right"),(moveUp,#selector(nudgeUp),"Move up"),(moveDown,#selector(nudgeDown),"Move down"),(wider,#selector(nudgeWider),"Increase width"),(narrower,#selector(nudgeNarrower),"Decrease width"),(taller,#selector(nudgeTaller),"Increase height"),(shorter,#selector(nudgeShorter),"Decrease height")]
        for (button,action,label) in spatialButtons{button.target=self;button.action=action;button.setAccessibilityLabel(label)}
        let canvasControls:[(NSButton,Selector)]=[(applyLegacyLayout,#selector(approveLegacyLayout)),(promoteBoardDraft,#selector(promoteSpatialDraft)),(cancelBoardDraft,#selector(cancelSpatialDraft)),(popBoard,#selector(floatBoard)),(boardLegacy,#selector(legacyBoard)),(boardImport,#selector(importBoard)),(boardExport,#selector(exportBoardSelected)),(boardExportAll,#selector(exportBoardAll)),(verifiedBoardExport,#selector(exportVerifiedBoard)),(verifiedBoardRemix,#selector(exportVerifiedBoardRemix)),(verifiedBoardPreview,#selector(previewVerifiedBoard)),(verifiedBoardKeep,#selector(keepVerifiedBoard)),(retainedBoardPlace,#selector(reviewRetainedBoard)),(editSharedDraft,#selector(editRemixDraft)),(boardRefresh,#selector(readBoard)),(boardAdd,#selector(addBoard)),(boardUp,#selector(moveBoardUp)),(boardDown,#selector(moveBoardDown)),(boardResize,#selector(resizeBoard)),(boardRemove,#selector(removeBoard)),(boardRestore,#selector(restoreBoard)),(sharedDraft,#selector(openSharedDraft)),(canvasStage,#selector(stageCanvasLiteral)),(canvasLayoutImport,#selector(stageCanvasLayout)),(canvasRefresh,#selector(readCanvasStatus)),(canvasCancel,#selector(cancelCanvas)),(canvasRollbackReview,#selector(reviewCanvasRollback)),(canvasRollback,#selector(approveCanvasRollback)),(exportReview,#selector(reviewCanvasExport)),(exportSave,#selector(approveCanvasExport)),(exportReveal,#selector(revealCanvasExport))]
        for (button,action) in canvasControls{button.target=self;button.action=action;button.setAccessibilityLabel(button.title)}
        templateSections.orientation = .vertical;templateSections.alignment = .leading;templateSections.spacing=6
        themePreview.setContentHuggingPriority(.required,for:.horizontal)
        previewTheme()
        for (b,a) in [(catalog,#selector(importCatalog)),(find,#selector(searchCatalog)),(inspect,#selector(inspectPublication)),(install,#selector(installPublication)),(rollback,#selector(rollbackPublication)),(project,#selector(projectWidget)),(listInstalled,#selector(refreshInstalled)),(restoreSample,#selector(clearProjection)),(fork,#selector(forkPublication)),(reviewRemix,#selector(draftRemix)),(saveRemix,#selector(saveReviewedRemix)),(media,#selector(importMedia)),(reopen,#selector(reopenMedia)),(remove,#selector(removeMedia)),(prepareCopy,#selector(prepareLocalCopy)),(acceptCopy,#selector(acceptLocalCopy)),(stopCopy,#selector(stopLocalCopy)),(removeCopy,#selector(removeLocalCopy)),(reviewRoom,#selector(reviewLocalRooms)),(startRoom,#selector(startLocalRooms)),(roomHealth,#selector(checkRoomHealth)),(stopRoom,#selector(stopLocalRooms)),(openRoom,#selector(openLocalRoom)),(applyTheme,#selector(saveTheme)),(readTheme,#selector(loadTheme)),(listTemplates,#selector(refreshTemplates)),(externalDraft,#selector(reviewExternalDraft)),(draftTemplate,#selector(reviewTemplate)),(installTemplate,#selector(approveTemplate)),(nativePreview,#selector(openNativePreview)),(browser,#selector(startBrowser)),(read,#selector(readBrowser)),(details,#selector(openDetails)),(stop,#selector(stopBrowser))]{b.target=self;b.action=a}
        output.isEditable=false;output.isSelectable=true;output.isRichText=false
        output.isVerticallyResizable=true;output.isHorizontallyResizable=false;output.autoresizingMask=[.width]
        output.textContainer?.widthTracksTextView=true
        output.textContainerInset=NSSize(width:ParadiseTheme.spaceMD,height:ParadiseTheme.spaceSM)
        output.font=NSFont.systemFont(ofSize:ParadiseTheme.bodySize);output.textColor=ParadiseTheme.text;output.backgroundColor=ParadiseTheme.surface;output.setAccessibilityLabel("Exact action details")
        let scroll=NSScrollView();scroll.documentView=output;scroll.hasVerticalScroller=true;scroll.autohidesScrollers=true
        scroll.borderType = .bezelBorder
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:180).isActive=true
        scroll.widthAnchor.constraint(greaterThanOrEqualToConstant:700).isActive=true
        player.controlsStyle = .inline;player.heightAnchor.constraint(equalToConstant:170).isActive=true;player.widthAnchor.constraint(greaterThanOrEqualToConstant:650).isActive=true
        func line(_ views:[NSView])->NSStackView{let s=NSStackView(views:views);s.orientation = .horizontal;s.spacing=ParadiseTheme.spaceSM;return s}
        func tab(_ label:String,_ views:[NSView],scrollable:Bool=true){
            let item=NSTabViewItem(identifier:label);item.label=label
            let content=NSStackView(views:views);content.orientation = .vertical;content.alignment = .leading;content.spacing=ParadiseTheme.spaceMD
            content.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
            if views.contains(where:{$0===spatialBoard}){spatialBoard.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-2*ParadiseTheme.spaceLG).isActive=true;selectedReader.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-2*ParadiseTheme.spaceLG).isActive=true}
            for view in views where view is CanvasWorkflowSection || view===inlineWebPreviewSlot || view===libraryRows || view===firstUse{view.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-2*ParadiseTheme.spaceLG).isActive=true}
            if scrollable && !hosted{
                let sc=NSScrollView();sc.hasVerticalScroller=true;sc.autohidesScrollers=true;sc.drawsBackground=false;sc.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;content.widthAnchor.constraint(equalTo:sc.contentView.widthAnchor).isActive=true;item.view=sc
            }else{item.view=content}
            if hosted{hostedTabContents.append(content)}
            tabs.addTabViewItem(item)
        }
        func heading(_ title:String)->NSTextField{
            let label=NSTextField(labelWithString:title);label.font=NSFont.systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);label.textColor=ParadiseTheme.text;return label
        }
        func note(_ title:String)->NSTextField{
            let label=NSTextField(wrappingLabelWithString:title);label.textColor=ParadiseTheme.secondary;label.font=NSFont.systemFont(ofSize:ParadiseTheme.bodySize)
            label.widthAnchor.constraint(lessThanOrEqualToConstant:650).isActive=true;return label
        }
        libraryRows.orientation = .vertical;libraryRows.alignment = .leading;libraryRows.spacing=ParadiseTheme.spaceSM
        libraryStatus.textColor=ParadiseTheme.secondary;libraryStatus.setAccessibilityLabel("Offline library status")
        libraryRefresh.target=self;libraryRefresh.action=#selector(readLibrary)
        libraryCreate.target=self;libraryCreate.action=#selector(createFromLibrary)
        let catalogViews:[NSView]=[note("Browse a saved Blood Watch catalog. Review each signed tool before installing."),
            line([catalog,search,find]),line([inspect,install,rollback]),line([listInstalled,installed]),line([project,restoreSample]),
            line([forkID,forkTitle,fork]),line([remixIndex,remixText,reviewRemix,saveRemix])]
        if hosted{
            let advanced=CanvasWorkflowSection("Catalog and advanced tools",views:catalogViews)
            advanced.onChange={[weak self] in self?.refreshHostedTabHeight();self?.window.recalculateKeyViewLoop()}
            tab("Library",[heading("Installed tools"),note("Your approved local declarations are available offline. Preview first, then choose where to place them. This does not publish or keep a peer copy."),libraryStatus,line([libraryRefresh,libraryCreate]),libraryRows,advanced])
        }else{tab("Discover",[heading("Discover tools")]+catalogViews)}
        tab("Media",[heading("Local videos"),note("Watch videos you have permission to use. Nothing plays, uploads or seeds automatically."),
            line([media,reopen,remove]),player,heading("Private local copy"),line([prepareCopy,acceptCopy,stopCopy,removeCopy])])
        inlineWebPreviewSlot.orientation = .vertical;inlineWebPreviewSlot.alignment = .leading;inlineWebPreviewSlot.isHidden=true
        tab("Browser",[heading("Browse safely"),note("Open an offline preview without a browser, account or Internet connection."),
            line([nativePreview]),inlineWebPreviewSlot,heading("Optional browser runtime"),note("Check for the optional browser. It uses a fresh, isolated profile and opens only with your approval."),
            line([browser,read,details,stop])])
        let arrangeViews:[NSView]=[
            heading("Selected tool"),line([boardItems,boardUp,boardDown,boardResize,boardRemove]),
            line([moveLeft,moveRight,moveUp,moveDown,wider,narrower,taller,shorter]),
            heading("Reviewed changes"),line([historyItems,boardRestore,undoProposal]),line([reviewProposal,copyBoard]),
            heading("Installed tools"),line([boardApps,boardAdd,boardRefresh]),line([popBoard,boardLegacy,boardImport])]
        findSavedTool.target=self;findSavedTool.action=#selector(revealSavedTool);findSavedTool.isHidden=true
        signedImport.target=self;signedImport.action=#selector(stageSignedCreation)
        signedRemix.target=self;signedRemix.action=#selector(stageSignedRemix)
        signedReceiptReveal.target=self;signedReceiptReveal.action=#selector(revealSignedReceipt)
        signedReceiptReveal.isHidden=true;signedReceiptLabel.isHidden=true;signedReceiptLabel.textColor=ParadiseTheme.secondary
        let createViews:[NSView]=[heading("Your new tool"),note("Write a private literal tool. No account, code execution or network access needed."),canvasState,
            canvasTitle,canvasText,note("Tool identity & license (editable before review)"),line([canvasID,canvasVersion,canvasLicense]),canvasStage,
            line([installTemplate,applyLegacyLayout]),findSavedTool,signedReceiptLabel,signedReceiptReveal,note("Review the exact tool before saving. Board placement stays a separate reviewed action."),
            heading("Start from a template"),note("Choose a template, edit its contents, then preview it."),
            line([listTemplates,templates]),templateDescription,line([templateID,templateTitle,NSTextField(labelWithString:"Version"),templateVersion,licenseChoice]),templateSections,draftTemplate,
            heading("Import or remix"),line([signedImport,signedRemix]),line([verifiedBoardPreview,verifiedBoardKeep]),retainedBoardPlace,note("Keep preserves signed proofs privately. Placement has a separate review and requires an empty Canvas."),note("Verify the original signed key and exact creation before saving a received file."),line([externalDraft,canvasLayoutImport,sharedDraft,editSharedDraft]),
            line([canvasRefresh,canvasCancel]),heading("Restore a version"),line([canvasRollbackReview,canvasRollback]),
            note("An imported layout stays in preview. Select Use shared layout on Canvas to apply it. Appearance never changes automatically.")]
        exportPublish.target=self;exportPublish.action=#selector(offerCanvasExport);exportPublish.isHidden=true
        exportReceiptLabel.isHidden=true;exportReceiptLabel.textColor=ParadiseTheme.secondary;exportReceiptLabel.setAccessibilityLabel("Reviewed Canvas export")
        let exportViews:[NSView]=[heading("Share a local layout file"),note("Save a CC0 layout file, optionally including a reviewed widget you own. Nothing is posted or opened automatically."),
            exportTitle,exportDescription,exportAuthor,line([exportTheme,exportSwap,exportExpand]),exportWidget,line([exportReview,exportSave,exportReveal]),line([boardExport,boardExportAll]),line([verifiedBoardExport,verifiedBoardRemix]),note("Verified board transfers require a unique signed CC0 origin for every placed tool. Recipients may preview or keep proofs privately, then separately review placement. Nothing publishes automatically."),exportReceiptLabel,exportPublish,
            heading("Appearance"),note("Preview appearance, then save to refresh an open canvas."),line([appearances,themePreview,applyTheme,readTheme]),themeState]
        var editorViews:[NSView]
        if hosted{
            newLiteral.target=self;newLiteral.action=#selector(focusLiteral);newLiteral.bezelStyle = .rounded
            newLiteral.image=NSImage(systemSymbolName:"plus",accessibilityDescription:nil);newLiteral.imagePosition = .imageLeading
            newLiteral.setAccessibilityLabel("Create a new private tool");ParadiseTheme.styleButton(newLiteral,emphasized:true)
            for (control,action,label) in [(openArrangeWorkflow,#selector(revealArrangeWorkflow),"Arrange tools and review history"),(openShareWorkflow,#selector(revealShareWorkflow),"Review sharing and appearance")]{control.target=self;control.action=action;control.setAccessibilityLabel(label)}
            addCreate.title="More ways…";addCreate.setAccessibilityLabel("Add or create a tool")
            boardSummary.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium);boardSummary.textColor=ParadiseTheme.secondary
            let arrange=CanvasWorkflowSection("Arrange & history",views:arrangeViews),create=CanvasWorkflowSection("Create & review",views:createViews),share=CanvasWorkflowSection("Share & appearance",views:exportViews)
            arrangeWorkflow=arrange;createWorkflow=create;shareWorkflow=share
            for section in [arrange,create,share]{section.onChange={[weak self] in self?.refreshHostedTabHeight();self?.window.recalculateKeyViewLoop()}}
            firstUse.orientation = .vertical;firstUse.alignment = .leading;firstUse.spacing=ParadiseTheme.spaceSM
            firstUse.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceMD,left:0,bottom:ParadiseTheme.spaceMD,right:0)
            firstNew.target=self;firstNew.action=#selector(focusLiteral);ParadiseTheme.styleButton(firstNew,emphasized:true)
            firstStarter.target=self;firstStarter.action=#selector(focusStarter)
            firstLibrary.target=self;firstLibrary.action=#selector(showLocalLibrary)
            firstSigned.target=self;firstSigned.action=#selector(stageSignedCreation)
            for view in [heading("Make this Canvas yours"),note("Start with your own text, an editable starter, a saved tool, or a signed file you received. Everything stays private until you separately share it."),line([firstNew,firstStarter,firstLibrary,firstSigned])]{firstUse.addArrangedSubview(view)}
            firstUse.isHidden=true
            editorViews=[line([newLiteral,addCreate,openArrangeWorkflow,openShareWorkflow,boardSummary]),firstUse,line([zoomOut,zoomLabel,zoomIn,fitCanvas,snapBoard]),spatialBoard,readSelected,selectedReader,
                note("Drag to arrange. Brackets choose a tool, arrows move it, Shift-arrows resize. Every edit is reviewed."),
                line([promoteBoardDraft,cancelBoardDraft]),arrange,create,share]
        }else{
            editorViews=[note("Make it yours. Your objects stay private until you share them."),line([addCreate]),line([zoomOut,zoomLabel,zoomIn,fitCanvas,snapBoard]),spatialBoard,readSelected,selectedReader,
                note("Drag a selected card or its corner, then review the exact change. Space-drag pans; pinch or Command-scroll zooms. Arrow keys move; Shift-arrows resize."),line([promoteBoardDraft,cancelBoardDraft])]
            editorViews.append(contentsOf:arrangeViews);editorViews.append(contentsOf:createViews);editorViews.append(contentsOf:exportViews)
        }
        tab(hosted ? "Canvas":"Canvas editor",editorViews,scrollable:true)
        tab("Rooms",[heading("Optional local rooms"),note("The reviewed gateway is loopback-only and read-only. Nothing starts unless you approve it."),
            line([reviewRoom,startRoom]),line([roomHealth,openRoom,stopRoom])])
        tabs.widthAnchor.constraint(greaterThanOrEqualToConstant:700).isActive=true
        if hosted{
            let height=tabs.heightAnchor.constraint(equalToConstant:280);height.isActive=true;hostedTabHeight=height
        }else{tabs.heightAnchor.constraint(greaterThanOrEqualToConstant:280).isActive=true}
        tabs.setContentHuggingPriority(.defaultLow,for:.vertical)
        scroll.setContentHuggingPriority(.defaultHigh,for:.vertical)
        titleLabel.font=NSFont.systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);titleLabel.textColor=ParadiseTheme.heading
        titleLabel.setAccessibilityLabel("Workspace view")
        let outputLabel=NSTextField(labelWithString:"Action details")
        outputLabel.font=NSFont.systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);outputLabel.textColor=ParadiseTheme.text
        status.font=NSFont.systemFont(ofSize:ParadiseTheme.labelSize);status.textColor=ParadiseTheme.secondary;status.setAccessibilityLabel("Tools status")
        let stack=NSStackView(views:[titleLabel,tabs,outputLabel,scroll,status])
        stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=ParadiseTheme.spaceSM;stack.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
        for view in [tabs,scroll,status] as [NSView]{view.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-2*ParadiseTheme.spaceLG).isActive=true}
        contentSurface=stack
        if !hosted{window.contentView=contentSurface;window.center()}
        tabs.selectTabViewItem(at:route.index);visibleTab=route.index;tabs.delegate=self;updateRouteTitle()
        refresh()
    }
    // Fit the interactive board inside the available small shell viewport;
    // its normalized world geometry and camera rules remain unchanged.
    func updateHostedViewport(height:CGFloat){
        guard hosted,let constraint=hostedBoardHeight,height.isFinite,height>0 else{return}
        let next=max(240,min(340,floor(height-250)))
        guard abs(constraint.constant-next)>0.5 else{return}
        constraint.constant=next
        refreshHostedTabHeight()
    }
    private func refreshHostedTabHeight(){
        guard hosted,let constraint=hostedTabHeight,hostedTabContents.indices.contains(visibleTab) else{return}
        let selected=hostedTabContents[visibleTab]
        let contentHeight=selected.fittingSize.height
        guard contentHeight.isFinite,contentHeight>=0,contentHeight<=20000 else{return}
        // Allow the platform tab chrome plus padding around the full intrinsic
        // content. The shell owns scrolling, not an inner clipped viewport.
        let chrome=max(36,tabs.bounds.height-tabs.contentRect.height)
        let height=max(280,ceil(contentHeight+chrome))
        if abs(constraint.constant-height)>0.5{constraint.constant=height}
    }
    func tabView(_ tabView:NSTabView,shouldSelect tabViewItem:NSTabViewItem?)->Bool{!busy && !closing}
    func tabView(_ tabView:NSTabView,didSelect tabViewItem:NSTabViewItem?){
        guard let item=tabViewItem else{return}
        let next=tabView.indexOfTabViewItem(item)
        guard next>=0,next != visibleTab else{return}
        searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch()
        if visibleTab==WorkspaceRoute.canvas.index{closeSelectedReader()}
        if visibleTab==WorkspaceRoute.browser.index{webPreview?.stop()}
        if hosted,visibleTab==WorkspaceRoute.catalog.index{clearLibraryPresentation()}
        tabOutput[visibleTab]=output.string;tabStatus[visibleTab]=status.stringValue
        visibleTab=next;updateRouteTitle()
        output.string=tabOutput[next] ?? ""
        status.stringValue=tabStatus[next] ?? "Ready · no automatic downloads or public sharing"
        refresh()
        onHostedTabChanged?()
        if hosted,next==WorkspaceRoute.canvas.index || next==WorkspaceRoute.media.index || next==WorkspaceRoute.catalog.index {
            // A parent route request might already be initializing this tab.
            // Coalesce via the busy/ready guards when the UI turn completes.
            DispatchQueue.main.async{[weak self] in
                guard let self=self,self.visibleTab==next,!self.busy,!self.closing else{return}
                self.startRoute(next==WorkspaceRoute.canvas.index ? .canvas:(next==WorkspaceRoute.media.index ? .media:.catalog))
                if next==WorkspaceRoute.canvas.index,!self.busy{self.refreshHostedSearchSnapshot()}
            }
        }
    }
    private func updateRouteTitle(){
        let titles=[hosted ? "Library":"Discover","Media","Browser","Canvas","Rooms"]
        titleLabel.stringValue=titles.indices.contains(visibleTab) ? titles[visibleTab]:"Tools"
        if !hosted{window.title="Paradise · "+titleLabel.stringValue}
    }
    @discardableResult func selectRoute(_ route:WorkspaceRoute)->Bool{
        guard !busy,!closing,!reviewModalActive else{return false}
        tabs.selectTabViewItem(at:route.index);return visibleTab==route.index
    }
    // Used by the verified host adapter, or by the standalone Canvas route. No
    // network, account, runtime, or implicit creation is performed on entry.
    func startCanvas(){guard selectRoute(.canvas),!boardDraftMode,!hasBoardSnapshot,canvasReview==nil else{return};readBoard()}
    func startRoute(_ route:WorkspaceRoute){
        guard selectRoute(route),canvasReview==nil,!boardDraftMode else{return}
        switch route{
        case .canvas:startCanvas()
        case .media:
            guard !mediaInitialized else{return}
            request(["kind":"media-status"]){r in
                self.hasVideo=r.ok && r.count==1
                self.request(["kind":"media-copy-status"]){c in self.receivedCopy=c.ok && c.count==1;self.mediaInitialized=r.ok && c.ok}
            }
        case .templates:
            expandCreateWorkflow()
            if templatesInitialized{startCanvas();return}
            request(["kind":"theme-status"]){t in
                if t.ok,let saved=t.appearance,["light","dark"].contains(saved){
                    self.appearances.selectItem(at:saved=="light" ? 1:0);self.previewTheme();self.themeState.stringValue="Saved appearance: "+saved
                }
                self.loadCanvasStatus(after:{self.loadTemplates(after:{ready in self.templatesInitialized=ready && t.ok;if self.canvasReview==nil && !self.hasBoardSnapshot{self.readBoard()}})})
            }
        case .catalog:if hosted && !libraryLoaded{readLibrary()}
        case .browser,.remix:break
        }
    }
    func displayed(_ review:ToolReply?)->Bool{
        guard let review=review,review.ok,review.reviewTicket != nil,review.reviewDigest != nil else{return false}
        return output.string==review.text
    }
    func refresh(){
        editSharedDraft.isEnabled = !busy && !closing && (canvasSource=="community" || canvasSource=="signed-remix")
        spatialBoard.enabled = !busy && !closing && boardRevision != nil
        let selectedBoard=boardItems.selectedItem?.representedObject as? String
        let hasSelection=selectedBoard.map{visibleBoard[$0] != nil} ?? false
        refreshSelectedReader()
        let canEditBoard=spatialBoard.enabled && !boardDraftMode
        for button in [moveLeft,moveRight,moveUp,moveDown,wider,narrower,taller,shorter]{button.isEnabled=spatialBoard.enabled && hasSelection}
        for button in [zoomOut,zoomIn,fitCanvas,snapBoard]{button.isEnabled=spatialBoard.enabled}
        for button in [openArrangeWorkflow,openShareWorkflow]{button.isEnabled = !busy && !closing}
        for button in [boardLegacy,boardImport,boardRefresh,sharedDraft,addCreate,newLiteral]{button.isEnabled = !busy && !closing && !boardDraftMode}
        firstUse.isHidden = !(hosted && visibleTab==WorkspaceRoute.canvas.index && searchBoardReady && boardRevision != nil && visibleBoard.isEmpty && !boardHasLegacy && !boardDraftMode && !canvasCandidate && canvasReview==nil && !busy)
        for button in [firstNew,firstStarter,firstLibrary,firstSigned]{button.isEnabled = !busy && !closing && !boardDraftMode}
        libraryRefresh.isEnabled=libraryCanRead
        libraryCreate.isEnabled=libraryCanRead
        for button in libraryButtons{button.isEnabled=libraryCanRead && libraryLoaded}
        boardSummary.stringValue=boardRevision==nil ? "Private · preparing workspace" : (boardDraftMode ? "Private shared draft":"Private · \(visibleBoard.count) "+(visibleBoard.count==1 ? "tool":"tools"))
        for button in [popBoard,boardResize,boardRemove]{button.isEnabled=canEditBoard && hasSelection}
        boardUp.isEnabled=canEditBoard && hasSelection && boardItems.indexOfSelectedItem>0
        boardDown.isEnabled=canEditBoard && hasSelection && boardItems.indexOfSelectedItem<boardItems.numberOfItems-1
        boardLegacy.isEnabled=canEditBoard && boardIsActive
        boardApps.isEnabled=canEditBoard && boardApps.numberOfItems>0;boardAdd.isEnabled=boardApps.isEnabled && boardApps.selectedItem != nil && visibleBoard.count<4
        let savedAvailable=hosted && savedToolForArrange.map{id in boardApps.itemArray.contains{$0.representedObject as? String==id}}==true
        findSavedTool.isHidden = !savedAvailable;findSavedTool.isEnabled=savedAvailable && canEditBoard
        boardItems.isEnabled=spatialBoard.enabled && !visibleBoard.isEmpty
        historyItems.isEnabled=canEditBoard && !boardHistory.isEmpty
        boardRestore.isEnabled=canEditBoard && (historyItems.selectedItem != nil || (boardHistory.isEmpty && boardPrevious))
        undoProposal.isEnabled=canEditBoard && lastProposal() != nil
        reviewProposal.isEnabled=canEditBoard;copyBoard.isEnabled=canEditBoard
        boardExport.isEnabled = !busy && !closing && hasSelection;boardExportAll.isEnabled = !busy && !closing && !visibleBoard.isEmpty
        verifiedBoardExport.isEnabled=boardExportAll.isEnabled && !boardDraftMode;verifiedBoardPreview.isEnabled = !busy && !closing;verifiedBoardRemix.isEnabled=verifiedBoardExport.isEnabled && boardRevision != nil
        verifiedBoardKeep.isEnabled = !busy && !closing && !boardDraftMode;retainedBoardPlace.isEnabled=verifiedBoardKeep.isEnabled
        promoteBoardDraft.isHidden = !boardDraftMode;cancelBoardDraft.isHidden = !boardDraftMode
        promoteBoardDraft.isEnabled = !busy && !closing && boardDraftMode;cancelBoardDraft.isEnabled=promoteBoardDraft.isEnabled
        catalog.isEnabled = !busy;find.isEnabled = !busy && hasCatalog;search.isEnabled=find.isEnabled
        inspect.isEnabled = !busy;install.isEnabled = !busy && hasPublication && displayed(publicationReview);rollback.isEnabled=install.isEnabled;listInstalled.isEnabled = !busy;installed.isEnabled = !busy;project.isEnabled = !busy && (installed.numberOfItems>0 || installedId != nil);restoreSample.isEnabled = !busy;fork.isEnabled=install.isEnabled;forkID.isEnabled=fork.isEnabled;forkTitle.isEnabled=fork.isEnabled;remixIndex.isEnabled=install.isEnabled;remixText.isEnabled=install.isEnabled;reviewRemix.isEnabled=install.isEnabled;saveRemix.isEnabled = !busy && displayed(remixReview)
        media.isEnabled = !busy && !hasVideo;reopen.isEnabled = !busy && hasVideo;remove.isEnabled = !busy && hasVideo
        prepareCopy.isEnabled = !busy && hasVideo && !receivedCopy && copyReview==nil;acceptCopy.isEnabled = !busy && displayed(copyReview);stopCopy.isEnabled = !busy && copyReview != nil;removeCopy.isEnabled = !busy && receivedCopy
        reviewRoom.isEnabled = !busy && !roomRunning;startRoom.isEnabled = !busy && displayed(roomReview) && !roomRunning;roomHealth.isEnabled = !busy && roomRunning;stopRoom.isEnabled=roomHealth.isEnabled;openRoom.isEnabled = !busy && roomRunning && roomURL != nil
        appearances.isEnabled = !busy;applyTheme.isEnabled = !busy;readTheme.isEnabled = !busy
        listTemplates.isEnabled = !busy;templates.isEnabled = !busy && templates.numberOfItems>0
        templateID.isEnabled = !busy && templates.numberOfItems>0;templateTitle.isEnabled=templateID.isEnabled;templateVersion.isEnabled=templateID.isEnabled;licenseChoice.isEnabled=templateID.isEnabled
        for field in sectionFields.values{field.isEnabled=templateID.isEnabled}
        externalDraft.isEnabled = !busy;draftTemplate.isEnabled = !busy && starterForm() != nil
        installTemplate.isEnabled = !busy && !closing && canvasPromotionReady()
        if hosted{installTemplate.title=canvasSource=="signed" ? "Review signed creation…":(canvasReview?.candidateHasWidget==false ? "Review Blood layout…":"Review creation…")}
        applyLegacyLayout.isHidden = !hosted || (canvasSource != "layout" && canvasSource != "community") || canvasReview?.candidateHasWidget != true
        applyLegacyLayout.isEnabled=installTemplate.isEnabled && !applyLegacyLayout.isHidden
        canvasStage.title=(canvasSource=="community" || canvasSource=="signed-remix") ? "Preview remix edits":"Preview tool"
        canvasStage.setAccessibilityLabel(canvasStage.title)
        canvasStage.isEnabled = !busy && canvasReviewKind != "export" && canvasLiteralForm() != nil && ((canvasSource != "community" && canvasSource != "signed-remix") || canvasLiteralForm()?.license=="CC0-1.0")
        signedImport.isEnabled = !busy && !closing && !boardDraftMode;signedRemix.isEnabled=signedImport.isEnabled; signedReceiptReveal.isHidden=signedReceiptPath==nil;signedReceiptLabel.isHidden=signedReceiptPath==nil;signedReceiptReveal.isEnabled = !busy && signedReceiptPath != nil
        canvasLayoutImport.isEnabled = !busy;canvasRefresh.isEnabled = !busy;canvasCancel.isEnabled = !busy
        canvasRollbackReview.isEnabled = !busy && canvasPreviousAvailable
        canvasRollback.isEnabled = !busy && canvasReviewKind=="rollback" && displayed(canvasReview)
        exportWidget.isEnabled = !busy && canvasCandidate && canvasSource != "signed";exportReview.isEnabled = !busy && canvasSource != "signed" && canvasExportForm() != nil
        exportSave.isEnabled = !busy && canvasReviewKind=="export" && displayed(canvasReview) && reviewedExport == canvasExportForm()
        exportReveal.isEnabled = !busy && canvasExportPath != nil
        let offered=hosted && canvasExportSelection != nil && onPublishExport != nil
        exportPublish.isHidden = !offered;exportReceiptLabel.isHidden = !offered
        exportPublish.isEnabled=offered && !busy && !closing && !reviewModalActive
        let editor:[NSControl]=[canvasID,canvasVersion,canvasTitle,canvasText,canvasLicense,exportTitle,exportDescription,exportAuthor,exportTheme,exportSwap,exportExpand]
        for control in editor{control.isEnabled = !busy}
        nativePreview.isEnabled = !busy;browser.isEnabled = !busy && !hasBrowser;read.isEnabled = !busy && hasBrowser;details.isEnabled=read.isEnabled;stop.isEnabled=read.isEnabled
        refreshHostedTabHeight()
    }
    func request(_ m:[String:Any],done:@escaping(ToolReply)->Void={_ in}){
        guard !busy && !closing && !reviewModalActive else{return};invalidateCanvasSearch();busy=true;last=nil;status.stringValue="Working locally…";refresh()
        let kind=m["kind"] as? String ?? ""
        if hosted,visibleTab==WorkspaceRoute.catalog.index,kind != "publication-library",kind != "publication-library-preview",kind != "publication-signed-origin"{clearLibraryPresentation()}
        // Only the complete paired list/status sequence may repopulate installed
        // tool results. Hide it conservatively after other bridge operations.
        if kind != "canvas-board-status"{searchToolsReady=false}
        if ["canvas-board-status","canvas-board-apply","canvas-board-remix-cancel","canvas-board-remix-geometry","canvas-stage-remix"].contains(kind){searchBoardReady=false}
        var request=m;request["approved"]=true
        bridge.request(request){r in
            self.busy=false;self.last=r
            if !self.closing{
                self.status.stringValue=r?.ok == true ? "Local action completed" : (r == nil ? "Local workspace unavailable. Close and reopen this panel." : "Action not completed. See Action details.")
                if let r=r,!r.ok{self.output.string=r.text}
                if let r=r{done(r)}else{self.searchBoardReady=false;self.searchToolsReady=false;self.clearLibraryPresentation();self.libraryStatus.stringValue="Local tools unavailable. Reopen Paradise.";for value in self.detachedBoard.values{value.0.close()};self.detachedBoard.removeAll();self.visibleBoard.removeAll();self.boardRevision=nil;self.boardPrevious=false;self.boardIsActive=false;self.boardHistory.removeAll();self.historyItems.removeAllItems();self.spatialBoard.update([],revision:nil)};self.refresh()
            }
        }
    }
    func choose()->String?{
        let p=NSOpenPanel();p.canChooseFiles=true;p.canChooseDirectories=false;p.allowsMultipleSelection=false
        return p.runModal() == .OK ? p.url?.path : nil
    }
    func confirm(_ title:String,_ message:String)->Bool{
        let a=NSAlert();a.messageText=title;a.informativeText=message;a.addButton(withTitle:"Approve");a.addButton(withTitle:"Cancel")
        return a.runModal() == .alertFirstButtonReturn
    }
    func catalogPath(_ path:String){request(["kind":"catalog-import","path":path]){r in self.hasCatalog=r.ok;self.output.string=r.text}}
    @objc func importCatalog(){if let path=choose(){catalogPath(path)}}
    @objc func searchCatalog(){request(["kind":"catalog-search","query":search.stringValue]){r in self.output.string=r.text}}
    func publicationPath(_ path:String){hasPublication=false;publicationReview=nil;remixReview=nil;request(["kind":"publication-inspect","path":path]){r in self.hasPublication=r.ok && r.reviewTicket != nil && r.reviewDigest != nil;self.publicationReview=self.hasPublication ? r:nil;self.output.string=r.text}}
    @objc func inspectPublication(){if let path=choose(){publicationPath(path)}}
    func publicationAction(_ kind:String,extra:[String:Any]=[:]){guard displayed(publicationReview),let r=publicationReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return};var m=extra;m["kind"]=kind;m["licenseReviewed"]=true;m["reviewTicket"]=ticket;m["reviewDigest"]=digest;hasPublication=false;publicationReview=nil;request(m){reply in self.output.string=reply.text;if let id=reply.installedId{self.installedId=id};if kind=="publication-remix-draft",reply.ok,reply.reviewTicket != nil,reply.reviewDigest != nil{self.remixReview=reply}}}
    func confirmedInstall(){publicationAction("publication-install")}
    @objc func installPublication(){if confirm("Install this exact local declaration?","Review the signature, attribution, license and capabilities in Action details. No code runs; resource-bearing imports are refused."){confirmedInstall()}}
    @objc func draftRemix(){
        guard let index=Int(remixIndex.stringValue),index>=0,!remixText.stringValue.isEmpty,!forkID.stringValue.isEmpty,!forkTitle.stringValue.isEmpty else{return}
        remixReview=nil
        publicationAction("publication-remix-draft",extra:["id":forkID.stringValue,"title":forkTitle.stringValue,"edits":[["index":index,"text":remixText.stringValue]]])
    }
    @objc func saveReviewedRemix(){
        guard displayed(remixReview),let r=remixReview,let ticket=r.reviewTicket,let digest=r.reviewDigest,
              confirm("Save this exact unsigned remix?","Review the new literal content, inherited license and attribution. No code runs and nothing is published.") else{return}
        remixReview=nil;request(["kind":"publication-remix-save","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){v in self.output.string=v.text}
    }
    private var libraryCanRead:Bool{hosted && searchVisible && !busy && !closing && !reviewModalActive && !boardDraftMode && !canvasCandidate && canvasReview==nil && templateReview==nil && canvasSource.isEmpty && visibleTab==WorkspaceRoute.catalog.index}
    private func clearLibraryPresentation(){
        libraryLoaded=false;libraryItems=[];libraryButtons=[];libraryPreviews=[:];libraryOriginLabels=[:]
        if hosted{tabOutput[WorkspaceRoute.catalog.index]="";if visibleTab==WorkspaceRoute.catalog.index{output.string=""}}
        for view in libraryRows.arrangedSubviews{libraryRows.removeArrangedSubview(view);view.removeFromSuperview()}
        libraryStatus.stringValue="Refresh to see your local tools."
    }
    @objc private func showLocalLibrary(){guard selectRoute(.catalog) else{return};startRoute(.catalog)}
    @objc private func createFromLibrary(){guard libraryCanRead,selectRoute(.canvas) else{return};focusLiteral()}
    @objc private func readLibrary(){
        guard libraryCanRead else{libraryStatus.stringValue="Finish your private Canvas review, then refresh installed tools.";return}
        clearLibraryPresentation();libraryStatus.stringValue="Reading verified local tools…"
        request(["kind":"publication-library"]){r in
            guard self.visibleTab==WorkspaceRoute.catalog.index,self.searchVisible,!self.closing else{return}
            guard r.ok,let items=r.library,items.count<=16,Set(items.map{$0.id}).count==items.count else{self.libraryStatus.stringValue="Local tools unavailable. Try Refresh; no tools were changed.";return}
            self.libraryItems=items.sorted{($0.title.lowercased(),$0.id)<($1.title.lowercased(),$1.id)}
            self.libraryLoaded=true
            self.libraryStatus.stringValue=items.isEmpty ? "No installed tools yet. Create a private tool or review an owned package to get started." : "\(items.count) installed "+(items.count==1 ? "tool":"tools")+" · verified on this device"
            for (index,item) in self.libraryItems.enumerated(){
                let title=NSTextField(wrappingLabelWithString:item.title);title.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);title.textColor=ParadiseTheme.text
                let meta=NSTextField(wrappingLabelWithString:item.id+" · v"+item.version+" · "+item.license);meta.textColor=ParadiseTheme.secondary
                var views:[NSView]=[title,meta]
                if let origin=item.signedProvenance{
                    let label=NSTextField(wrappingLabelWithString:self.libraryOriginText(origin.status,count:origin.count));label.textColor=ParadiseTheme.secondary
                    self.libraryOriginLabels[index]=label;views.append(label)
                }
                if item.previewable{
                    let preview=NSButton(title:"Preview",target:self,action:#selector(self.previewLibraryTool(_:)));preview.tag=index;preview.setAccessibilityLabel("Preview "+item.title);self.libraryButtons.append(preview)
                    let place=NSButton(title:"Find in Arrange",target:self,action:#selector(self.arrangeLibraryTool(_:)));place.tag=index;place.setAccessibilityLabel("Find "+item.title+" in Arrange");self.libraryButtons.append(place)
                    var actions:[NSView]=[preview,place]
                    if item.signedProvenance != nil{
                        let origin=NSButton(title:"Signed origins",target:self,action:#selector(self.reviewLibraryOrigin(_:)));origin.tag=index;origin.setAccessibilityLabel("Review signed origins of "+item.title);self.libraryButtons.append(origin);actions.append(origin)
                    }
                    let row=NSStackView(views:actions);row.orientation = .horizontal;row.spacing=ParadiseTheme.spaceSM;views.append(row)
                    let literal=NSTextField(wrappingLabelWithString:"");literal.font = .systemFont(ofSize:ParadiseTheme.bodySize);literal.textColor=ParadiseTheme.text;literal.isSelectable=true;literal.isHidden=true;literal.setAccessibilityLabel("Exact local preview of "+item.title);self.libraryPreviews[index]=literal;views.append(literal)
                }else{views.append(NSTextField(wrappingLabelWithString:"No literal preview or placement available."))}
                let card=NSStackView(views:views);card.orientation = .vertical;card.alignment = .leading;card.spacing=ParadiseTheme.spaceXS;card.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceSM,left:ParadiseTheme.spaceMD,bottom:ParadiseTheme.spaceSM,right:ParadiseTheme.spaceMD)
                self.libraryRows.addArrangedSubview(card);card.widthAnchor.constraint(equalTo:self.libraryRows.widthAnchor).isActive=true
                for field in [title,meta]+(self.libraryOriginLabels[index].map{[$0]} ?? [])+(self.libraryPreviews[index].map{[$0]} ?? []){field.widthAnchor.constraint(equalTo:card.widthAnchor,constant:-2*ParadiseTheme.spaceMD).isActive=true}
                let divider=NSBox();divider.boxType = .separator;self.libraryRows.addArrangedSubview(divider);divider.widthAnchor.constraint(equalTo:self.libraryRows.widthAnchor).isActive=true
            }
        }
    }
    private func revealActionDetails(){
        refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
        _=window.makeFirstResponder(output);output.scrollRangeToVisible(NSRange(location:0,length:0))
        guard hosted,let inner=output.enclosingScrollView,let outer=inner.superview?.enclosingScrollView,
              let document=outer.documentView,document.isFlipped else{return}
        let frame=document.convert(inner.bounds,from:inner),viewport=outer.contentView.bounds
        // Reveal the complete details panel plus its status, but retain as much
        // preceding context as possible instead of jumping past the heading.
        let top=max(0,frame.minY-2*ParadiseTheme.spaceLG)
        let bottom=max(0,frame.maxY+3*ParadiseTheme.spaceLG-viewport.height)
        outer.contentView.scroll(to:NSPoint(x:0,y:min(top,bottom)))
        outer.reflectScrolledClipView(outer.contentView)
    }
    private func libraryOriginText(_ status:String,count:Int)->String{
        if status=="verified",count>0,count<=128{return "Signed provenance · \(count) verified retained "+(count==1 ? "proof":"proofs")+" · unsigned export held"}
        if status=="none"{return "No retained signed origin for this exact version"}
        return "Signed provenance unavailable · export held"
    }
    @objc private func reviewLibraryOrigin(_ sender:NSButton){
        guard libraryCanRead,libraryLoaded,libraryItems.indices.contains(sender.tag) else{return}
        let item=libraryItems[sender.tag],index=sender.tag
        request(["kind":"publication-signed-origin","id":item.id,"expectedDigest":item.digest]){r in
            guard self.visibleTab==WorkspaceRoute.catalog.index,self.searchVisible,!self.closing else{return}
            guard r.ok,r.selectedDigest==item.digest,let state=r.signedOriginStatus,let count=r.signedOriginCount,["verified","held","none"].contains(state),(0...128).contains(count) else{self.clearLibraryPresentation();self.libraryStatus.stringValue="Signed origin unavailable. Refresh the library.";return}
            self.libraryOriginLabels[index]?.stringValue=self.libraryOriginText(state,count:count)
            if state=="held"{for label in self.libraryOriginLabels.values{label.stringValue=self.libraryOriginText("held",count:0)}}
            self.output.string=r.text;self.status.stringValue=state=="verified" ? "Exact original signed proofs verified. No changes made.":"Signed origin not verified. No changes made."
            self.revealActionDetails()
        }
    }
    private func exactLibraryTool(_ sender:NSButton,after:@escaping(LibraryTool,ToolReply)->Void){
        guard libraryCanRead,libraryLoaded,libraryItems.indices.contains(sender.tag) else{return}
        let item=libraryItems[sender.tag];guard item.previewable else{return}
        request(["kind":"publication-library-preview","id":item.id,"expectedDigest":item.digest]){r in
            guard self.visibleTab==WorkspaceRoute.catalog.index,self.searchVisible,!self.closing else{return}
            guard r.ok,r.selectedDigest==item.digest else{self.clearLibraryPresentation();self.libraryStatus.stringValue="Installed tool changed or preview unavailable. Refresh the library.";return}
            after(item,r)
        }
    }
    @objc private func previewLibraryTool(_ sender:NSButton){
        let index=sender.tag
        exactLibraryTool(sender){_,r in
            for (i,label) in self.libraryPreviews{label.stringValue=i==index ? r.text:"";label.isHidden=i != index}
            self.output.string="Verified local preview · "+(r.selectedDigest ?? "");self.status.stringValue="Exact local preview; nothing placed, published or executed."
            self.refreshHostedTabHeight();self.window.contentView?.layoutSubtreeIfNeeded()
            if let label=self.libraryPreviews[index]{_=label.scrollToVisible(label.bounds)}
        }
    }
    @objc private func arrangeLibraryTool(_ sender:NSButton){
        exactLibraryTool(sender){item,_ in
            guard self.selectRoute(.canvas) else{return}
            self.loadBoard(preferredAppID:item.id){ready in
                guard ready,self.boardApps.selectedItem?.representedObject as? String==item.id,self.boardApps.selectedItem?.title==item.id+" · "+item.version else{self.status.stringValue="Installed tool changed. Refresh before selecting it.";return}
                self.revealWorkflow(self.arrangeWorkflow);_=self.boardApps.scrollToVisible(self.boardApps.bounds);_=self.window.makeFirstResponder(self.boardApps)
                self.status.stringValue="Selected installed tool. Add tool requires a separate exact review."
            }
        }
    }
    @objc func refreshInstalled(){request(["kind":"publication-list"]){r in self.installed.removeAllItems();if r.ok{for item in r.items ?? []{self.installed.addItem(withTitle:item.id+" · "+item.version);self.installed.itemArray.last?.representedObject=item.id}};self.output.string=r.text}}
    @objc func projectWidget(){guard let id=(installed.selectedItem?.representedObject as? String) ?? installedId else{return};request(["kind":"publication-project","id":id]){r in self.output.string=r.text}}
    @objc func clearProjection(){if confirm("Restore sample projection?","Only the selected canvas projection is cleared, not the installed declaration."){request(["kind":"publication-clear-projection"]){r in self.output.string=r.text}}}
    @objc func rollbackPublication(){if confirm("Restore this reviewed installed version?","Exact version approval required. No source is deleted."){publicationAction("publication-rollback")}}
    @objc func forkPublication(){if confirm("Save a new local fork draft?","Retains ancestry and license. It will not install, execute or publish."){publicationAction("publication-fork",extra:["id":forkID.stringValue,"title":forkTitle.stringValue])}}
    func presentMedia(_ r:ToolReply){
        guard r.ok else{return};let u=URL(fileURLWithPath:r.text)
        guard let expected=canonicalPath(self.root.appendingPathComponent("media-preview").path),
              let actual=canonicalPath(r.text),actual==r.text,actual.hasPrefix(expected+"/"),
              (try? FileManager.default.attributesOfItem(atPath:r.text)[.type] as? FileAttributeType) == .typeRegular,
              ["mp4","webm"].contains(u.pathExtension) else{self.status.stringValue="Preview path rejected";return}
        self.player.player=AVPlayer(url:u);self.hasVideo=true;self.status.stringValue="Local preview ready. Play when you choose."
    }
    func mediaPath(_ path:String){request(["kind":"media-import","path":path,"rightsConfirmed":true]){r in self.presentMedia(r)}}
    @objc func reopenMedia(){player.player?.pause();player.player=nil;request(["kind":"media-open"]){r in self.presentMedia(r)}}
    @objc func importMedia(){if let path=choose(),confirm("Import your authorized video?","Confirm you own or have rights to this video. It stays local; no seeding or upload."){mediaPath(path)}}
    @objc func removeMedia(){if confirm("Remove local cache?","Your selected original file remains unchanged."){player.player?.pause();player.player=nil;request(["kind":"media-remove"]){r in if r.ok{self.hasVideo=false;self.copyReview=nil}}}}
    @objc func prepareLocalCopy(){
        if confirm("Prepare a one-shot local copy?","Confirm you own or have rights to this video. The offer expires in nine seconds and never leaves this computer."){
            request(["kind":"media-copy-start","rightsConfirmed":true]){r in self.copyReview=r.ok ? r:nil;self.output.string=r.text}
        }
    }
    func confirmedLocalCopy(){
        guard displayed(copyReview),let r=copyReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
        copyReview=nil
        request(["kind":"media-copy-accept","reviewTicket":ticket,"reviewDigest":digest,"rightsConfirmed":true]){v in self.receivedCopy=v.ok;self.output.string=v.text}
    }
    @objc func acceptLocalCopy(){if confirm("Accept these exact bytes?","Retain the reviewed signed copy in a separate local cache; original stays unchanged."){confirmedLocalCopy()}}
    @objc func stopLocalCopy(){guard let ticket=copyReview?.reviewTicket else{return};copyReview=nil;request(["kind":"media-copy-stop","reviewTicket":ticket]){r in self.output.string=r.text}}
    @objc func removeLocalCopy(){if confirm("Remove the received copy?","Only the separate local received cache changes."){request(["kind":"media-copy-remove"]){r in if r.ok{self.receivedCopy=false};self.output.string=r.text}}}
    @objc func reviewLocalRooms(){roomReview=nil;request(["kind":"room-review"]){r in self.roomReview=r.ok && r.reviewTicket != nil ? r:nil;self.output.string=r.text}}
    @objc func startLocalRooms(){
        guard displayed(roomReview),let r=roomReview,let ticket=r.reviewTicket,let digest=r.reviewDigest,
              confirm("Start reviewed local gateway?","Exact review "+digest+"; loopback only, read-only. No public deployment.") else{return}
        roomReview=nil;request(["kind":"room-start","reviewTicket":ticket,"reviewDigest":digest]){v in
            self.roomRunning=v.ok;self.output.string=v.text
            if let raw=v.roomURL,let url=URL(string:raw),url.scheme=="http",url.host=="127.0.0.1",url.port==8780,url.path=="/sanguine"{self.roomURL=url}else{self.roomURL=nil}
        }
    }
    @objc func checkRoomHealth(){request(["kind":"room-health"]){r in self.output.string=r.text}}
    @objc func stopLocalRooms(){request(["kind":"room-stop"]){r in if r.ok{self.roomRunning=false;self.roomURL=nil};self.output.string=r.text}}
    @objc func openLocalRoom(){if let url=roomURL,roomRunning{NSWorkspace.shared.open(url)}}
    @objc func previewTheme(){
        let light=appearances.indexOfSelectedItem==1
        themePreview.drawsBackground=true
        themePreview.backgroundColor=ParadiseTheme.explicit(.surface,light:light)
        themePreview.textColor=ParadiseTheme.explicit(.heading,light:light)
    }
    @objc func loadTheme(){
        request(["kind":"theme-status"]){r in
            if r.ok,let saved=r.appearance,["light","dark"].contains(saved){
                self.appearances.selectItem(at:saved=="light" ? 1:0);self.previewTheme();self.themeState.stringValue="Saved appearance: "+saved
            }
            self.output.string=r.text
        }
    }
    @objc func saveTheme(){
        let value=appearances.indexOfSelectedItem==1 ? "light":"dark"
        request(["kind":"theme-apply","appearance":value]){r in
            if r.ok,r.appearance==value{self.themeState.stringValue="Saved appearance: "+value+" · canvas refresh requested"}
            self.output.string=r.text
        }
    }
    @objc func refreshTemplates(){loadTemplates()}
    private func loadTemplates(after:@escaping(Bool)->Void={_ in}){
        request(["kind":"template-list"]){r in
            self.templates.removeAllItems()
            if r.ok{for item in r.templates ?? [] where item.sections.count==3 && Set(item.sections.map{$0.key}).count==3{
                self.templates.addItem(withTitle:item.title);self.templates.itemArray.last?.representedObject=item
            }}
            self.selectTemplate();self.output.string=r.text;after(r.ok)
        }
    }
    @objc func selectTemplate(){
        templateReview=nil;reviewedForm=nil
        for view in templateSections.arrangedSubviews{templateSections.removeArrangedSubview(view);view.removeFromSuperview()}
        sectionFields.removeAll()
        guard let item=templates.selectedItem?.representedObject as? StarterTemplate else{templateDescription.stringValue="Load the built-in templates to begin.";refresh();return}
        templateDescription.stringValue=item.description
        templateID.stringValue=item.id+"-"+String(UUID().uuidString.lowercased().prefix(8))
        templateTitle.stringValue=item.title;templateVersion.stringValue="1.0.0";licenseChoice.selectItem(at:0)
        for section in item.sections{
            let label=NSTextField(labelWithString:section.label+":");label.widthAnchor.constraint(equalToConstant:125).isActive=true
            let field=NSTextField(string:section.example);field.delegate=self;field.toolTip="Literal text · up to 300 UTF-8 bytes"
            field.widthAnchor.constraint(greaterThanOrEqualToConstant:420).isActive=true
            let row=NSStackView(views:[label,field]);row.orientation = .horizontal;row.spacing=8
            sectionFields[section.key]=field;templateSections.addArrangedSubview(row)
        }
        status.stringValue="Edit the sections, then stage and review before promoting.";refresh()
    }
    func starterForm()->StarterForm?{
        guard let item=templates.selectedItem?.representedObject as? StarterTemplate,
              templateID.stringValue.range(of:"^[a-z][a-z0-9-]{1,63}$",options:.regularExpression) != nil,
              templateVersion.stringValue.range(of:"^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})$",options:.regularExpression) != nil,
              !templateTitle.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              templateTitle.stringValue.utf8.count<=128 else{return nil}
        var values:[String:String]=[:]
        for section in item.sections{
            guard let field=sectionFields[section.key] else{return nil}
            let text=field.stringValue
            guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,text.utf8.count<=300 else{return nil}
            values[section.key]=text
        }
        return StarterForm(templateId:item.id,id:templateID.stringValue,version:templateVersion.stringValue,title:templateTitle.stringValue,license:licenseChoice.indexOfSelectedItem==1 ? "CC0-1.0":"UNLICENSED",values:values)
    }
    private func canvasLiteralForm()->CanvasLiteralForm?{
        let id=canvasID.stringValue,version=canvasVersion.stringValue,title=canvasTitle.stringValue,text=canvasText.stringValue
        guard id.range(of:"^[a-z][a-z0-9-]{1,63}$",options:.regularExpression) != nil,
            version.range(of:"^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})$",options:.regularExpression) != nil,
            !title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,title.utf8.count<=128,
            !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,text.utf8.count<=900 else{return nil}
        return CanvasLiteralForm(id:id,version:version,title:title,text:text,license:canvasLicense.indexOfSelectedItem==1 ? "CC0-1.0":"UNLICENSED")
    }
    private func canvasExportForm()->CanvasExportForm?{
        guard canvasSource != "signed" else{return nil}
        if canvasSource=="signed-remix"{guard reviewedLiteral != nil,reviewedLiteral==canvasLiteralForm(),exportWidget.state == .on else{return nil}}
        let title=exportTitle.stringValue,description=exportDescription.stringValue,author=exportAuthor.stringValue
        guard !title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,title.utf8.count<=128,
            description.utf8.count<=512,!author.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,author.utf8.count<=128,
            exportWidget.state != .on || canvasCandidate else{return nil}
        return CanvasExportForm(title:title,description:description,author:author,license:"CC0-1.0",theme:exportTheme.indexOfSelectedItem==1 ? "light":"dark",swapped:exportSwap.state == .on,expanded:exportExpand.state == .on,includeCandidate:exportWidget.state == .on)
    }
    private func canvasPromotionReady()->Bool{
        guard canvasReviewKind=="stage",displayed(canvasReview) else{return false}
        if canvasSource=="template"{return reviewedForm != nil && reviewedForm==starterForm()}
        if canvasSource=="literal" || canvasSource=="community"{return reviewedLiteral != nil && reviewedLiteral==canvasLiteralForm()}
        return canvasSource=="agent" || canvasSource=="layout" || canvasSource=="signed"
    }
    private func invalidateCanvasReview(){
        canvasReview=nil;canvasReviewKind="";canvasSource="";reviewedLiteral=nil;reviewedExport=nil
        templateReview=nil;reviewedForm=nil
    }
    @objc func templateEdited(){
        if canvasReviewKind=="stage" && canvasSource=="template"{invalidateCanvasReview()}
        templateReview=nil;reviewedForm=nil
        status.stringValue=starterForm()==nil ? "Use a lowercase app ID, a version like 1.0.0, a title and 1–300 UTF-8 bytes per section." : "Ready to stage updated starter."
        refresh()
    }
    @objc func canvasLiteralEdited(){
        savedToolForArrange=nil
        if canvasReviewKind=="export" || (canvasReviewKind=="stage" && canvasSource=="literal"){invalidateCanvasReview()}else if canvasSource=="community" || canvasSource=="signed-remix"{reviewedLiteral=nil}
        canvasState.stringValue="Draft edited · preview before review"
        refresh()
    }
    @objc func canvasExportEdited(){
        canvasExportSelection=nil;exportReceiptLabel.stringValue=""
        if canvasReviewKind=="export"{invalidateCanvasReview()}
        refresh()
    }
    func controlTextDidChange(_ notification:Notification){
        guard let field=notification.object as? NSTextField else{return}
        if [canvasID,canvasVersion,canvasTitle,canvasText].contains(where:{$0===field}){
            literalEditLatency.begin();defer{literalEditLatency.finish()}
            savedToolForArrange=nil
            if canvasReviewKind=="export" || (canvasReviewKind=="stage" && canvasSource=="literal"){invalidateCanvasReview()}else if canvasSource=="community" || canvasSource=="signed-remix"{reviewedLiteral=nil}
            canvasState.stringValue="Draft edited · preview before review"
            status.stringValue="Literal editor changed. Stage the exact new content before promoting.";refresh();return
        }
        if [exportTitle,exportDescription,exportAuthor].contains(where:{$0===field}){canvasExportEdited();return}
        templateEdited()
    }
    private func updateCanvasState(_ r:ToolReply){
        if let prior=r.previousAvailable{canvasPreviousAvailable=prior}
        if let digest=r.currentDigest{canvasCurrentDigest=digest}
        let current=canvasCurrentDigest.map{String($0.prefix(12))} ?? "No reviewed selection reported"
        let candidate=canvasCandidate ? " · Staged preview available":""
        let previous=canvasPreviousAvailable ? " · Previous version available":""
        canvasState.stringValue="Canvas selection: "+current+candidate+previous
    }
    func loadCanvasStatus(after:@escaping()->Void){
        request(["kind":"canvas-status"]){r in
            if r.ok{self.canvasCurrentDigest=r.currentDigest;self.updateCanvasState(r)}
            if self.canvasReview==nil{self.output.string=r.text}
            after()
        }
    }
    @objc func readCanvasStatus(){loadCanvasStatus(after:{})}
    private func stageCanvas(_ action:[String:Any],source:String,literal:CanvasLiteralForm?=nil,starter:StarterForm?=nil){
        savedToolForArrange=nil;invalidateCanvasReview()
        request(action){r in
            self.output.string=r.text
            if r.ok,r.reviewTicket != nil,r.reviewDigest != nil{
                self.expandCreateWorkflow()
                self.canvasReview=r;self.canvasReviewKind="stage";self.canvasSource=source
                self.reviewedLiteral=literal;self.reviewedForm=starter;self.templateReview=source=="template" ? r:nil
                self.canvasCandidate=true
                self.status.stringValue="Candidate staged privately. Review exact Action details; nothing placed."
            }else{
                self.canvasCandidate=false;self.exportWidget.state = .off
            }
            self.updateCanvasState(r)
            if self.hosted,r.ok,self.canvasPromotionReady(){
                self.canvasState.stringValue=source=="signed" ? "Verified signature · private preview. Review original proof and exact tool before saving.":"Private preview ready · nothing saved or placed. Review creation next."
                self.refresh();self.contentSurface.layoutSubtreeIfNeeded()
                _=self.installTemplate.scrollToVisible(self.installTemplate.bounds);_=self.window.makeFirstResponder(self.installTemplate)
            }
        }
    }
    @objc func stageCanvasLiteral(){
        // A Community draft must use the attributed host remix operation,
        // never the ordinary literal-stage path that would lose its source.
        if canvasSource=="community" || canvasSource=="signed-remix"{editRemixDraft();return}
        guard let form=canvasLiteralForm() else{return}
        if form.license=="CC0-1.0" && !confirm("Grant CC0 to this owned literal tool?","Confirm you own the content and can grant CC0. It remains a private staged candidate until deliberately promoted or exported."){return}
        let request:[String:Any]=["kind":"canvas-stage","id":form.id,"version":form.version,"title":form.title,"text":form.text,"license":form.license]
        stageCanvas(request,source:"literal",literal:form)
    }
    @objc func reviewExternalDraft(){
        let panel=NSOpenPanel();panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        stageCanvas(["kind":"canvas-stage-agent","path":url.path],source:"agent")
    }
    private var hasUnsavedLiteral:Bool{
        (!canvasTitle.stringValue.isEmpty || !canvasText.stringValue.isEmpty) &&
           (lastSavedLiteral==nil || canvasLiteralForm() != lastSavedLiteral)
    }
    @discardableResult func receiveRemixRoute()->Bool{
        // Returning from Community may already be refreshing the two fixed
        // local status reads. Queue only this single explicit handoff at the
        // exact mounted generation; never replace an existing private edit.
        guard !closing,!boardDraftMode,!reviewModalActive,canvasReview==nil,
              canvasSource.isEmpty,!hasUnsavedLiteral else{return false}
        if hosted,searchRefreshInFlight,searchVisible,contentSurface.window===window{
            guard pendingHostedRemixGeneration==nil else{return false}
            pendingHostedRemixGeneration=searchGeneration
            return true
        }
        guard !busy,!closing,!boardDraftMode,canvasSource != "community",!reviewModalActive else{return false}
        tabs.selectTabViewItem(at:WorkspaceRoute.remix.index)
        guard visibleTab == WorkspaceRoute.remix.index else{return false}
        window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)
        openSharedDraft();return true
    }
    @objc func openSharedDraft(){
        guard !busy,!closing,!boardDraftMode,!reviewModalActive else{return}
        if canvasReview != nil || hasUnsavedLiteral || !canvasSource.isEmpty{
            guard confirm("Replace this unsaved editor draft?","The existing local editor fields and staged preview will be replaced only if the shared draft opens. Installed tools and Canvas objects are unchanged.") else{return}
        }
        savedToolForArrange=nil
        invalidateCanvasReview()
        request(["kind":"canvas-stage-remix"]){r in
            self.output.string=r.text
            if r.ok,r.boardDraft==true,r.boardItems != nil {
                self.boardDraftMode=true
                for value in self.detachedBoard.values{value.0.close()};self.detachedBoard.removeAll()
                self.displayBoard(r);self.canvasState.stringValue="Private shared board draft. Arrange it here, review before placing or exporting."
                return
            }
            guard r.ok,r.reviewTicket != nil,r.reviewDigest != nil else{return}
            self.expandCreateWorkflow()
            self.canvasReview=r;self.canvasReviewKind="stage";self.canvasSource="community";self.canvasCandidate=true
            if let title=r.draftTitle,let text=r.draftText{
                self.canvasTitle.stringValue=title;self.canvasText.stringValue=text
                self.canvasID.stringValue="remix-"+String(UUID().uuidString.lowercased().prefix(12))
                self.canvasVersion.stringValue="1.0.0";self.canvasLicense.selectItem(at:1)
            }
            self.canvasState.stringValue="Private remix draft · edit the title or content, then review your changes. Nothing installed or published."
            self.status.stringValue="Private remix opened from the reviewed source."
            if self.hosted{
                self.revealWorkflow(self.createWorkflow)
                _=self.window.makeFirstResponder(self.canvasTitle)
                DispatchQueue.main.async{[weak self] in
                    guard let self=self,self.searchVisible,self.canvasSource=="community",!self.busy,
                          self.canvasTitle.window===self.window,!self.canvasTitle.isHiddenOrHasHiddenAncestor else{return}
                    if self.window.firstResponder===self.window || self.window.firstResponder==nil{_=self.window.makeFirstResponder(self.canvasTitle)}
                }
            }
        }
    }
    @objc func editRemixDraft(){
        guard canvasSource=="community" || canvasSource=="signed-remix",let form=canvasLiteralForm(),form.license=="CC0-1.0",confirm("Review your remix edits?","Confirm that your edits can be released under CC0. Your draft is still private.") else{return}
        let source=canvasSource
        request(["kind":"canvas-edit-remix","id":form.id,"version":form.version,"title":form.title,"text":form.text,"license":form.license]){r in
            self.output.string=r.text;guard r.ok,r.reviewTicket != nil,r.reviewDigest != nil else{return}
            self.canvasReview=r;self.canvasReviewKind="stage";self.canvasSource=source;self.reviewedLiteral=form;self.canvasCandidate=true
            if source=="signed-remix"{self.canvasState.stringValue="Private signed remix ready. Export exact child and admit its parent in Community before publication.";self.exportWidget.state = .on;self.exportTitle.stringValue=form.title;self.refresh();self.revealWorkflow(self.shareWorkflow);_=self.window.makeFirstResponder(self.exportDescription);return}
            self.canvasState.stringValue="Private remix preview ready. Review this exact revision before saving."
            if self.hosted{self.refresh();self.revealWorkflow(self.createWorkflow);_=self.installTemplate.scrollToVisible(self.installTemplate.bounds);_=self.window.makeFirstResponder(self.installTemplate)}
        }
    }
    @objc func readBoard(){loadBoard()}
    private func loadBoard(preferredAppID:String?=nil,after:@escaping(Bool)->Void={_ in}){
        invalidateCanvasReview();request(["kind":"publication-list"]){r in
            let selected=preferredAppID ?? (self.boardApps.selectedItem?.representedObject as? String)
            self.boardApps.removeAllItems();if r.ok{for item in r.items ?? []{self.boardApps.addItem(withTitle:item.id+" · "+item.version);self.boardApps.itemArray.last?.representedObject=item.id}}
            if let selected=selected,let index=self.boardApps.itemArray.firstIndex(where:{$0.representedObject as? String==selected}){self.boardApps.selectItem(at:index)}
            self.request(["kind":"canvas-board-status"]){reply in
                self.displayBoard(reply)
                let ready=reply.ok && reply.boardRevision != nil && r.ok
                self.searchToolsReady=ready && self.searchBoardReady
                after(ready)
            }
        }
    }
    private func displayBoard(_ r:ToolReply){
        output.string=r.text
        searchBoardReady=false
        guard r.ok,let items=r.boardItems else{return}
        if let draft=r.boardDraft{boardDraftMode=draft}
        let selected=boardItems.selectedItem?.representedObject as? String
        let previousEntry=r.boardRevision==boardRevision ? (historyItems.selectedItem?.representedObject as? String):nil
        boardPrevious=r.boardPrevious ?? false;boardIsActive=r.boardActive==true;boardHasLegacy=r.boardLegacyHeld==true || (r.boardActive != true && r.boardLegacyText != nil)
        boardHistory=boardDraftMode ? [] : (r.boardHistory ?? [])
        historyItems.removeAllItems()
        for item in boardHistory where item.undone != true{
            let actorLabel=item.actor=="proposal" ? "Private proposal":(item.actor=="legacy" ? "Previous version":"Local change")
            let label=actorLabel+" · "+item.kind+" · "+String(item.entryId.prefix(8))
            historyItems.addItem(withTitle:label);historyItems.itemArray.last?.representedObject=item.entryId
        }
        if let previousEntry=previousEntry,let i=historyItems.itemArray.firstIndex(where:{$0.representedObject as? String==previousEntry}){historyItems.selectItem(at:i)}
        let oldBoard=visibleBoard
        boardRevision=r.boardRevision;boardItems.removeAllItems();visibleBoard.removeAll()
        searchBoardReady=boardRevision != nil && !boardDraftMode
        for row in items{visibleBoard[row.id]=row;boardItems.addItem(withTitle:row.title+" · "+row.size+" · "+String(row.id.prefix(6)));boardItems.itemArray.last?.representedObject=row.id}
        if let selected=selected,let i=boardItems.itemArray.firstIndex(where:{$0.representedObject as? String == selected}){boardItems.selectItem(at:i)}
        spatialBoard.update(items,revision:boardRevision,active:boardDraftMode || r.boardActive==true,legacyText:boardDraftMode ? nil:r.boardLegacyText,legacyHeld:!boardDraftMode && r.boardLegacyHeld==true);selectSpatialBoard()
        for id in Array(detachedBoard.keys){
            guard let row=visibleBoard[id] else{detachedBoard.removeValue(forKey:id)?.0.close();continue}
            detachedBoard[id]?.0.title=row.title;detachedBoard[id]?.1.stringValue=row.text
            if let r=row.rect,r.valid,oldBoard[id]?.rect != row.rect,let panel=detachedBoard[id]?.0{panel.setContentSize(NSSize(width:max(180,CGFloat(r.w)*0.65),height:max(100,CGFloat(r.h)*0.45)))}
        }
    }
    private func closeSelectedReader(){
        readerOpen=false;selectedReader.clear();readSelected.title="Read selected tool";readSelected.setAccessibilityLabel("Read complete selected tool text")
    }
    private func refreshSelectedReader(){
        let row=spatialBoard.selected.flatMap{visibleBoard[$0]}
        let available = !closing && visibleTab==WorkspaceRoute.canvas.index && boardRevision != nil && row != nil
        readSelected.isEnabled=available && !busy
        readSelected.isHidden = !available
        guard available,!busy,readerOpen else{if !available || busy{closeSelectedReader()};return}
        selectedReader.show(row)
        if selectedReader.isHidden{closeSelectedReader()}
    }
    @objc private func toggleSelectedReader(){
        guard !busy,!closing,boardRevision != nil,let id=spatialBoard.selected,let row=visibleBoard[id] else{return}
        if readerOpen{closeSelectedReader();refreshHostedTabHeight();window.recalculateKeyViewLoop();_=window.makeFirstResponder(readSelected);return}
        readerOpen=true;selectedReader.show(row)
        guard !selectedReader.isHidden else{closeSelectedReader();return}
        readSelected.title="Close tool reader";readSelected.setAccessibilityLabel("Close complete selected tool text")
        refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded();window.recalculateKeyViewLoop()
        _=selectedReader.scrollToVisible(selectedReader.bounds);_=window.makeFirstResponder(selectedReader.detail)
    }
    @objc func selectSpatialBoard(){spatialBoard.selected=boardItems.selectedItem?.representedObject as? String;refresh()}
    @objc func zoomBoardOut(){spatialBoard.zoom(by:0.8)}
    @objc func zoomBoardIn(){spatialBoard.zoom(by:1.25)}
    @objc func fitBoard(){spatialBoard.fitBoard()}
    @objc func toggleBoardSnap(){spatialBoard.snapping=snapBoard.state == .on}
    @objc func historySelectionChanged(){refresh()}
    @objc func showBoardCreate(){
        guard !busy,!closing,!boardDraftMode else{return}
        let entries:[(String,Selector,Bool)]=[("Add selected installed tool",#selector(addBoard),boardAdd.isEnabled),("Create a literal tool",#selector(focusLiteral),true),("Choose a starter",#selector(focusStarter),true),("Preview a private agent draft…",#selector(reviewExternalDraft),true),("Preview signed creation file…",#selector(stageSignedCreation),true),("Preview verified board…",#selector(previewVerifiedBoard),verifiedBoardPreview.isEnabled),("Keep verified board…",#selector(keepVerifiedBoard),verifiedBoardKeep.isEnabled),("Review retained board placement…",#selector(reviewRetainedBoard),retainedBoardPlace.isEnabled),("Remix signed file…",#selector(stageSignedRemix),true),("Review private board proposal…",#selector(reviewBoardProposal),reviewProposal.isEnabled),("Open a shared draft…",#selector(openSharedDraft),true),("Import portable board…",#selector(importBoard),true)]
        let menu=NSMenu();menu.autoenablesItems=false
        for (title,action,enabled) in entries{let item=NSMenuItem(title:title,action:action,keyEquivalent:"");item.target=self;item.isEnabled=enabled;menu.addItem(item)}
        menu.popUp(positioning:nil,at:NSPoint(x:0,y:addCreate.bounds.height),in:addCreate)
    }
    private func revealWorkflow(_ section:CanvasWorkflowSection?){
        guard let section=section,hosted else{return}
        section.setExpanded(true);refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
        guard let scroll=section.enclosingScrollView,let document=scroll.documentView,document.isFlipped else{return}
        let top=document.convert(section.bounds,from:section).minY
        scroll.contentView.scroll(to:NSPoint(x:0,y:max(0,top-12)))
        scroll.reflectScrolledClipView(scroll.contentView)
    }
    @objc private func revealArrangeWorkflow(){revealWorkflow(arrangeWorkflow)}
    @objc private func revealSavedTool(){
        guard hosted,!busy,!closing,!boardDraftMode,let id=savedToolForArrange,
              let index=boardApps.itemArray.firstIndex(where:{$0.representedObject as? String==id}) else{return}
        boardApps.selectItem(at:index);refresh();revealWorkflow(arrangeWorkflow)
        _=boardApps.scrollToVisible(boardApps.bounds);_=window.makeFirstResponder(boardApps)
    }
    @objc private func revealShareWorkflow(){revealWorkflow(shareWorkflow)}
    private func expandCreateWorkflow(){createWorkflow?.setExpanded(true);refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()}
    @objc func focusLiteral(){
        if hosted{
            // New is a local form operation only. Never overwrite an unsaved
            // or staged edit; rotate the ID only on a blank or exactly saved form.
            let unchangedSaved=lastSavedLiteral != nil && canvasLiteralForm()==lastSavedLiteral
            if canvasReview==nil,!canvasCandidate,((canvasID.stringValue.isEmpty && canvasTitle.stringValue.isEmpty && canvasText.stringValue.isEmpty) || unchangedSaved){
                canvasID.stringValue="tool-"+String(UUID().uuidString.lowercased().prefix(12))
                canvasVersion.stringValue="1.0.0";canvasTitle.stringValue="";canvasText.stringValue="";canvasLicense.selectItem(at:0)
                canvasLiteralEdited();canvasState.stringValue="Ready for your new tool"
            }
            revealWorkflow(createWorkflow);window.makeFirstResponder(canvasTitle)
        }else{window.makeFirstResponder(canvasID);canvasID.scrollToVisible(canvasID.bounds)}
    }
    @objc func focusStarter(){
        expandCreateWorkflow()
        let focus={ [weak self] in guard let self=self,self.visibleTab==WorkspaceRoute.canvas.index,!self.closing else{return};self.refreshHostedTabHeight();self.window.contentView?.layoutSubtreeIfNeeded();_=self.templates.scrollToVisible(self.templates.bounds);_=self.window.makeFirstResponder(self.templates)}
        if templates.numberOfItems==0{loadTemplates(after:{ready in if ready{focus()}})}else{focus()}
    }
    @objc func reviewBoardProposal(){
        guard !busy,!closing,!boardDraftMode,boardRevision != nil else{return}
        let panel=NSOpenPanel();panel.title="Select a private Canvas proposal";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        reviewedBoardRequest(["kind":"canvas-board-agent-review","path":url.path],title:"Review this exact private proposal?")
    }
    @objc func copyBoardSnapshot(){
        guard !busy,!closing,!boardDraftMode,let revision=boardRevision,visibleBoard.count<=4 else{return}
        let ordered=boardItems.itemArray.compactMap{$0.representedObject as? String}.compactMap{visibleBoard[$0]}
        guard ordered.count==visibleBoard.count,ordered.allSatisfy({$0.rect?.valid==true}) else{return}
        let objects:[[String:Any]]=ordered.compactMap{row in
            guard let rect=row.rect else{return nil}
            return ["id":row.id,"digest":row.digest,"size":row.size,"title":row.title,"text":row.text,"rect":rect.wire]
        }
        let snapshot:[String:Any]=["revision":revision,"objects":objects]
        guard let bytes=try? JSONSerialization.data(withJSONObject:snapshot,options:[.sortedKeys]),bytes.count<=12000,
            let text=String(data:bytes,encoding:.utf8),confirm("Copy these visible objects?","Your clipboard will contain the current Canvas's literal text and geometry. Only share it with an agent you trust. Nothing is sent automatically.") else{return}
        let clipboard=NSPasteboard.general;clipboard.clearContents()
        if clipboard.setString(text,forType:.string){status.stringValue="Canvas snapshot copied locally."}
    }
    @objc func nudgeLeft(){spatialBoard.nudge(dx:-25,dy:0,resize:false)}
    @objc func nudgeRight(){spatialBoard.nudge(dx:25,dy:0,resize:false)}
    @objc func nudgeUp(){spatialBoard.nudge(dx:0,dy:-25,resize:false)}
    @objc func nudgeDown(){spatialBoard.nudge(dx:0,dy:25,resize:false)}
    @objc func nudgeWider(){spatialBoard.nudge(dx:25,dy:0,resize:true)}
    @objc func nudgeNarrower(){spatialBoard.nudge(dx:-25,dy:0,resize:true)}
    @objc func nudgeTaller(){spatialBoard.nudge(dx:0,dy:25,resize:true)}
    @objc func nudgeShorter(){spatialBoard.nudge(dx:0,dy:-25,resize:true)}
    private func cancelBoardReview(after:@escaping()->Void={}){
        request(["kind":"canvas-board-cancel"]){r in
            self.output.string=r.text
            if r.ok{self.status.stringValue="Board review canceled · nothing changed"}
            after()
        }
    }
    private func reviewGeometry(id:String,rect:BoardRect,revision:String){
        guard !busy,rect.valid,revision==boardRevision,visibleBoard[id] != nil else{return}
        invalidateCanvasReview()
        if boardDraftMode {
            request(["kind":"canvas-board-remix-geometry","id":id,"rect":rect.wire,"expectedRevision":revision]){self.displayBoard($0)}
            return
        }
        request(["kind":"canvas-board-review","action":"geometry","id":id,"rect":rect.wire,"expectedRevision":revision]){r in
            self.output.string=r.text
            guard r.ok,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
            guard self.confirmCanvasReview("Move or resize this exact tool?",r) else{self.cancelBoardReview();return}
            self.request(["kind":"canvas-board-apply","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){self.displayBoard($0)}
        }
    }
    @objc func promoteSpatialDraft(){
        guard boardDraftMode else{return}
        reviewedBoardRequest(["kind":"canvas-board-remix-promote-review"])
    }
    @objc func cancelSpatialDraft(){
        guard boardDraftMode,confirm("Discard this private board draft?","Your installed tools and current Canvas will not change.") else{return}
        request(["kind":"canvas-board-remix-cancel"]){r in
            if r.ok{self.boardDraftMode=false;self.canvasState.stringValue="Private board draft discarded.";self.readBoard()}
        }
    }
    @objc func floatBoard(){
        guard !boardDraftMode,let id=boardItems.selectedItem?.representedObject as? String,let row=visibleBoard[id] else{return}
        if let existing=detachedBoard[id]{existing.0.makeKeyAndOrderFront(nil);return}
        let panel=NSPanel(contentRect:NSRect(x:0,y:0,width:340,height:180),styleMask:[.titled,.closable,.resizable,.utilityWindow],backing:.buffered,defer:false)
        panel.title=row.title;panel.isFloatingPanel=true;panel.isReleasedWhenClosed=false
        let label=NSTextField(wrappingLabelWithString:row.text);label.setAccessibilityLabel(row.title);label.isSelectable=true;label.translatesAutoresizingMaskIntoConstraints=false
        let view=NSView();view.addSubview(label)
        NSLayoutConstraint.activate([label.leadingAnchor.constraint(equalTo:view.leadingAnchor,constant:16),label.trailingAnchor.constraint(equalTo:view.trailingAnchor,constant:-16),label.topAnchor.constraint(equalTo:view.topAnchor,constant:16),label.bottomAnchor.constraint(lessThanOrEqualTo:view.bottomAnchor,constant:-16)])
        panel.contentView=view;if let r=row.rect,r.valid{panel.setContentSize(NSSize(width:max(180,CGFloat(r.w)*0.65),height:max(100,CGFloat(r.h)*0.45)))};panel.center();detachedBoard[id]=(panel,label);panel.makeKeyAndOrderFront(nil)
    }
    private func changeBoard(_ action:String,_ field:String?=nil,_ value:String?=nil){
        invalidateCanvasReview();var q:[String:Any]=["kind":"canvas-board-review","action":action]
        if let field=field,let value=value,let revision=boardRevision{
            q=["kind":"canvas-board-review","action":"batch","expectedRevision":revision,"actions":[["action":action,field:value]]]
        }else if field != nil{return}
        request(q){r in
            self.output.string=r.text
            guard r.ok,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
            guard self.confirmCanvasReview("Change this exact Canvas board?",r) else{self.cancelBoardReview();return}
            self.request(["kind":"canvas-board-apply","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){self.displayBoard($0)}
        }
    }
    @objc func addBoard(){guard let id=boardApps.selectedItem?.representedObject as? String else{return};changeBoard("add","appId",id)}
    private func boardAction(_ action:String){guard let id=boardItems.selectedItem?.representedObject as? String else{return};changeBoard(action,"id",id)}
    @objc func moveBoardUp(){boardAction("up")}
    @objc func moveBoardDown(){boardAction("down")}
    @objc func resizeBoard(){boardAction("resize")}
    @objc func removeBoard(){boardAction("remove")}
    private func lastProposal()->BoardHistoryItem?{
        let undone=Set(boardHistory.compactMap{$0.undoOf})
        return boardHistory.first(where:{$0.actor=="proposal" && $0.undoOf==nil && $0.undone != true && !undone.contains($0.entryId)})
    }
    private func reviewUndo(_ entryId:String){
        guard !boardDraftMode,let revision=boardRevision,boardHistory.contains(where:{$0.entryId==entryId && $0.undone != true}) else{return}
        reviewedBoardRequest(["kind":"canvas-board-review","action":"undo","entryId":entryId,"expectedRevision":revision],title:"Undo this exact reviewed change?")
    }
    @objc func restoreProposal(){if let entry=lastProposal(){reviewUndo(entry.entryId)}}
    @objc func restoreBoard(){
        if let entry=historyItems.selectedItem?.representedObject as? String{reviewUndo(entry)}else if boardHistory.isEmpty && boardPrevious{changeBoard("restore")}
    }
    @objc func legacyBoard(){changeBoard("legacy")}
    private func reviewedBoardRequest(_ q:[String:Any],title:String="Review this exact portable board?",after:@escaping(Bool)->Void={_ in}){
        invalidateCanvasReview();request(q){r in
            self.output.string=r.text
            guard r.ok,let ticket=r.reviewTicket,let digest=r.reviewDigest else{self.revealActionDetails();after(false);return}
            let kind=q["kind"] as? String
            let approval=kind=="canvas-board-proof-retain-review" ? self.canvasReviewChoice(title,r,primaryTitle:"Keep original proofs") == .alertFirstButtonReturn : kind=="canvas-board-proof-place-review" ? self.canvasReviewChoice(title,r,primaryTitle:"Place exact board") == .alertFirstButtonReturn : kind=="canvas-board-proof-remix-review" ? self.canvasReviewChoice(title,r,primaryTitle:"Save exact remix") == .alertFirstButtonReturn : self.confirmCanvasReview(title,r)
            guard approval else{self.cancelBoardReview{after(false)};return}
            self.request(["kind":"canvas-board-apply","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){result in
                if result.ok,q["kind"] as? String == "canvas-board-remix-promote-review"{self.boardDraftMode=false;self.canvasState.stringValue="Reviewed board placed in Canvas."}
                self.displayBoard(result)
                if result.ok,let path=result.exportPath{self.canvasExportPath=path;self.acceptCanvasExport(result,reviewDigest:digest)}
                if !result.ok{self.revealActionDetails()}
                after(result.ok)
            }
        }
    }
    @objc func importBoard(){
        let panel=NSOpenPanel();panel.title="Select a portable board";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        reviewedBoardRequest(["kind":"canvas-board-import-review","path":url.path])
    }
    private func exportBoard(_ ids:[String]){
        guard !ids.isEmpty,let form=canvasExportForm(),!form.description.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,confirm("Export selected CC0 tools?","Only selected exact CC0 declarations are exported, no private workspace data or runtime state. Confirm you have the rights.") else{status.stringValue="Enter layout title, description and author below.";return}
        canvasExportSelection=nil;exportReceiptLabel.stringValue=""
        reviewedBoardRequest(["kind":boardDraftMode ? "canvas-board-remix-export-review":"canvas-board-export-review","ids":ids,"title":form.title,"description":form.description,"author":form.author,"rightsConfirmed":true])
    }
    @objc func exportBoardSelected(){shareWorkflow?.setExpanded(true);guard let id=boardItems.selectedItem?.representedObject as? String else{return};exportBoard([id])}
    @objc func exportBoardAll(){shareWorkflow?.setExpanded(true);exportBoard(boardItems.itemArray.compactMap{$0.representedObject as? String})}
    @objc private func exportVerifiedBoard(){
        guard !busy,!closing,!boardDraftMode else{return}
        shareWorkflow?.setExpanded(true)
        let ids=boardItems.itemArray.compactMap{$0.representedObject as? String}
        guard !ids.isEmpty,let form=canvasExportForm(),!form.description.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{status.stringValue="Enter board title, description and attribution in Share.";revealWorkflow(shareWorkflow);_=window.makeFirstResponder(exportTitle);return}
        guard confirm("Save an attributed board transfer?","Every tool needs one exact verified CC0 origin. This saves the current arrangement without a source arrangement link. For a changed retained board, choose Save attributed board remix instead. Nothing is signed or uploaded.") else{return}
        canvasExportSelection=nil;exportReceiptLabel.stringValue=""
        reviewedBoardRequest(["kind":"canvas-board-proof-export-review","ids":ids,"title":form.title,"description":form.description,"author":form.author,"rightsConfirmed":true],title:"Save this exact verified board transfer?"){ok in
            if ok{self.status.stringValue="Verified board transfer saved locally. Use Show saved file to share explicitly.";self.revealWorkflow(self.shareWorkflow);_=self.window.makeFirstResponder(self.exportReveal)}
        }
    }
    @objc private func exportVerifiedBoardRemix(){
        guard !busy,!closing,!reviewModalActive,!boardDraftMode,let revision=boardRevision else{return}
        shareWorkflow?.setExpanded(true)
        let ids=boardItems.itemArray.compactMap{$0.representedObject as? String}
        guard !ids.isEmpty,let form=canvasExportForm(),!form.description.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{status.stringValue="Enter board title, description and attribution in Share.";revealWorkflow(shareWorkflow);_=window.makeFirstResponder(exportTitle);return}
        request(["kind":"publication-retained-boards"]){r in
            guard r.ok,let all=r.retainedBoards,all.count<=32,Set(all.map{$0.digest}).count==all.count,all.allSatisfy({$0.digest.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil&&(1...4).contains($0.slots)}) else{self.status.stringValue="Retained original boards unavailable.";return}
            let items=all.filter{$0.arrangementRemix != true || $0.signedSource == true};guard !items.isEmpty else{self.status.stringValue="Keep the exact original board before saving a remix. Only bounded signed arrangement history is supported.";return}
            let picker=NSPopUpButton(frame:NSRect(x:0,y:0,width:460,height:32));picker.setAccessibilityLabel("Original retained board")
            for item in items{picker.addItem(withTitle:item.title+" · "+String(item.slots)+" tools · "+String(item.digest.prefix(12)))}
            let alert=NSAlert();alert.messageText="Choose the original arrangement";alert.informativeText="Save changed placements or select exact signed origins for new tools. The original signed source is preserved; the new arrangement remains unsigned. Nothing publishes automatically."
            alert.accessoryView=picker;let review=alert.addButton(withTitle:"Review remix");let cancel=alert.addButton(withTitle:"Cancel");review.keyEquivalent="";cancel.keyEquivalent="\r"
            guard alert.runModal() == .alertFirstButtonReturn,items.indices.contains(picker.indexOfSelectedItem),self.boardRevision==revision else{return}
            let source=items[picker.indexOfSelectedItem].digest
            self.request(["kind":"canvas-board-proof-remix-origins","sourceDigest":source,"expectedRevision":revision,"ids":ids]){origins in
                guard origins.ok,origins.boardRevision==revision,self.boardRevision==revision,let added=origins.addedOrigins,added.count<=4,Set(added.map{$0.slotId}).count==added.count,added.allSatisfy({ids.contains($0.slotId)&&[$0.widgetDigest,$0.creationId,$0.capsuleDigest,$0.publisher].allSatisfy{$0.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil}}) else{self.output.string=origins.text;self.revealActionDetails();return}
                if !added.isEmpty{
                    let details=added.map{a in a.title+" · CC0\nSlot "+a.slotId+"\nOriginal creator key "+a.publisher+"\nCreation "+a.creationId+"\nExact widget "+a.widgetDigest+"\nExact capsule "+a.capsuleDigest}.joined(separator:"\n\n")
                    self.invalidateCanvasSearch();self.reviewModalActive=true
                    defer{self.reviewModalActive=false}
                    let a=NSAlert();a.messageText="Select these exact new tool origins?";a.informativeText="Only these verified new-slot origins are included. No installation or publication."
                    let pane=ParadiseExactReviewPane(text:details)
                    a.addButton(withTitle:"Use these origins");let cancel=a.addButton(withTitle:"Cancel")
                    ParadiseExactReviewPane.configure(a,pane:pane,cancel:cancel)
                    guard ParadiseExactReviewPane.runModal(a,cancel:cancel) == .alertFirstButtonReturn,self.boardRevision==revision else{return}
                }
                self.canvasExportSelection=nil;self.exportReceiptLabel.stringValue=""
                self.reviewedBoardRequest(["kind":"canvas-board-proof-remix-review","sourceDigest":source,"expectedRevision":revision,"ids":ids,"title":form.title,"description":form.description,"author":form.author,"rightsConfirmed":true,"addedOrigins":added.map{$0.wire}],title:"Save exact private arrangement remix?"){ok in
                    if ok{self.status.stringValue="Attributed remix saved privately. Original signed proofs preserved.";self.revealWorkflow(self.shareWorkflow);_=self.window.makeFirstResponder(self.exportReveal)}
                }
            }
        }
    }
    @objc private func previewVerifiedBoard(){
        guard !busy,!closing,!reviewModalActive else{return}
        let panel=NSOpenPanel();panel.title="Select a verified board transfer";panel.message="Verify every placement and all original signed ancestry. Preview only; nothing installs or applies.";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        request(["kind":"publication-board-proof-preview","path":url.path]){r in
            self.output.string=r.text
            if r.ok{self.status.stringValue="Verified board preview · no changes made."}
            self.revealActionDetails()
        }
    }
    @objc private func keepVerifiedBoard(){
        guard !busy,!closing,!boardDraftMode,!reviewModalActive else{return}
        let panel=NSOpenPanel();panel.title="Keep a verified board transfer";panel.message="Keep exact signed proofs and the transfer privately. No tool installation or placement.";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        if canvasReview != nil || hasUnsavedLiteral || !canvasSource.isEmpty{
            guard confirm("Replace current private preview?","Your saved tools and Canvas stay unchanged. The unsaved preview will be replaced by this explicit selection.") else{return}
        }
        reviewedBoardRequest(["kind":"canvas-board-proof-retain-review","path":url.path],title:"Keep exact board and original signed proofs?"){ok in
            if ok{self.status.stringValue="Verified board kept privately. Nothing installed or placed.";self.expandCreateWorkflow();self.revealWorkflow(self.createWorkflow);self.contentSurface.layoutSubtreeIfNeeded();_=self.retainedBoardPlace.scrollToVisible(self.retainedBoardPlace.bounds);_=self.window.makeFirstResponder(self.retainedBoardPlace)}
        }
    }
    @objc private func reviewRetainedBoard(){
        guard !busy,!closing,!boardDraftMode,!reviewModalActive else{return}
        request(["kind":"publication-retained-boards"]){r in
            guard r.ok,let items=r.retainedBoards,items.count<=32,Set(items.map{$0.digest}).count==items.count,items.allSatisfy({$0.digest.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil&&(1...4).contains($0.slots)}) else{self.revealActionDetails();return}
            guard !items.isEmpty else{self.status.stringValue="No retained verified boards. Choose Keep verified board first.";return}
            let picker=NSPopUpButton(frame:NSRect(x:0,y:0,width:460,height:32));picker.setAccessibilityLabel("Retained verified board")
            for item in items{picker.addItem(withTitle:item.title+" · "+String(item.slots)+" tools · "+String(item.digest.prefix(12)))}
            let alert=NSAlert();alert.messageText="Choose a retained board";alert.informativeText="Placement is reviewed separately and requires an empty Canvas. Existing installed tool versions are never changed."
            alert.accessoryView=picker;let review=alert.addButton(withTitle:"Review placement");let cancel=alert.addButton(withTitle:"Cancel");review.keyEquivalent="";cancel.keyEquivalent="\r"
            guard alert.runModal() == .alertFirstButtonReturn,items.indices.contains(picker.indexOfSelectedItem) else{return}
            if self.canvasReview != nil || self.hasUnsavedLiteral || !self.canvasSource.isEmpty{guard self.confirm("Replace current private preview?","The unsaved preview is discarded only by this explicit review.") else{return}}
            self.reviewedBoardRequest(["kind":"canvas-board-proof-place-review","digest":items[picker.indexOfSelectedItem].digest],title:"Place this exact retained board?"){ok in
                if ok{
                    // Re-read the installed declarations and authoritative board.
                    // Return directly to the placed spatial content, not an empty stale tool menu.
                    self.loadBoard{ready in
                        self.status.stringValue=ready ? "Verified board placed. Original signed proofs retained.":"Board placement completed. Refresh to verify the installed tool list."
                        guard ready,self.hosted,self.contentSurface.window===self.window else{return}
                        self.createWorkflow?.setExpanded(false);self.arrangeWorkflow?.setExpanded(false)
                        self.contentSurface.layoutSubtreeIfNeeded();_=self.spatialBoard.scrollToVisible(self.spatialBoard.bounds);_=self.window.makeFirstResponder(self.spatialBoard)
                    }
                }
            }
        }
    }
    @objc private func stageSignedRemix(){
        guard !busy,!closing,!boardDraftMode,!reviewModalActive else{return}
        let panel=NSOpenPanel();panel.title="Select the signed parent creation";panel.message="Verify the complete source ancestry, then edit an inert private child. Nothing installs or publishes.";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        if canvasReview != nil || hasUnsavedLiteral || !canvasSource.isEmpty{guard confirm("Replace current private preview?","Your saved tools and Canvas stay unchanged.") else{return}}
        savedToolForArrange=nil;invalidateCanvasReview()
        request(["kind":"canvas-stage-signed-remix","path":url.path]){r in
            self.output.string=r.text;guard r.ok,r.reviewTicket != nil,r.reviewDigest != nil,let title=r.draftTitle,let text=r.draftText else{self.revealActionDetails();return}
            self.expandCreateWorkflow();self.canvasReview=r;self.canvasReviewKind="stage";self.canvasSource="signed-remix";self.canvasCandidate=true
            self.canvasTitle.stringValue=title;self.canvasText.stringValue=text;self.canvasID.stringValue="remix-"+String(UUID().uuidString.lowercased().prefix(12));self.canvasVersion.stringValue="1.0.0";self.canvasLicense.selectItem(at:1)
            self.canvasState.stringValue="Verified signed parent · private remix. Edit content, preview exact edits, then export. No installation or publication."
            self.status.stringValue="Signed parent verified. No identity or feed data imported."
            self.refresh();self.revealWorkflow(self.createWorkflow);_=self.window.makeFirstResponder(self.canvasTitle)
        }
    }
    @objc private func stageSignedCreation(){
        guard !busy,!closing,!boardDraftMode else{return}
        let panel=NSOpenPanel();panel.title="Select a signed Paradise creation file";panel.message="Inspect the exact signature, creator key, license and inert tool. No installation or publication occurs.";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        if canvasReview != nil || hasUnsavedLiteral || !canvasSource.isEmpty{
            guard confirm("Replace current private preview?","Your saved tools and Canvas are unchanged. The unsaved preview will be replaced only by this explicit selection.") else{return}
        }
        stageCanvas(["kind":"canvas-stage-signed-creation","path":url.path],source:"signed")
    }
    private func validSignedReceiptPath(_ path:String,digest:String)->Bool{
        guard digest.count==64,digest==digest.lowercased(),digest.allSatisfy({$0.isHexDigit}),
              let base=canonicalPath(root.path),canonicalPath(path)==path,URL(fileURLWithPath:path).deletingLastPathComponent().path==base,
              URL(fileURLWithPath:path).lastPathComponent=="signed-creation-"+digest+".json" else{return false}
        var st=stat()
        return lstat(path,&st)==0 && (st.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG) && st.st_uid==getuid() && st.st_nlink==1 && (st.st_mode & 0o077)==0
    }
    @objc private func revealSignedReceipt(){
        guard !busy,let p=signedReceiptPath,let digest=signedReceiptDigest,validSignedReceiptPath(p,digest:digest) else{signedReceiptPath=nil;signedReceiptDigest=nil;refresh();return}
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:p)])
    }
    @objc func stageCanvasLayout(){
        let panel=NSOpenPanel();panel.title="Select a portable layout file";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else{return}
        stageCanvas(["kind":"canvas-stage-layout","path":url.path],source:"layout")
    }
    @objc func reviewTemplate(){
        guard let form=starterForm() else{return}
        if form.license=="CC0-1.0" && !confirm("Grant CC0 to this owned starter?","Confirm the edited content is yours to release under CC0. The candidate is still private until deliberately shared."){return}
        let action:[String:Any]=["kind":"canvas-stage-template","templateId":form.templateId,"id":form.id,"version":form.version,"title":form.title,"license":form.license,"values":form.values]
        stageCanvas(action,source:"template",starter:form)
    }
    private func canvasReviewChoice(_ heading:String,_ r:ToolReply,allowKeep:Bool=false,primaryTitle:String?=nil)->NSApplication.ModalResponse{
        guard !reviewModalActive,displayed(r),let digest=r.reviewDigest,r.text.utf8.count<=40000 else{return .abort}
        invalidateCanvasSearch();reviewModalActive=true;defer{reviewModalActive=false}
        let alert=NSAlert();alert.messageText=heading
        alert.informativeText="Review the exact local recipe, capabilities and digest. Nothing runs or publishes automatically."
        let pane=ParadiseExactReviewPane(text:r.text+"\n\nReview digest: "+digest)
        alert.addButton(withTitle:primaryTitle ?? (allowKeep ? "Add to canvas" : "Approve exact action"))
        if allowKeep{alert.addButton(withTitle:"Keep in tools")}
        let cancel=alert.addButton(withTitle:"Cancel")
        ParadiseExactReviewPane.configure(alert,pane:pane,cancel:cancel)
        return ParadiseExactReviewPane.runModal(alert,cancel:cancel)
    }
    private func confirmCanvasReview(_ heading:String,_ r:ToolReply)->Bool{
        canvasReviewChoice(heading,r) == .alertFirstButtonReturn
    }
    // Called only following explicit UI approval (or by the bounded native smoke).
    func confirmedTemplateInstall(place:Bool=true,legacyPreview:Bool=false){
        guard canvasPromotionReady(),let r=canvasReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
        let saveForBoard=hosted && r.candidateHasWidget==true && !legacyPreview
        let savingLiteral=canvasSource=="literal" ? reviewedLiteral:nil
        // In the inline surface, non-legacy creation first saves the exact tool.
        // Adding it to the spatial board is its own review, never a side effect
        // of a selected-widget projection write or of keeping an installation.
        let kind=saveForBoard || canvasSource=="signed" ? "canvas-keep":(place ? "canvas-promote":"canvas-keep")
        invalidateCanvasReview()
        request(["kind":kind,"reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){v in
            self.output.string=v.text
            if v.ok{self.canvasCandidate=false;self.exportWidget.state = .off;if let savingLiteral=savingLiteral{self.lastSavedLiteral=savingLiteral}}
            if let id=v.installedId{self.installedId=id}
            if v.ok,let path=v.signedReceiptPath,let digest=v.signedReceiptDigest,let id=v.signedSourceId,self.validSignedReceiptPath(path,digest:digest){
                self.signedReceiptPath=path;self.signedReceiptDigest=digest
                let ancestors=v.signedAncestorCount ?? 0
                self.signedReceiptLabel.stringValue=(ancestors>0 ? "Complete signed chain retained · \(ancestors) ancestor"+(ancestors==1 ? "":"s"):"Original signed proof retained")+" · "+String(id.prefix(12))+" · exact capsule "+String(digest.prefix(12))
            }
            self.updateCanvasState(v)
            if self.hosted && !saveForBoard && v.ok{self.canvasState.stringValue="Legacy Blood preview updated. The spatial board is unchanged."}
            guard saveForBoard,v.ok,v.placement=="kept",let id=v.installedId else{return}
            self.canvasState.stringValue="Saved to Tools. The board is unchanged."
            self.savedToolForArrange=id
            self.loadBoard(preferredAppID:id){ready in
                guard place,ready,!self.boardDraftMode,let revision=self.boardRevision,self.visibleBoard.count<4 else{
                    if place{self.canvasState.stringValue="Saved to Tools. Board not changed; refresh or make room before placing it."}
                    self.refresh()
                    if ready,self.hosted,self.findSavedTool.isEnabled{
                        self.canvasState.stringValue=self.visibleBoard.count>=4 ? "Saved to Tools. Canvas has four tools; make room in Arrange before adding this one.":"Saved to Tools. Find it in Arrange for a separate placement review."
                        self.contentSurface.layoutSubtreeIfNeeded();_=self.findSavedTool.scrollToVisible(self.findSavedTool.bounds);_=self.window.makeFirstResponder(self.findSavedTool)
                    };return
                }
                let priorIDs=Set(self.visibleBoard.keys)
                self.reviewedBoardRequest(["kind":"canvas-board-review","action":"batch","expectedRevision":revision,"actions":[["action":"add","appId":id]]],title:"Place this exact saved tool on Canvas?"){placed in
                    self.canvasState.stringValue=placed ? "Reviewed tool placed on your Canvas.":"Saved to Tools. Board placement was not completed."
                    if placed,self.hosted,self.contentSurface.window===self.window{
                        self.createWorkflow?.setExpanded(false)
                        self.savedToolForArrange=nil
                        let added=Set(self.visibleBoard.keys).subtracting(priorIDs)
                        if added.count==1,let newID=added.first,
                           let index=self.boardItems.itemArray.firstIndex(where:{$0.representedObject as? String==newID}){
                            self.boardItems.selectItem(at:index);self.selectSpatialBoard()
                        }
                        self.contentSurface.layoutSubtreeIfNeeded()
                        _=self.spatialBoard.scrollToVisible(self.spatialBoard.bounds)
                        _=self.window.makeFirstResponder(self.spatialBoard)
                    }
                }
            }
        }
    }
    @objc func approveTemplate(){
        guard canvasPromotionReady(),let review=canvasReview else{return}
        if canvasSource=="signed"{
            if canvasReviewChoice("Save exact signed tool and original proof?",review,primaryTitle:"Save to Tools") == .alertFirstButtonReturn{confirmedTemplateInstall(place:false)}
            return
        }
        let canKeep = review.candidateHasWidget == true
        if hosted{
            if !canKeep{
                if canvasReviewChoice("Apply this reviewed legacy layout to the Blood preview?",review,primaryTitle:"Apply to Blood preview") == .alertFirstButtonReturn{confirmedTemplateInstall(legacyPreview:true)}
                return
            }
            let canPlace=hasBoardSnapshot && !boardDraftMode && visibleBoard.count<4
            let choice=canvasReviewChoice("Save this exact tool?",review,allowKeep:canPlace,primaryTitle:canPlace ? "Save & review board placement":"Save to Tools")
            if choice == .alertFirstButtonReturn{confirmedTemplateInstall(place:canPlace)}
            else if canPlace && choice == .alertSecondButtonReturn{confirmedTemplateInstall(place:false)}
            return
        }
        let choice=canvasReviewChoice("Approve this exact canvas candidate?",review,allowKeep:canKeep)
        if choice == .alertFirstButtonReturn{confirmedTemplateInstall()}
        else if canKeep && choice == .alertSecondButtonReturn{confirmedTemplateInstall(place:false)}
    }
    @objc func approveLegacyLayout(){
        guard hosted,(canvasSource=="layout" || canvasSource=="community"),canvasPromotionReady(),let review=canvasReview,
            canvasReviewChoice("Apply this exact legacy layout to the Blood preview? The spatial board remains unchanged.",review,primaryTitle:"Apply to Blood preview") == .alertFirstButtonReturn else{return}
        confirmedTemplateInstall(legacyPreview:true)
    }
    @objc func cancelCanvas(){
        guard confirm("Discard the staged canvas preview?","The approved canvas and installed tools are unchanged.") else{return}
        invalidateCanvasReview()
        request(["kind":"canvas-cancel"]){r in
            self.output.string=r.text
            if r.ok{self.canvasCandidate=false;self.exportWidget.state = .off}
            self.updateCanvasState(r)
        }
    }
    @objc func reviewCanvasRollback(){
        invalidateCanvasReview()
        request(["kind":"canvas-rollback-review"]){r in
            self.output.string=r.text
            if r.ok,r.reviewTicket != nil,r.reviewDigest != nil{self.canvasReview=r;self.canvasReviewKind="rollback"}
            self.updateCanvasState(r)
        }
    }
    func confirmedCanvasRollback(){
        guard canvasReviewKind=="rollback",displayed(canvasReview),let r=canvasReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
        invalidateCanvasReview()
        request(["kind":"canvas-rollback","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){r in
            self.output.string=r.text;self.updateCanvasState(r)
        }
    }
    @objc func approveCanvasRollback(){
        guard canvasReviewKind=="rollback",let r=canvasReview,confirmCanvasReview("Restore this exact previous selection?",r) else{return}
        confirmedCanvasRollback()
    }
    @objc func reviewCanvasExport(){
        guard let form=canvasExportForm(),confirm("Review CC0 portable layout?","Confirm you own the selected content and have rights to grant CC0. Include the exact staged widget only if you explicitly selected it. Export creates a local file; nothing is published.") else{return}
        invalidateCanvasReview();canvasExportPath=nil;canvasExportSelection=nil;exportReceiptLabel.stringValue=""
        let layout:[String:Any]=["theme":form.theme,"swapped":form.swapped,"expanded":form.expanded]
        let action:[String:Any]=["kind":"canvas-export-review","title":form.title,"description":form.description,"author":form.author,"license":form.license,"rightsConfirmed":true,"layout":layout,"includeCandidate":form.includeCandidate]
        request(action){r in
            self.output.string=r.text
            if r.ok,r.reviewTicket != nil,r.reviewDigest != nil{self.canvasReview=r;self.canvasReviewKind="export";self.reviewedExport=form}else if !r.ok{self.revealActionDetails()}
        }
    }
    @objc func approveCanvasExport(){
        guard canvasReviewKind=="export",reviewedExport != nil,reviewedExport==canvasExportForm(),
            let r=canvasReview,let ticket=r.reviewTicket,let digest=r.reviewDigest,confirmCanvasReview("Write this exact local layout file?",r) else{return}
        invalidateCanvasReview()
        request(["kind":"canvas-export","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){v in
            self.output.string=v.text
            if v.ok,let path=v.exportPath,let base=canonicalPath(self.root.path),canonicalPath(path)==path,path.hasPrefix(base+"/"){
                self.canvasExportPath=path;self.acceptCanvasExport(v,reviewDigest:digest)
            }else if !v.ok{self.revealActionDetails()}
        }
    }
    private func acceptCanvasExport(_ result:ToolReply,reviewDigest:String){
        guard hosted,result.ok,let receipt=result.canvasExport,receipt.valid,
              receipt.reviewDigest==reviewDigest,receipt.path==result.exportPath,
              let base=canonicalPath(root.path),canonicalPath(receipt.path)==receipt.path,
              URL(fileURLWithPath:receipt.path).deletingLastPathComponent().path==base else{return}
        var presentation=receipt
        if let path=result.signedReceiptPath,let digest=result.signedReceiptDigest,
           let parent=result.signedSourceId,parent==receipt.previous,validSignedReceiptPath(path,digest:digest){
            presentation.parentProofPath=path
        }
        canvasExportSelection=presentation
        exportReceiptLabel.stringValue="Saved exact CC0 export · "+receipt.title+" · "+String(receipt.digest.prefix(12))+" · Not published"
        refresh();if onPublishExport != nil{
            revealWorkflow(shareWorkflow);contentSurface.layoutSubtreeIfNeeded()
            _=exportPublish.scrollToVisible(exportPublish.bounds);_=window.makeFirstResponder(exportPublish)
        }
    }
    @objc private func offerCanvasExport(){
        guard hosted,!busy,!closing,!reviewModalActive,let receipt=canvasExportSelection,receipt.valid,
              receipt.path==canvasExportPath,let callback=onPublishExport else{return}
        if callback(receipt){canvasExportSelection=nil;exportReceiptLabel.stringValue="";refresh()}
        else{status.stringValue="Community could not open the export. It is still saved locally."}
    }
    @objc func revealCanvasExport(){
        guard let path=canvasExportPath,let base=canonicalPath(root.path),canonicalPath(path)==path,path.hasPrefix(base+"/"),
            (try? FileManager.default.attributesOfItem(atPath:path)[.type] as? FileAttributeType) == .typeRegular else{status.stringValue="Export file no longer available.";canvasExportPath=nil;refresh();return}
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])
    }
    @objc func openNativePreview(){
        if webPreview==nil{
            let preview=LocalWebPreview(hosted:hosted);webPreview=preview
            if hosted{
                inlineWebPreviewSlot.addArrangedSubview(preview.contentSurface)
                preview.contentSurface.widthAnchor.constraint(equalTo:inlineWebPreviewSlot.widthAnchor).isActive=true
                preview.onVisibilityChanged={[weak self,weak preview] in
                    guard let self=self,let preview=preview else{return}
                    self.inlineWebPreviewSlot.isHidden=preview.contentSurface.isHidden
                    self.refreshHostedTabHeight()
                }
            }
        }
        webPreview?.show()
    }
    func hostedOfflinePreviewSelfTest()->Bool{
        guard hosted,visibleTab==WorkspaceRoute.browser.index,!busy else{return false}
        func wait(_ check:()->Bool)->Bool{
            let end=Date(timeIntervalSinceNow:8)
            while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))}
            return false
        }
        openNativePreview()
        guard let preview=webPreview,preview.window==nil,preview.contentSurface.window===window,
              wait({preview.loaded && preview.web.title=="Paradise offline preview"}) else{return false}
        preview.details.performClick(nil)
        guard wait({preview.loaded && preview.web.title=="Local workspace details"}) else{return false}
        preview.stop()
        return inlineWebPreviewSlot.isHidden && preview.contentSurface.isHidden && !preview.loaded &&
               !LocalWebPreview.permits(URL(string:"https://example.invalid"))
    }
    @objc func startBrowser(){request(["kind":"browser-status"]){r in
        self.hasBrowser=false;self.output.string=r.text
        guard r.ok,r.count==1,let id=r.runtimeId,let digest=r.reviewDigest,let nonce=r.approvalNonce else{return}
        if self.confirm("Start reviewed browser runtime?","Runtime "+id+"\nSHA256 "+digest+"\nLocal fixture only; fresh profile."){
            self.request(["kind":"browser-start","runtimeId":id,"reviewDigest":digest,"approvalNonce":nonce]){v in self.hasBrowser=v.ok;self.output.string=v.text}
        }
    }}
    @objc func readBrowser(){request(["kind":"browser-read"]){r in self.output.string=r.text}}
    @objc func openDetails(){request(["kind":"browser-details"]){r in self.output.string=r.text}}
    @objc func stopBrowser(){request(["kind":"browser-stop"]){r in self.hasBrowser=false;self.output.string=r.text}}
    func closeResources(){
        guard !closing else{return};closing=true;literalEditLatency.report("literal-edit-handler");closeSelectedReader();spatialBoard.reportResponsiveness();searchVisible=false;searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch();busy=true;spatialBoard.enabled=false
        for value in detachedBoard.values{value.0.close()};detachedBoard.removeAll();visibleBoard.removeAll()
        boardRevision=nil;boardHistory.removeAll();historyItems.removeAllItems();spatialBoard.update([],revision:nil)
        webPreview?.stop();player.player?.pause();bridge.close();refresh()
    }
    func windowWillClose(_ n:Notification){closeResources();if !hosted{NSApp.terminate(nil)}}
}
#if !PARADISE_INLINE_CANVAS
// The launcher owns this anonymous pipe. Only the fixed marker is meaningful;
// there is deliberately no path, URL, identity, or action payload in the input.
func installRemixRoutePipe(_ panel:ToolPanel)->Bool {
    let handle=FileHandle.standardInput
    let fd=handle.fileDescriptor
    var info=stat()
    guard fstat(fd,&info)==0, (info.st_mode & mode_t(S_IFMT)) == mode_t(S_IFIFO),
          fcntl(fd,F_SETFL,O_NONBLOCK) != -1 else{return false}
    let expected=Array("remix\n".utf8)
    handle.readabilityHandler={[weak panel] input in
        // A marker is an atomic six-byte pipe write. Extra or malformed bytes
        // disable this route rather than being queued or reinterpreted.
        var buffer=[UInt8](repeating:0,count:7)
        let n=buffer.withUnsafeMutableBytes{raw in Darwin.read(fd,raw.baseAddress!,raw.count)}
        if n<0 && (errno==EINTR || errno==EAGAIN){return}
        guard n==expected.count,Array(buffer.prefix(n))==expected else{input.readabilityHandler=nil;return}
        DispatchQueue.main.async{[weak panel] in panel?.receiveRemixRoute()}
    }
    return true
}

@main struct ToolPanelEntry {
static func main(){
let args=Array(CommandLine.arguments.dropFirst()),smoke=args.count==9 && args[0]=="--smoke"
let routePipe = !smoke && args.last=="--route-pipe"
let a=smoke ? Array(args.dropFirst()) : (routePipe ? Array(args.dropLast()):args)
guard (smoke && a.count==8) || (!smoke && (a.count==5 || a.count==6)) else{exit(2)}
let route:WorkspaceRoute
if !smoke && a.count==6{
    guard let selected=WorkspaceRoute(rawValue:a[5]) else{exit(2)}
    route=selected
}else{route = .catalog}
guard let rawRoot=canonicalPath(a[2]),(try? FileManager.default.attributesOfItem(atPath:a[2])[.type] as? FileAttributeType) == .typeDirectory else{exit(2)}
let root=URL(fileURLWithPath:rawRoot)
guard let bridge=try? ToolBridge(node:a[0],script:a[1],root:rawRoot,appStore:a[3],workspace:a[4],diagnostic:smoke) else{exit(2)}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let panel=ToolPanel(bridge:bridge,root:root,route:route);panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
if routePipe && !installRemixRoutePipe(panel){exit(2)}
if !smoke && route == .remix {panel.openSharedDraft()}
if smoke {
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:15);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard !panel.find.isEnabled,!panel.install.isEnabled,!panel.remove.isEnabled else{exit(3)}
    // Verify all fixed route indices and independent output when navigating before a local action.
    guard WorkspaceRoute(rawValue:"catalog")?.index==0,WorkspaceRoute(rawValue:"media")?.index==1,
          WorkspaceRoute(rawValue:"browser")?.index==2,WorkspaceRoute(rawValue:"templates")?.index==3,WorkspaceRoute(rawValue:"canvas")?.index==3,WorkspaceRoute(rawValue:"other")==nil,
          WorkspaceRoute(rawValue:"remix")?.index==3,panel.visibleTab==0 else{exit(22)}
    guard CanvasSelectedReader.selfTest() else{exit(99)}
    print("PASS: native selected-tool reader preserves full bounded literal and clears invalid content.")
    let g=BoardRect(x:100,y:200,w:400,h:500)
    guard g.valid,g.adjusted(dx:-1000,dy:1000,resize:false)==BoardRect(x:0,y:500,w:400,h:500),g.adjusted(dx:1000,dy:-1000,resize:true)==BoardRect(x:100,y:200,w:900,h:100) else{exit(91)}
    var camera=BoardCamera(),v=NSRect(x:8,y:8,width:640,height:360);let anchor=NSPoint(x:184,y:120)
    guard let before=camera.world(anchor,in:v) else{exit(92)}
    camera.scale(by:2,at:anchor,in:v)
    guard let after=camera.world(anchor,in:v),abs(after.x-before.x)<0.000001,abs(after.y-before.y)<0.000001,let roundTrip=camera.screen(before,in:v),abs(roundTrip.x-anchor.x)<0.000001,abs(roundTrip.y-anchor.y)<0.000001 else{exit(93)}
    let frame=camera.frame(g,in:v);guard abs(frame.width-512)<0.000001,abs(frame.height-360)<0.000001 else{exit(94)}
    camera.pan(by:NSPoint(x:-100000,y:100000),in:v);guard camera.offset==NSPoint(x:-1,y:0) else{exit(95)}
    camera.scale(by:1000,at:anchor,in:v);guard camera.zoom==4 else{exit(96)}
    camera.scale(by:0.00001,at:anchor,in:v);guard camera==BoardCamera() else{exit(97)}
    v.size.width=0;guard camera.world(anchor,in:v)==nil else{exit(98)}
    print("PASS: native Canvas camera cursor-anchor round trip, bounded pan, zoom and geometry independence.")
    panel.output.string="Synthetic Discover details";panel.tabs.selectTabViewItem(at:2)
    guard panel.visibleTab==2,panel.output.string.isEmpty,!panel.hasBrowser else{exit(23)}
    panel.output.string="Synthetic Browser details";panel.tabs.selectTabViewItem(at:0)
    guard panel.visibleTab==0,panel.output.string=="Synthetic Discover details",!panel.hasBrowser else{exit(24)}
    panel.output.string=""
    print("PASS: fixed entry routes and separate per-tab action details without runtime start.")
    panel.catalogPath(a[5]);guard wait({!panel.busy}),panel.hasCatalog,panel.find.isEnabled else{print("FAIL synthetic catalog: "+(panel.last?.text ?? "bridge response missing"));exit(4)}
    print("PASS: native synthetic catalog import.")
    panel.search.stringValue="widget";panel.find.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("Synthetic") else{print("FAIL synthetic search: "+(panel.last?.text ?? "response missing"));exit(5)}
    panel.publicationPath(a[6]);guard wait({panel.hasPublication && !panel.busy}),panel.install.isEnabled else{print("FAIL synthetic publication inspection: "+(panel.last?.text ?? "response missing"));exit(6)}
    let inspectedText=panel.output.string
    panel.output.string="Different result";panel.refresh()
    guard !panel.install.isEnabled else{exit(25)}
    panel.confirmedInstall();guard !panel.busy,panel.hasPublication else{exit(26)}
    panel.output.string=inspectedText;panel.refresh()
    guard panel.install.isEnabled else{exit(27)}
    panel.confirmedInstall();guard wait({!panel.busy}),panel.output.string.contains("Synthetic approved widget"),panel.project.isEnabled else{print("FAIL synthetic publication install: "+(panel.last?.text ?? "response missing"));exit(7)}
    panel.project.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("Canvas refresh") else{exit(13)}
    panel.request(["kind":"publication-clear-projection"]){r in panel.output.string=r.text};guard wait({!panel.busy}),panel.output.string.contains("cleared"),panel.output.string.contains("Canvas refresh") else{exit(14)}
    panel.tabs.selectTabViewItem(at:1)
    panel.mediaPath(a[7]);guard wait({panel.hasVideo && !panel.busy}),panel.remove.isEnabled else{print("FAIL synthetic media import: "+panel.status.stringValue+" "+(panel.last?.ok==false ? (panel.last?.text ?? "") : ""));exit(8)}
    guard wait({panel.player.player?.currentItem?.status == .readyToPlay}) else{print("FAIL synthetic AVPlayer: "+(panel.player.player?.currentItem?.error?.localizedDescription ?? "not ready"));exit(9)}
    panel.player.player?.pause();panel.player.player=nil
    panel.request(["kind":"media-remove"]){r in if r.ok{panel.hasVideo=false}}
    guard wait({!panel.busy && !panel.hasVideo}) else{exit(10)}
    panel.tabs.selectTabViewItem(at:2)
    panel.browser.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("not installed"),!panel.hasBrowser else{exit(11)}
    panel.nativePreview.performClick(nil)
    guard wait({panel.webPreview?.loaded==true && panel.webPreview?.web.title=="Paradise offline preview"}),!LocalWebPreview.permits(URL(string:"https://example.invalid")),!LocalWebPreview.permits(URL(fileURLWithPath:"/synthetic")) else{print("FAIL native offline WebKit preview");exit(15)}
    panel.webPreview?.details.performClick(nil);guard wait({panel.webPreview?.loaded==true && panel.webPreview?.web.title=="Local workspace details"}) else{exit(16)}
    panel.webPreview?.stop();guard panel.webPreview?.window?.isVisible==false else{exit(17)}
    print("PASS: actual nonpersistent native WebKit local preview, typed details and close; external URL policy denies.")
    panel.tabs.selectTabViewItem(at:3)
    panel.appearances.selectItem(at:1);panel.applyTheme.performClick(nil);guard wait({!panel.busy}),panel.last?.appearance=="light",panel.output.string.contains("Canvas refresh") else{exit(18)}
    panel.listTemplates.performClick(nil);guard wait({!panel.busy}),panel.templates.numberOfItems>=5 else{exit(19)}
    panel.templateID.stringValue="native-starter";panel.templateTitle.stringValue="Native starter";panel.draftTemplate.performClick(nil);guard wait({!panel.busy}),panel.installTemplate.isEnabled else{exit(20)}
    guard let first=panel.sectionFields.values.first else{exit(28)}
    first.stringValue="Changed section";panel.refresh()
    guard !panel.installTemplate.isEnabled else{exit(29)}
    panel.confirmedTemplateInstall();guard !panel.busy else{exit(30)}
    panel.templateVersion.stringValue="01.0.0";panel.refresh();guard !panel.draftTemplate.isEnabled else{exit(32)}
    panel.templateVersion.stringValue="1.1.0";panel.refresh()
    panel.draftTemplate.performClick(nil);guard wait({!panel.busy}),panel.installTemplate.isEnabled,panel.output.string.contains("Changed section") else{exit(31)}
    panel.templateVersion.stringValue="1.2.0";panel.refresh();guard !panel.installTemplate.isEnabled else{exit(33)}
    panel.confirmedTemplateInstall();guard !panel.busy else{exit(34)}
    panel.draftTemplate.performClick(nil);guard wait({!panel.busy}),panel.installTemplate.isEnabled,panel.output.string.contains("1.2.0") else{exit(35)}
    panel.confirmedTemplateInstall();guard wait({!panel.busy}),panel.last?.installedId=="native-starter",panel.last?.placement=="placed" else{exit(21)}
    print("PASS: actual native appearance selection and exact reviewed starter template installation.")
    panel.canvasRefresh.performClick(nil)
    guard wait({!panel.busy}),let oldDigest=panel.canvasCurrentDigest else{exit(36)}
    panel.canvasID.stringValue="native-canvas-scratch";panel.canvasVersion.stringValue="1.0.0"
    panel.canvasTitle.stringValue="Native scratch";panel.canvasText.stringValue="Exact synthetic canvas text"
    panel.refresh();panel.canvasStage.performClick(nil)
    guard wait({!panel.busy}),panel.installTemplate.isEnabled,panel.output.string.contains("Exact synthetic canvas text") else{exit(37)}
    panel.canvasText.stringValue="Edited after review";panel.refresh()
    guard !panel.installTemplate.isEnabled else{exit(38)}
    panel.confirmedTemplateInstall();guard !panel.busy else{exit(39)}
    panel.canvasText.stringValue="Reviewed synthetic replacement";panel.refresh();panel.canvasStage.performClick(nil)
    guard wait({!panel.busy}),panel.installTemplate.isEnabled else{exit(40)}
    panel.confirmedTemplateInstall()
    guard wait({!panel.busy}),panel.last?.installedId=="native-canvas-scratch",panel.last?.placement=="placed" else{exit(41)}
    panel.canvasRefresh.performClick(nil)
    guard wait({!panel.busy}),panel.canvasPreviousAvailable,panel.canvasCurrentDigest != oldDigest else{exit(42)}
    panel.canvasRollbackReview.performClick(nil)
    guard wait({!panel.busy}),panel.canvasRollback.isEnabled else{exit(43)}
    panel.confirmedCanvasRollback()
    guard wait({!panel.busy}),panel.last?.ok==true else{exit(44)}
    panel.canvasRefresh.performClick(nil)
    guard wait({!panel.busy}),panel.canvasCurrentDigest==oldDigest else{exit(45)}
    panel.canvasID.stringValue="native-canvas-kept";panel.canvasText.stringValue="Keep-only synthetic content";panel.refresh();panel.canvasStage.performClick(nil)
    guard wait({!panel.busy}),panel.installTemplate.isEnabled else{exit(46)}
    panel.confirmedTemplateInstall(place:false)
    guard wait({!panel.busy}),panel.last?.installedId=="native-canvas-kept",panel.last?.placement=="kept" else{exit(47)}
    panel.canvasRefresh.performClick(nil)
    guard wait({!panel.busy}),panel.canvasCurrentDigest==oldDigest else{exit(48)}
    print("PASS: actual native canvas scratch stage, edited form invalidation, reviewed promotion, prior projection rollback and keep-only approval.")
    // A synthetic child that ignores stdin cannot freeze the workspace or
    // allow a later action to consume a delayed stale response.
    let stallURL=root.appendingPathComponent("native-tool-stall.mjs")
    guard !FileManager.default.fileExists(atPath:stallURL.path),
        FileManager.default.createFile(atPath:stallURL.path,contents:Data("setInterval(()=>{},1000);".utf8),attributes:[.posixPermissions:0o600]),
        let stalled=try? ToolBridge(node:a[0],script:stallURL.path,root:rawRoot,appStore:a[3],workspace:a[4],timeoutSeconds:1) else{exit(49)}
    var stallDone=false,stallReply:ToolReply?
    let started=DispatchTime.now().uptimeNanoseconds
    stalled.request(["kind":"media-status"]){r in stallReply=r;stallDone=true}
    guard wait({stallDone}),stallReply==nil,DispatchTime.now().uptimeNanoseconds-started<5_000_000_000 else{exit(50)}
    stallDone=false
    stalled.request(["kind":"media-status"]){r in stallReply=r;stallDone=true}
    guard wait({stallDone}),stallReply==nil else{exit(51)}
    stalled.close();stalled.child.waitUntilExit()
    try? FileManager.default.removeItem(at:stallURL)
    print("PASS: stalled native workspace tool transport times out, fails closed, and refuses follow-up.")
    bridge.close();bridge.child.waitUntilExit()
    guard bridge.child.terminationStatus==0 else{exit(12)}
    print("PASS: native catalog import/search, reviewed local publication installation, AVPlayer ready, cache removal and unavailable browser fail-closed.")
 }else{
    if route != .remix{panel.startRoute(route)}
    app.run()
 }


}
}

#endif
