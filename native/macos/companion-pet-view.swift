import AppKit
import Foundation
import CoreFoundation

// Presentation-only local pet. The trusted caller supplies actual session state.
// This file does not connect to agents, grant cosmetic rewards, read files, or load assets.
final class CompanionPetView:NSView {
    private enum State:String {
        case disconnected,idle,working,waitingApproval="waiting-approval",done,failed,unknown
        var label:String{
            switch self{
            case .disconnected:return "Disconnected"
            case .idle:return "Ready"
            case .working:return "Working"
            case .waitingApproval:return "Waiting for approval"
            case .done:return "Done"
            case .failed:return "Failed"
            case .unknown:return "Status unknown"
            }
        }
    }
    // One closed, renderer-neutral recipe for live and decorative presentation.
    // The trusted Social host supplies effective earned assets; Agent exposes free presets only.
    private struct Appearance:Equatable {
        let fill:String,accessory:String,animation:String
        static let initial=Appearance(fill:"#8C1D2C",accessory:"none",animation:"still")
        static let colors:[String:NSColor]=[
            "#8C1D2C":NSColor(srgbRed:140.0/255,green:29.0/255,blue:44.0/255,alpha:1),
            "#C75B79":NSColor(srgbRed:199.0/255,green:91.0/255,blue:121.0/255,alpha:1),
            "#365F86":NSColor(srgbRed:54.0/255,green:95.0/255,blue:134.0/255,alpha:1),
            "#398054":NSColor(srgbRed:57.0/255,green:128.0/255,blue:84.0/255,alpha:1)
        ]
        static let accessories:Set<String>=["none","bow","cap","glasses","scarf","link"]
        static let animations:Set<String>=["still","blink","bounce"]
        static func parse(_ raw:[String:Any])->Appearance?{
            guard Set(raw.keys).isSubset(of:["petColor","accessory","animation"]) else{return nil}
            var fill=initial.fill,accessory=initial.accessory,animation=initial.animation
            if let rawColor=raw["petColor"]{
                guard let c=rawColor as? [String:Any],Set(c.keys)==["fill"],let f=c["fill"] as? String,colors[f] != nil else{return nil}
                fill=f
            }
            if let rawAccessory=raw["accessory"]{
                guard let a=rawAccessory as? [String:Any],Set(a.keys)==["shape"],let shape=a["shape"] as? String,accessories.contains(shape) else{return nil}
                accessory=shape
            }
            if let rawAnimation=raw["animation"]{
                guard let a=rawAnimation as? [String:Any],let kind=a["kind"] as? String,animations.contains(kind) else{return nil}
                // Effective catalog may carry its fixed duration/repeat metadata.
                // Never use caller timings to control the renderer.
                if Set(a.keys) != ["kind"]{
                    guard kind != "still",Set(a.keys)==["kind","durationMs","maxRepeats"],
                          let duration=a["durationMs"] as? NSNumber,CFGetTypeID(duration) != CFBooleanGetTypeID(),
                          let repeats=a["maxRepeats"] as? NSNumber,CFGetTypeID(repeats) != CFBooleanGetTypeID(),
                          duration.doubleValue==(kind=="blink" ? 180:300),repeats.doubleValue==1 else{return nil}
                }
                animation=kind
            }
            return Appearance(fill:fill,accessory:accessory,animation:animation)
        }
    }
    static func validSharedAppearance(_ raw:[String:Any])->Bool{
        Set(raw.keys)==["petColor","accessory","animation"] && Appearance.parse(raw) != nil
    }
    static let freeColors=[("Sanguine","#8C1D2C"),("Rose","#C75B79"),("Ink","#365F86")]
    static let freeAccessories=[("None","none"),("Bow","bow"),("Cap","cap")]
    static let freeAnimations=[("Still","still"),("Blink","blink")]
    static func freeRecipe(color:Int,accessory:Int,animation:Int)->[String:Any]{
        func choice(_ list:[(String,String)],_ index:Int)->String{list.indices.contains(index) ? list[index].1 : list[0].1}
        return ["petColor":["fill":choice(freeColors,color)],"accessory":["shape":choice(freeAccessories,accessory)],"animation":["kind":choice(freeAnimations,animation)]]
    }
    private var decorative=false
    private var state:State = .disconnected
    private var petAppearance=Appearance.initial
    private var reducedMotion=true
    private var timer:Timer?
    private var burstFrame=0
    private var observers:[NSObjectProtocol]=[]
    private var motionObserver:NSObjectProtocol?
    private var lastFrame:Int{petAppearance.animation == "blink" ? 6 : 10} // one 180/300-ms burst, never continuous
    override var isFlipped:Bool{true}
    override var intrinsicContentSize:NSSize{NSSize(width:148,height:102)}
    override init(frame:NSRect){super.init(frame:frame);configure()}
    required init?(coder:NSCoder){super.init(coder:coder);configure()}
    private func configure(){
        setAccessibilityElement(true);setAccessibilityRole(.image);setAccessibilityLabel("Agent companion")
        setAccessibilityValue(state.label)
        motionObserver=NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,object:nil,queue:.main){[weak self] _ in self?.stopIfUnavailable()}
    }
    deinit{
        timer?.invalidate()
        for token in observers{NotificationCenter.default.removeObserver(token)}
        if let token=motionObserver{NSWorkspace.shared.notificationCenter.removeObserver(token)}
    }
    @discardableResult func setState(_ state:String,cosmetics:[String:Any]=[:],reducedMotion:Bool=true)->Bool{
        let wasDecorative=decorative;decorative=false;setAccessibilityLabel("Agent companion")
        guard let next=State(rawValue:state),let nextAppearance=Appearance.parse(cosmetics) else{
            stopBurst();self.state = .unknown;self.petAppearance = .initial;self.reducedMotion=true
            setAccessibilityValue(self.state.label);needsDisplay=true;return false
        }
        let changed=wasDecorative || self.state != next || petAppearance != nextAppearance || self.reducedMotion != reducedMotion
        guard changed else{return true} // repeated heartbeat cannot keep restarting motion
        let transitioned = !wasDecorative && self.state != next
        stopBurst();self.state=next;petAppearance=nextAppearance;self.reducedMotion=reducedMotion
        setAccessibilityValue(next.label);needsDisplay=true
        // Only real working/done transitions may animate; idle, waits, hidden or static modes do not poll.
        if transitioned && (next == .working || next == .done) && canAnimate{beginBurst()}
        return true
    }
    @discardableResult func setDecorativeAppearance(cosmetics:[String:Any],animate:Bool=false)->Bool{
        // Decorative profile previews are never an agent state source.
        stopBurst();decorative=true;state = .idle;reducedMotion = !animate
        setAccessibilityLabel("Companion appearance")
        guard let appearance=Appearance.parse(cosmetics) else{petAppearance = .initial;setAccessibilityValue("Appearance unavailable");needsDisplay=true;return false}
        petAppearance=appearance;setAccessibilityValue("Appearance preview, not live status");needsDisplay=true
        if animate && canAnimate{beginBurst()}
        return true
    }
    func clear(){stopBurst();decorative=false;state = .disconnected;petAppearance = .initial;reducedMotion=true;setAccessibilityLabel("Agent companion");setAccessibilityValue(state.label);needsDisplay=true}
    private var canAnimate:Bool{
        guard petAppearance.animation != "still",!reducedMotion,!NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,!isHiddenOrHasHiddenAncestor,
              let window=window,window.isVisible,!window.isMiniaturized,window.occlusionState.contains(.visible) else{return false}
        return decorative || state == .working || state == .done
    }
    private func stopBurst(){timer?.invalidate();timer=nil;burstFrame=0}
    private func stopIfUnavailable(){if !canAnimate{stopBurst();needsDisplay=true}}
    private func beginBurst(){
        guard canAnimate,timer==nil else{return}
        let t=Timer(timeInterval:0.03,repeats:true){[weak self] _ in
            guard let self=self else{return}
            guard self.canAnimate else{self.stopBurst();self.needsDisplay=true;return}
            self.burstFrame += 1
            if self.burstFrame>=self.lastFrame{self.stopBurst()}
            self.needsDisplay=true
        }
        t.tolerance=0.005;timer=t;RunLoop.main.add(t,forMode:.common)
    }
    override func viewDidMoveToWindow(){
        super.viewDidMoveToWindow()
        for token in observers{NotificationCenter.default.removeObserver(token)}
        observers.removeAll()
        if let window=window{
            for name in [NSWindow.didChangeOcclusionStateNotification,NSWindow.didMiniaturizeNotification,NSWindow.didDeminiaturizeNotification]{
                observers.append(NotificationCenter.default.addObserver(forName:name,object:window,queue:.main){[weak self] _ in self?.stopIfUnavailable()})
            }
            observers.append(NotificationCenter.default.addObserver(forName:NSWindow.willCloseNotification,object:window,queue:.main){[weak self] _ in self?.stopBurst()})
        }
        stopIfUnavailable()
    }
    override func viewDidHide(){super.viewDidHide();stopBurst();needsDisplay=true}
    override func viewDidUnhide(){super.viewDidUnhide();stopIfUnavailable()}
    private static func contrastForeground(_ color:NSColor)->NSColor{
        guard let c=color.usingColorSpace(.sRGB) else{return .white}
        func lin(_ x:CGFloat)->CGFloat{x<=0.04045 ? x/12.92:pow((x+0.055)/1.055,2.4)}
        let l=0.2126*lin(c.redComponent)+0.7152*lin(c.greenComponent)+0.0722*lin(c.blueComponent)
        return 1.05/(l+0.05)>=(l+0.05)/0.05 ? .white:.black
    }
    override func draw(_ dirtyRect:NSRect){
        super.draw(dirtyRect)
        guard bounds.width>=60,bounds.height>=44 else{return}
        NSGraphicsContext.saveGraphicsState();defer{NSGraphicsContext.restoreGraphicsState()}
        NSBezierPath(rect:bounds).addClip()
        let labelHeight:CGFloat=18
        let scale=min((bounds.width-8)/100,max(1,(bounds.height-labelHeight-4))/76)
        let w:CGFloat=100*scale,h:CGFloat=76*scale
        let origin=NSPoint(x:bounds.midX-w/2,y:bounds.minY+max(0,(bounds.height-labelHeight-h)/2))
        let burst=timer==nil ? 0:sin(CGFloat(burstFrame)*CGFloat.pi/CGFloat(lastFrame))*4
        let dy=petAppearance.animation=="bounce" ? -burst:0
        func p(_ x:CGFloat,_ y:CGFloat)->NSPoint{NSPoint(x:origin.x+x*scale,y:origin.y+(y+dy)*scale)}
        func rect(_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ height:CGFloat)->NSRect{NSRect(origin:p(x,y),size:NSSize(width:width*scale,height:height*scale))}
        func oval(_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ height:CGFloat,_ color:NSColor){
            color.setFill();NSBezierPath(ovalIn:rect(x,y,width,height)).fill()
        }
        func line(_ points:[NSPoint],color:NSColor,width:CGFloat=2){
            guard let first=points.first else{return};color.setStroke();let path=NSBezierPath();path.move(to:first)
            for point in points.dropFirst(){path.line(to:point)}
            path.lineWidth=width*scale;path.lineCapStyle = .round;path.lineJoinStyle = .round;path.stroke()
        }
        let fill=Appearance.colors[petAppearance.fill] ?? Appearance.colors[Appearance.initial.fill]!
        let ink=Self.contrastForeground(fill)
        // Original small blood-drop companion, drawn from local path geometry.
        let body=NSBezierPath();body.move(to:p(50,6))
        body.curve(to:p(86,49),controlPoint1:p(59,20),controlPoint2:p(86,29))
        body.curve(to:p(50,73),controlPoint1:p(86,66),controlPoint2:p(70,73))
        body.curve(to:p(14,49),controlPoint1:p(30,73),controlPoint2:p(14,66))
        body.curve(to:p(50,6),controlPoint1:p(14,29),controlPoint2:p(41,20))
        body.close();fill.setFill();body.fill()
        // Soft, clipped highlight drawn in the same vector space, no asset or shader.
        NSGraphicsContext.saveGraphicsState();body.addClip()
        oval(27,23,12,23,NSColor.white.withAlphaComponent(0.14));NSGraphicsContext.restoreGraphicsState()
        let blinking=petAppearance.animation=="blink" && timer != nil && (2...3).contains(burstFrame)
        if blinking || state == .disconnected{
            line([p(31,43),p(39,43)],color:ink);line([p(61,43),p(69,43)],color:ink)
        }else{oval(32,39,6,9,ink);oval(62,39,6,9,ink)}
        switch state{
        case .working:
            for i in 0..<3{oval(39+CGFloat(i)*9,57,4,4,(timer != nil && burstFrame%3==i) ? .systemYellow:ink)}
        case .waitingApproval:
            line([p(50,51),p(50,57)],color:ink);oval(48.5,60,3,3,ink)
        case .done:
            line([p(42,56),p(50,61),p(58,56)],color:ink)
        case .failed,.unknown:
            line([p(43,62),p(50,57),p(57,62)],color:ink)
        case .idle,.disconnected:
            line([p(46,58),p(54,58)],color:ink)
        }
        switch petAppearance.accessory{
        case "bow":
            line([p(21,23),p(29,30),p(21,35),p(21,23),p(29,30),p(37,23),p(37,35),p(29,30)],color:ink,width:2)
        case "cap":
            ink.setFill();NSBezierPath(roundedRect:rect(34,12,32,10),xRadius:3*scale,yRadius:3*scale).fill()
            line([p(32,23),p(71,23)],color:ink,width:3)
        case "glasses":
            ink.setStroke()
            for x in [CGFloat(26),CGFloat(56)]{let ring=NSBezierPath(roundedRect:rect(x,35,18,17),xRadius:4*scale,yRadius:4*scale);ring.lineWidth=2*scale;ring.stroke()}
            line([p(44,42),p(56,42)],color:ink)
        case "scarf":
            line([p(22,62),p(77,62),p(67,69)],color:ink,width:3)
        case "link":
            ink.setStroke();for x in [CGFloat(70),CGFloat(76)]{let ring=NSBezierPath(ovalIn:rect(x,27,9,6));ring.lineWidth=1.8*scale;ring.stroke()}
        default:break
        }
        let style=NSMutableParagraphStyle();style.alignment = .center;style.lineBreakMode = .byTruncatingTail
        ((decorative ? "Appearance preview" : state.label) as NSString).draw(in:NSRect(x:bounds.minX,y:bounds.maxY-labelHeight,width:bounds.width,height:labelHeight),withAttributes:[.font:NSFont.systemFont(ofSize:11,weight:.medium),.foregroundColor:NSColor.labelColor,.paragraphStyle:style])
    }
    // Native smoke helper staged for the actual AppKit build.
    static func selfTest()->Bool{
        let v=CompanionPetView(frame:NSRect(x:0,y:0,width:148,height:102))
        for state in ["disconnected","idle","working","waiting-approval","done","failed","unknown"]{
            guard v.setState(state),v.timer==nil else{return false}
        }
        let good:[String:Any]=["petColor":["fill":"#C75B79"],"accessory":["shape":"bow"],"animation":["kind":"blink","durationMs":180,"maxRepeats":1]]
        guard v.setState("working",cosmetics:good,reducedMotion:false),v.timer==nil,v.petAppearance.fill=="#C75B79" else{return false}
        guard !v.setState("working",cosmetics:["url":"file:///secret"]),v.state == .unknown,v.timer==nil else{return false}
        guard !v.setState("working",cosmetics:["animation":["kind":"bounce","durationMs":10000,"maxRepeats":1]]) else{return false}
        guard v.setDecorativeAppearance(cosmetics:good),v.decorative,v.timer==nil,v.petAppearance.fill=="#C75B79",!v.canAnimate else{return false}
        guard v.setDecorativeAppearance(cosmetics:good,animate:true),v.decorative,v.timer==nil,!v.canAnimate else{return false}
        guard !v.setDecorativeAppearance(cosmetics:["status":"working"]),v.decorative,v.timer==nil else{return false}
        let free=freeRecipe(color:Int.max,accessory:-1,animation:2)
        guard Appearance.parse(free) == Appearance.initial else{return false}
        guard v.setState("working",cosmetics:free,reducedMotion:false),!v.decorative,!v.canAnimate else{return false}
        v.clear();return !v.decorative && v.state == .disconnected && v.petAppearance == .initial && v.timer==nil
    }
}
