import AppKit
import Foundation
import CoreFoundation

// A local, data-only preview. It has no file, URL, script, HTML, font or process API.
// Identity and approval stay in the trusted caller; this view only depicts a validated design.
private struct LivingProfilePoint {
    let x:Int, y:Int
}
private struct LivingProfileStroke {
    let color:NSColor, width:Int, points:[LivingProfilePoint]
}
private struct LivingProfileDesign {
    let title:String, signature:String, layout:String
    let accent:NSColor, background:NSColor, reducedMotion:Bool
    let strokes:[LivingProfileStroke]
    let animationKind:String, animationFrames:Int
    var pointCount:Int{strokes.reduce(0){$0+$1.points.count}}
    static func literal(_ value:Any?,limit:Int)->String?{
        guard let s=value as? String,s.utf8.count<=limit,s.utf8.allSatisfy({$0>=32 && $0<=126}) else{return nil}
        return s
    }
    static func integer(_ value:Any?,range:ClosedRange<Int>)->Int?{
        guard let n=value as? NSNumber,CFGetTypeID(n) != CFBooleanGetTypeID(),
              n.doubleValue.isFinite,n.doubleValue.rounded()==n.doubleValue,
              n.doubleValue>=Double(range.lowerBound),n.doubleValue<=Double(range.upperBound) else{return nil}
        return n.intValue
    }
    static func color(_ value:Any?)->NSColor?{
        guard let s=value as? String,s.utf8.count==7,s.first=="#",
              s.utf8.dropFirst().allSatisfy({($0>=48 && $0<=57)||($0>=65 && $0<=70)}),
              let n=UInt32(s.dropFirst(),radix:16) else{return nil}
        return NSColor(srgbRed:CGFloat((n>>16)&255)/255,green:CGFloat((n>>8)&255)/255,blue:CGFloat(n&255)/255,alpha:1)
    }
    init?(_ value:[String:Any]){
        let keys:Set<String>=["title","accent","background","signature","layout","strokes","reducedMotion"]
        guard Set(value.keys)==keys || Set(value.keys)==keys.union(["animation"]) else{return nil}
        var kind="draw",frames=32
        if let raw=value["animation"]{
            guard let a=raw as? [String:Any],Set(a.keys)==["kind","durationMs"],let k=a["kind"] as? String,["draw","wipe","still"].contains(k),let ms=Self.integer(a["durationMs"],range:400...1600),[400,800,1600].contains(ms) else{return nil}
            kind=k;frames=ms/50
        }
        guard
              let title=Self.literal(value["title"],limit:80),!title.trimmingCharacters(in:.whitespaces).isEmpty,
              let signature=Self.literal(value["signature"],limit:160),
              let layout=value["layout"] as? String,["classic","studio","compact"].contains(layout),
              let accent=Self.color(value["accent"]),let background=Self.color(value["background"]),
              let motion=value["reducedMotion"] as? NSNumber,CFGetTypeID(motion)==CFBooleanGetTypeID(),
              let rows=value["strokes"] as? [[String:Any]],rows.count<=16 else{return nil}
        var strokes:[LivingProfileStroke]=[], total=0
        for row in rows{
            guard Set(row.keys)==Set(["color","width","points"]),let color=Self.color(row["color"]),
                  let width=Self.integer(row["width"],range:1...24),
                  let points=row["points"] as? [[String:Any]],!points.isEmpty,points.count<=64 else{return nil}
            total += points.count
            guard total<=256 else{return nil}
            var validated:[LivingProfilePoint]=[]
            for point in points{
                guard Set(point.keys)==Set(["x","y"]),
                      let x=Self.integer(point["x"],range:0...1000),let y=Self.integer(point["y"],range:0...1000) else{return nil}
                validated.append(LivingProfilePoint(x:x,y:y))
            }
            strokes.append(LivingProfileStroke(color:color,width:width,points:validated))
        }
        self.title=title;self.signature=signature;self.layout=layout;self.accent=accent;self.background=background
        self.reducedMotion=motion.boolValue;self.strokes=strokes;self.animationKind=kind;self.animationFrames=frames
    }
}

final class LivingProfileView:NSView {
    private var design:LivingProfileDesign?
    private var timer:Timer?
    private var observers:[NSObjectProtocol]=[]
    private var motionObserver:NSObjectProtocol?
    private var frameIndex=0
    // Only a private editor opts in. Public previews never have input callbacks.
    typealias Brush = (color:String,width:Int,pointLimit:Int)
    private var drawingBrush:(()->Brush?)?
    private var commitDrawing:(([[String:Int]],Brush)->Void)?
    private var undoDrawing:(()->Void)?
    private var activeBrush:Brush?
    private var activePoints:[[String:Int]]=[]
    private var activeStrokeColor:NSColor?
    private var drawingRevision=0
    private var activeRevision=0

    func enableDrawing(brush:@escaping ()->Brush?,commit:@escaping ([[String:Int]],Brush)->Void,undo:@escaping ()->Void){
        cancelDrawing()
        drawingBrush=brush;commitDrawing=commit;undoDrawing=undo
        setAccessibilityLabel("Private signature drawing area")
        setAccessibilityHelp("Drag to draw one stroke. Command-Z undoes the last stroke. Use coordinate entry or Add flourish as keyboard alternatives.")
    }
    func cancelDrawing(){
        activeBrush=nil;activePoints=[];activeStrokeColor=nil;needsDisplay=true
    }
    // The host may detach this surface without closing the primary window.
    // Stop the current animation immediately and discard transient input.
    func suspendPresentation(){
        cancelDrawing();stopTimer();frameIndex=finalFrame;needsDisplay=true
    }
    override var acceptsFirstResponder:Bool{drawingBrush != nil}
    override func keyDown(with event:NSEvent){
        if drawingBrush != nil,event.keyCode==53,activeBrush != nil{cancelDrawing();return}
        if drawingBrush != nil,event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
            event.charactersIgnoringModifiers?.lowercased()=="z"{
            cancelDrawing();undoDrawing?();return
        }
        super.keyDown(with:event)
    }
    private static func normalized(_ p:NSPoint,in rect:NSRect,clamp:Bool)->[String:Int]?{
        guard rect.width.isFinite,rect.height.isFinite,rect.width>0,rect.height>0,p.x.isFinite,p.y.isFinite else{return nil}
        if !clamp && (p.x<rect.minX || p.x>rect.maxX || p.y<rect.minY || p.y>rect.maxY){return nil}
        func coordinate(_ value:CGFloat,_ minimum:CGFloat,_ length:CGFloat)->Int{
            Int((min(1,max(0,(value-minimum)/length))*1000).rounded())
        }
        return ["x":coordinate(p.x,rect.minX,rect.width),"y":coordinate(p.y,rect.minY,rect.height)]
    }
    private static func sample(_ point:[String:Int],into points:inout [[String:Int]],limit:Int,final:Bool){
        guard limit>0,limit<=64 else{return}
        guard let previous=points.last else{points.append(point);return}
        if previous==point{return}
        let distance=abs((point["x"] ?? 0)-(previous["x"] ?? 0))+abs((point["y"] ?? 0)-(previous["y"] ?? 0))
        if !final && distance<8{return}
        if points.count<limit{points.append(point)}
        else if limit>1{points[points.count-1]=point}
    }
    override func mouseDown(with event:NSEvent){
        guard let design=design,let brush=drawingBrush?(),(1...64).contains(brush.pointLimit),
            (1...24).contains(brush.width),let color=LivingProfileDesign.color(brush.color),
            let point=Self.normalized(convert(event.locationInWindow,from:nil),in:drawingRect(design),clamp:false) else{
            super.mouseDown(with:event);return
        }
        cancelDrawing();stopTimer();frameIndex=finalFrame
        activeRevision=drawingRevision;activeBrush=brush;activeStrokeColor=color;activePoints=[point]
        window?.makeFirstResponder(self);needsDisplay=true
    }
    override func mouseDragged(with event:NSEvent){
        guard let brush=activeBrush,let design=design,activeRevision==drawingRevision else{return}
        guard let point=Self.normalized(convert(event.locationInWindow,from:nil),in:drawingRect(design),clamp:true) else{return}
        Self.sample(point,into:&activePoints,limit:brush.pointLimit,final:false);needsDisplay=true
    }
    override func mouseUp(with event:NSEvent){
        guard let brush=activeBrush,let design=design,activeRevision==drawingRevision else{cancelDrawing();return}
        if let point=Self.normalized(convert(event.locationInWindow,from:nil),in:drawingRect(design),clamp:true){
            Self.sample(point,into:&activePoints,limit:brush.pointLimit,final:true)
        }
        let points=activePoints
        cancelDrawing()
        if !points.isEmpty{commitDrawing?(points,brush)}
    }
    private static let frameLimit=32 // Maximum 1.6 seconds, no unbounded looping.
    private var finalFrame:Int{design?.animationFrames ?? Self.frameLimit}
    override var isFlipped:Bool{true}
    override var intrinsicContentSize:NSSize{NSSize(width:300,height:170)}
    override init(frame:NSRect){
        super.init(frame:frame)
        configure()
    }
    required init?(coder:NSCoder){
        super.init(coder:coder)
        configure()
    }
    private func configure(){
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("Living profile preview")
        setAccessibilityValue("No selected design")
        motionObserver=NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,object:nil,queue:.main){[weak self] _ in
            self?.refreshMotion()
        }
    }
    deinit{
        timer?.invalidate()
        for observer in observers{NotificationCenter.default.removeObserver(observer)}
        if let observer=motionObserver{NSWorkspace.shared.notificationCenter.removeObserver(observer)}
    }
    @discardableResult func setDesign(_ value:[String:Any],animate:Bool=true)->Bool{
        // A failed preview is cleared rather than retaining another identity's decoration.
        guard let next=LivingProfileDesign(value) else{clear();return false}
        cancelDrawing();drawingRevision &+= 1;stopTimer();design=next
        setAccessibilityValue(next.title+" · "+next.signature+" · decorative strokes "+String(next.strokes.count))
        if animate{replay()}else{frameIndex=finalFrame;needsDisplay=true}
        return true
    }
    func clear(){
        cancelDrawing();drawingRevision &+= 1;stopTimer();design=nil;frameIndex=0;needsDisplay=true
        setAccessibilityValue("No selected design")
    }
    private var canAnimate:Bool{
        guard let design=design,design.animationKind != "still",!design.reducedMotion,!NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
              let window=window,window.isVisible,!window.isMiniaturized,window.occlusionState.contains(.visible),
              !isHiddenOrHasHiddenAncestor,design.pointCount>0 || !design.signature.isEmpty else{return false}
        return true
    }
    private func stopTimer(){timer?.invalidate();timer=nil}
    private func refreshMotion(){
        // On hide or reduced motion, complete the same static design and stop all timers.
        guard canAnimate else{cancelDrawing();stopTimer();frameIndex=finalFrame;needsDisplay=true;return}
        if frameIndex<finalFrame,timer==nil{startTimer()}
    }
    func replay(){
        stopTimer()
        frameIndex=canAnimate ? 0:finalFrame;needsDisplay=true
        if frameIndex<finalFrame{startTimer()}
    }
    private func startTimer(){
        guard canAnimate,timer==nil else{return}
        let tick=Timer(timeInterval:0.05,repeats:true){[weak self] _ in
            guard let self=self else{return}
            guard self.canAnimate else{self.refreshMotion();return}
            self.frameIndex += 1;self.needsDisplay=true
            if self.frameIndex>=self.finalFrame{self.stopTimer()}
        }
        tick.tolerance=0.01;timer=tick
        RunLoop.main.add(tick,forMode:.common)
    }
    override func viewDidMoveToWindow(){
        super.viewDidMoveToWindow()
        for observer in observers{NotificationCenter.default.removeObserver(observer)}
        observers.removeAll()
        if let window=window{
            for name in [NSWindow.didChangeOcclusionStateNotification,NSWindow.didMiniaturizeNotification,NSWindow.didDeminiaturizeNotification]{
                observers.append(NotificationCenter.default.addObserver(forName:name,object:window,queue:.main){[weak self] _ in self?.refreshMotion()})
            }
            observers.append(NotificationCenter.default.addObserver(forName:NSWindow.didResignKeyNotification,object:window,queue:.main){[weak self] _ in self?.cancelDrawing()})
            observers.append(NotificationCenter.default.addObserver(forName:NSWindow.willCloseNotification,object:window,queue:.main){[weak self] _ in self?.cancelDrawing();self?.stopTimer()})
        }
        cancelDrawing();refreshMotion()
    }
    override func viewDidHide(){super.viewDidHide();refreshMotion()}
    override func viewDidUnhide(){super.viewDidUnhide();refreshMotion()}

    private static func luminance(_ color:NSColor)->CGFloat{
        guard let c=color.usingColorSpace(.sRGB) else{return 0}
        func channel(_ x:CGFloat)->CGFloat{x<=0.04045 ? x/12.92:pow((x+0.055)/1.055,2.4)}
        return 0.2126*channel(c.redComponent)+0.7152*channel(c.greenComponent)+0.0722*channel(c.blueComponent)
    }
    private static func foreground(_ color:NSColor)->NSColor{
        let l=luminance(color)
        return (1.05/(l+0.05))>=((l+0.05)/0.05) ? .white:.black
    }
    private func text(_ value:String,in rect:NSRect,color:NSColor,font:NSFont){
        guard rect.width>0,rect.height>0 else{return}
        let paragraph=NSMutableParagraphStyle();paragraph.lineBreakMode = .byTruncatingTail
        (value as NSString).draw(in:rect,withAttributes:[.font:font,.foregroundColor:color,.paragraphStyle:paragraph])
    }
    private func drawingRect(_ d:LivingProfileDesign)->NSRect{
        let outer=bounds.insetBy(dx:2,dy:2)
        let inset:CGFloat=d.layout=="compact" ? 9:13
        let content=outer.insetBy(dx:inset,dy:inset)
        let titleHeight:CGFloat=d.layout=="compact" ? 22:28
        let sigHeight:CGFloat=d.layout=="studio" ? 32:22
        return NSRect(x:content.minX,y:content.minY+titleHeight+5,width:content.width,height:max(1,content.height-titleHeight-sigHeight-10))
    }
    override func draw(_ dirtyRect:NSRect){
        super.draw(dirtyRect)
        guard bounds.width>=40,bounds.height>=40 else{return}
        let outer=bounds.insetBy(dx:2,dy:2)
        guard let d=design else{
            NSColor.windowBackgroundColor.setFill();NSBezierPath(roundedRect:outer,xRadius:10,yRadius:10).fill()
            text("No selected design",in:outer.insetBy(dx:12,dy:12),color:.secondaryLabelColor,font:.systemFont(ofSize:13))
            return
        }
        NSGraphicsContext.saveGraphicsState();defer{NSGraphicsContext.restoreGraphicsState()}
        let clip=NSBezierPath(roundedRect:outer,xRadius:10,yRadius:10);d.background.setFill();clip.fill();clip.addClip()
        let inset:CGFloat=d.layout=="compact" ? 9:13
        let content=outer.insetBy(dx:inset,dy:inset),titleHeight:CGFloat=d.layout=="compact" ? 22:28
        let sigHeight:CGFloat=d.layout=="studio" ? 32:22
        let titleRect=NSRect(x:content.minX,y:content.minY,width:content.width,height:titleHeight)
        let sigRect=NSRect(x:content.minX,y:content.maxY-sigHeight,width:content.width,height:sigHeight)
        let drawing=drawingRect(d)
        d.accent.setFill();NSBezierPath(rect:NSRect(x:outer.minX,y:outer.minY,width:4,height:outer.height)).fill()
        let fg=Self.foreground(d.background)
        text(d.title,in:titleRect,color:fg,font:.systemFont(ofSize:d.layout=="compact" ? 14:18,weight:.semibold))
        let progress=min(1,CGFloat(frameIndex)/CGFloat(finalFrame))
        let shown=Int((CGFloat(d.signature.count)*progress).rounded(.down))
        text(String(d.signature.prefix(shown)),in:sigRect,color:fg,font:.monospacedSystemFont(ofSize:12,weight:.regular))
        var remaining=d.animationKind=="wipe" ? d.pointCount:Int((CGFloat(d.pointCount)*progress).rounded(.down))
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect:drawing).addClip()
        if d.animationKind=="wipe" && progress<1{NSBezierPath(rect:NSRect(x:drawing.minX,y:drawing.minY,width:drawing.width*progress,height:drawing.height)).addClip()}
        for stroke in d.strokes{
            let n=min(remaining,stroke.points.count);remaining-=n
            guard n>0 else{continue}
            func pos(_ p:LivingProfilePoint)->NSPoint{
                NSPoint(x:drawing.minX+drawing.width*CGFloat(p.x)/1000,y:drawing.minY+drawing.height*CGFloat(p.y)/1000)
            }
            let start=pos(stroke.points[0]);stroke.color.setStroke();stroke.color.setFill()
            if n==1{
                let diameter=CGFloat(stroke.width)
                NSBezierPath(ovalIn:NSRect(x:start.x-diameter/2,y:start.y-diameter/2,width:diameter,height:diameter)).fill()
            }else{
                let path=NSBezierPath();path.move(to:start);path.lineWidth=CGFloat(stroke.width)
                path.lineCapStyle = .round;path.lineJoinStyle = .round
                for p in stroke.points.prefix(n).dropFirst(){path.line(to:pos(p))}
                path.stroke()
            }
        }
        if let brush=activeBrush,let color=activeStrokeColor,!activePoints.isEmpty{
            func position(_ p:[String:Int])->NSPoint{
                NSPoint(x:drawing.minX+drawing.width*CGFloat(p["x"] ?? 0)/1000,y:drawing.minY+drawing.height*CGFloat(p["y"] ?? 0)/1000)
            }
            color.setStroke();color.setFill()
            let start=position(activePoints[0]),width=CGFloat(brush.width)
            if activePoints.count==1{
                NSBezierPath(ovalIn:NSRect(x:start.x-width/2,y:start.y-width/2,width:width,height:width)).fill()
            }else{
                let path=NSBezierPath();path.move(to:start);path.lineWidth=width
                path.lineCapStyle = .round;path.lineJoinStyle = .round
                for point in activePoints.dropFirst(){path.line(to:position(point))}
                path.stroke()
            }
        }
        NSGraphicsContext.restoreGraphicsState()
    }
    // Staged native smoke helper: validates the exact data contract and rejects unsafe fields.
    static func selfTest()->Bool{
        let valid:[String:Any]=["title":"Profile","signature":"ASCII <3","layout":"studio","accent":"#8C1D2C","background":"#151215","reducedMotion":true,
            "strokes":[["color":"#FFFFFF","width":2,"points":[["x":0,"y":0],["x":1000,"y":1000]]]]]
        guard let parsed=LivingProfileDesign(valid),parsed.pointCount==2 else{return false}
        for (key,value) in [("title","a\n"),("title"," "),("accent","#00000000"),("layout","http"),("reducedMotion",1)] as [(String,Any)]{
            var invalid=valid;invalid[key]=value
            if LivingProfileDesign(invalid) != nil{return false}
        }
        var invalid=valid;invalid["script"]="noop"
        guard LivingProfileDesign(invalid)==nil else{return false}
        invalid=valid;invalid["strokes"]=[["color":"#FFFFFF","width":true,"points":[["x":0,"y":0]]]]
        guard LivingProfileDesign(invalid)==nil else{return false}
        invalid=valid;invalid["strokes"]=[["color":"#FFFFFF","width":2,"points":[["x":1001,"y":0]]]]
        guard LivingProfileDesign(invalid)==nil else{return false}
        var animated=valid;animated["animation"]=["kind":"wipe","durationMs":400]
        guard let parsedAnimation=LivingProfileDesign(animated),parsedAnimation.animationKind=="wipe",parsedAnimation.animationFrames==8 else{return false}
        animated["animation"]=["kind":"script","durationMs":400];guard LivingProfileDesign(animated)==nil else{return false}
        animated["animation"]=["kind":"draw","durationMs":401];guard LivingProfileDesign(animated)==nil else{return false}
        let view=LivingProfileView(frame:NSRect(x:0,y:0,width:300,height:170))
        guard view.setDesign(valid),view.timer==nil,view.frameIndex==Self.frameLimit else{return false}
        let rect=NSRect(x:10,y:20,width:200,height:80)
        guard normalized(NSPoint(x:110,y:60),in:rect,clamp:false)==["x":500,"y":500],
            normalized(NSPoint(x:9,y:20),in:rect,clamp:false)==nil,
            normalized(NSPoint(x:300,y:-1),in:rect,clamp:true)==["x":1000,"y":0] else{return false}
        var points:[[String:Int]]=[]
        for x in stride(from:0,through:1000,by:10){sample(["x":x,"y":0],into:&points,limit:64,final:x==1000)}
        guard points.count==64,points.first==["x":0,"y":0],points.last==["x":1000,"y":0] else{return false}
        view.enableDrawing(brush:{("#FFFFFF",4,64)},commit:{_,_ in},undo:{})
        guard view.setDesign(valid,animate:false),view.timer==nil,view.frameIndex==Self.frameLimit else{return false}
        view.clear();return view.design==nil && view.timer==nil && view.activeBrush==nil && view.activePoints.isEmpty
    }
}
