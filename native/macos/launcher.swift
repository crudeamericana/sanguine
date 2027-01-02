import AppKit
import Foundation
import Darwin
import CoreFoundation

private func canonicalPath(_ path:String)->String? {
    guard path.hasPrefix("/") else{return nil}
    return path.withCString { value in
        guard let resolved=realpath(value,nil) else{return nil}
        defer{free(resolved)}
        return String(cString:resolved)
    }
}

// Bounded handoff from FileHandle callback to main UI. At most one queued
// delivery per child generation; overflow closes the optical/route channel.
private final class RelayMailbox {
    private let lock=NSLock()
    private var pending=Data(),scheduled=false,eof=false,overflow=false
    func offer(_ data:Data)->Bool{
        lock.lock();defer{lock.unlock()}
        if data.isEmpty{eof=true}
        else if pending.count+data.count<=8192 && !overflow{pending.append(data)}
        else{overflow=true;pending.removeAll()}
        if scheduled{return false};scheduled=true;return true
    }
    func drain()->(Data,Bool,Bool){
        lock.lock();defer{lock.unlock()}
        let result=(pending,eof,overflow);pending.removeAll();scheduled=false;return result
    }
}
enum LauncherArea:Int {case workspace=0,agent=1,community=2}

// Presentation only. A card never reads or mutates workspace state, launches a
// child or adds authority. Draw semantic colors in the view's effective
// appearance rather than freezing a dark/light CGColor in a layer.
private final class ParadiseCard:NSStackView {
    private let emphasized:Bool
    init(_ views:[NSView],emphasized:Bool=false){
        self.emphasized=emphasized
        super.init(frame:.zero)
        orientation = .vertical;alignment = .leading;spacing=ParadiseTheme.spaceSM
        edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
        for view in views{addArrangedSubview(view)}
    }
    required init?(coder:NSCoder){fatalError("Paradise cards are constructed locally")}
    override func draw(_ dirtyRect:NSRect){
        let rect=bounds.insetBy(dx:0.5,dy:0.5)
        guard rect.width>0,rect.height>0 else{return}
        let path=NSBezierPath(roundedRect:rect,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
        ParadiseTheme.surface.setFill();path.fill()
        (emphasized ? ParadiseTheme.accent : ParadiseTheme.border.withAlphaComponent(NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 1:0.30)).setStroke()
        path.lineWidth=1;path.stroke()
        super.draw(dirtyRect)
    }
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
}
// Native source-list rows preserve NSButton accessibility and keyboard
// activation rather than inventing a second selection model.
private final class ParadiseSourceButton:NSButton {
    private var selectedSource=false
    func configure(symbol:String){
        isBordered=false;alignment = .left;focusRingType = .none
        image=NSImage(systemSymbolName:symbol,accessibilityDescription:nil)
        imagePosition = .imageLeading
        imageScaling = .scaleProportionallyDown
        imageHugsTitle=true
        font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium)
    }
    func updateSelection(_ active:Bool){
        selectedSource=active;state=active ? .on:.off
        let color=active ? ParadiseTheme.heading:ParadiseTheme.text
        contentTintColor=color
        let label=NSAttributedString(string:title,attributes:[.font:NSFont.systemFont(ofSize:ParadiseTheme.labelSize,weight:active ? .semibold:.medium),.foregroundColor:color])
        attributedTitle=label;attributedAlternateTitle=label;needsDisplay=true
    }
    override func draw(_ dirtyRect:NSRect){
        if selectedSource || isHighlighted{
            let rect=bounds.insetBy(dx:1,dy:4)
            let shape=NSBezierPath(roundedRect:rect,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
            let strong=NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            ParadiseTheme.accent.withAlphaComponent(strong ? 0.24:0.12).setFill();shape.fill()
            if selectedSource{
                ParadiseTheme.heading.setFill()
                NSBezierPath(roundedRect:NSRect(x:rect.maxX-4,y:rect.minY+5,width:3,height:max(0,rect.height-10)),xRadius:1.5,yRadius:1.5).fill()
            }
        }
        super.draw(dirtyRect)
        if window?.firstResponder===self{
            let focus=NSBezierPath(roundedRect:bounds.insetBy(dx:2,dy:3),xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
            NSColor.keyboardFocusIndicatorColor.setStroke();focus.lineWidth=2;focus.stroke()
        }
    }
    override func becomeFirstResponder()->Bool{let accepted=super.becomeFirstResponder();if accepted{needsDisplay=true};return accepted}
    override func resignFirstResponder()->Bool{let accepted=super.resignFirstResponder();if accepted{needsDisplay=true};return accepted}
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
}
private final class ParadiseSidebarSurface:NSView{
    override func draw(_ dirtyRect:NSRect){
        let rect=bounds.insetBy(dx:0.5,dy:0.5)
        let shape=NSBezierPath(roundedRect:rect,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
        ParadiseTheme.surface.setFill();shape.fill()
        ParadiseTheme.border.withAlphaComponent(NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 1:0.35).setStroke()
        shape.lineWidth=1;shape.stroke()
    }
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
}
// Glass belongs to a small navigation control, never the content board.
// On earlier macOS or reduced transparency/contrast use the opaque surface.
private final class ParadiseGlassControl:NSView{
    private let control:NSButton
    private var chrome:NSView?
    private var observer:NSObjectProtocol?
    private var usingGlass:Bool?
    init(_ control:NSButton){
        self.control=control
        super.init(frame:.zero)
        rebuild()
        observer=NSWorkspace.shared.notificationCenter.addObserver(forName:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,object:nil,queue:.main){[weak self] _ in self?.rebuild()}
    }
    required init?(coder:NSCoder){return nil}
    deinit{if let observer=observer{NSWorkspace.shared.notificationCenter.removeObserver(observer)}}
    private func rebuild(){
        let preferences=NSWorkspace.shared
        var shouldGlass=false
#if compiler(>=6.2)
        if #available(macOS 26.0, *){
            shouldGlass = !preferences.accessibilityDisplayShouldReduceTransparency && !preferences.accessibilityDisplayShouldIncreaseContrast && !preferences.accessibilityDisplayShouldReduceMotion
        }
#endif
        guard usingGlass != shouldGlass else{return}
        usingGlass=shouldGlass
        let restoreFocus=window?.firstResponder===control
        control.removeFromSuperview();chrome?.removeFromSuperview()
        control.frame=bounds.insetBy(dx:8,dy:3);control.autoresizingMask=[.width,.height]
        let surface:NSView
#if compiler(>=6.2)
        if #available(macOS 26.0,*),shouldGlass{
            let glass=NSGlassEffectView(frame:bounds);glass.cornerRadius=ParadiseTheme.radius;glass.style = .regular
            glass.contentView=control;surface=glass
        }else{
            let solid=ParadiseSidebarSurface(frame:bounds);solid.addSubview(control);surface=solid
        }
#else
        let solid=ParadiseSidebarSurface(frame:bounds);solid.addSubview(control);surface=solid
#endif
        surface.autoresizingMask=[.width,.height];addSubview(surface);chrome=surface
        if restoreFocus{_=window?.makeFirstResponder(control)}
    }
    override func layout(){
        super.layout()
        if let chrome=chrome{
            chrome.frame=bounds
            control.frame=chrome.bounds.insetBy(dx:8,dy:3)
        }
    }
}
private final class ParadiseScrollDocument:NSView {override var isFlipped:Bool{true}}
// AppKit changes the field editor on Tab but does not always reveal the
// focused child in a flipped hosted route document. Observe only the actual
// native Tab event after dispatch; do not intercept or remap the key.
private final class ParadiseLauncherWindow:NSWindow {
    var afterKeyboardTraversal:(()->Void)?
    override func sendEvent(_ event:NSEvent){
        super.sendEvent(event)
        if event.type == .keyDown,event.keyCode == 48{afterKeyboardTraversal?()}
    }
}

final class Launcher:NSObject,NSWindowDelegate,NSApplicationDelegate {
    fileprivate let window=ParadiseLauncherWindow(contentRect:NSRect(x:0,y:0,width:1040,height:720),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let wordmark=NSTextField(labelWithString:"PARADISE")
    let tagline=NSTextField(labelWithString:"written in blood.")
    let status=NSTextField(wrappingLabelWithString:"You're working locally. The network is off.")
    let startCanvas=NSButton(title:"Open Canvas",target:nil,action:nil)
    let startTemplate=NSButton(title:"Choose a template",target:nil,action:nil)
    let startAgent=NSButton(title:"Connect your AI",target:nil,action:nil)
    let workspace=NSButton(title:"Canvas",target:nil,action:nil)
    let sample=NSButton(title:"Approve and install sample widget",target:nil,action:nil)
    let manual=NSButton(title:"Blood guide",target:nil,action:nil)
    let companion=NSButton(title:"Companion preview",target:nil,action:nil)
    let localAgent=NSButton(title:"AI chat & connections",target:nil,action:nil)
    let phase3=NSButton(title:"Tools",target:nil,action:nil)
    let socialLocal=NSButton(title:"Feed & people",target:nil,action:nil)
    let repos=NSButton(title:"Repositories",target:nil,action:nil)
    let rooms=NSButton(title:"Rooms",target:nil,action:nil)
    let browser=NSButton(title:"Browser",target:nil,action:nil)
    let terminal=NSButton(title:"Sanguine Terminal",target:nil,action:nil)
    let media=NSButton(title:"Media",target:nil,action:nil)
    let appearance=NSButton(title:"Profile & appearance",target:nil,action:nil)
    let recall=NSButton(title:"Private recall",target:nil,action:nil)
    let companionHome=NSButton(title:"Companion",target:nil,action:nil)
    let node=NSButton(title:"Local node settings",target:nil,action:nil)
    let code=NSButton(title:"Coding preview",target:nil,action:nil)
    let cleanup=NSButton(title:"Cleanup preview",target:nil,action:nil)
    fileprivate let workspaceNav=ParadiseSourceButton(title:"Canvas",target:nil,action:nil)
    fileprivate let agentNav=ParadiseSourceButton(title:"Agent",target:nil,action:nil)
    fileprivate let communityNav=ParadiseSourceButton(title:"Community",target:nil,action:nil)
    fileprivate let settingsDisclosure=ParadiseSourceButton(title:"Settings & help",target:nil,action:nil)
    let developerDisclosure=NSButton(title:"Developer tools",target:nil,action:nil)
    let settingsBack=NSButton(title:"Back to workspace",target:nil,action:nil),developerBack=NSButton(title:"Back to Settings & help",target:nil,action:nil)
    let guideBack=NSButton(title:"Back to Settings & help",target:nil,action:nil)
    let guideTopic=NSPopUpButton(),guideText=NSTextView()
    let guideRaw=NSButton(checkboxWithTitle:"Show source text",target:nil,action:nil)
    private var guideScroll:NSScrollView?
    private var guideHeight:NSLayoutConstraint?
    private let guideTopics:[(String,String)] = [("Overview","docs/guide/README.md"),("Language","docs/guide/language.md"),("Ownership and memory","docs/guide/ownership.md"),("Effects and errors","docs/guide/effects.md"),("Bytes and text","docs/guide/bytes.md"),("Packages and libraries","docs/guide/packages.md"),("First-party library reference","pkg/README.md"),("Concurrency","docs/guide/concurrency.md"),("Testing","docs/guide/testing.md"),("Native and terminal UI","docs/guide/ui.md"),("Performance","docs/guide/perf.md"),("FFI and WebAssembly","docs/guide/ffi.md"),("Style","docs/guide/style.md"),("Naming","docs/guide/naming.md"),("Traps and gaps","docs/guide/traps.md"),("Examples (source)","docs/guide/examples.blood")]
    private weak var settingsReturnFocus:NSView?
    let pageHost=NSStackView()
    let routeScroll=NSScrollView()
    private var routeOffsets:[LauncherArea:CGFloat]=[:]
    private var routeGeneration:UInt64=0
    var pages:[LauncherArea:NSView]=[:]
#if PARADISE_INLINE_CANVAS
    // The shell owns presentation only. ToolBridge still supervises the same
    // separate, bounded, private workspace host (never an in-process authority).
    private var canvasHome:NSView?
    private var inlinePanel:ToolPanel?
    private var inlineSurface:NSView?
    fileprivate let canvasBack=NSButton(title:"Workspace library",target:nil,action:nil)
    private let bloodPreview=NSButton(title:"Blood view ↗",target:nil,action:nil)
    var hasInlineBoard:Bool{inlinePanel?.hasBoardSnapshot==true && inlinePanel?.busy==false && inlinePanel?.contentSurface.window===window}
    var inlineHostStopped:Bool{inlinePanel?.bridge.child.isRunning != true}
    // The explicit packaged diagnostic reports only the owned local host PID.
    var performanceHostPID:Int32?{
        guard hasInlineBoard,children.isEmpty,let panel=inlinePanel,panel.bridge.child.isRunning else{return nil}
        return panel.bridge.child.processIdentifier
    }
    func hostedOfflinePreviewSelfTest()->Bool{inlinePanel?.hostedOfflinePreviewSelfTest()==true}
#endif
#if PARADISE_HOSTED_COMMUNITY
    private var communityHome:NSView?,communitySurface:NSView?
    private var inlineCommunity:LocalSocialPanel?
    private var communityGeneration:UUID?
    fileprivate let communityBack=NSButton(title:"Community home",target:nil,action:nil)
    var hasInlineCommunity:Bool{inlineCommunity?.contentSurface.window===window && inlineCommunity?.hasHostedSurface==true}
    var communityHostStopped:Bool{inlineCommunity?.bridge.isRunning != true}
    var communityRouteReady:Bool{inlineCommunity?.hasHostedSurface==true && inlineCommunity?.canLeaveHostedRoute==true}
    func hostedCommunitySelfTest()->Bool{inlineCommunity?.hostedPresentationSelfTest()==true}
#endif
#if PARADISE_HOSTED_AGENT
    private var agentHome:NSView?,agentSurface:NSView?
    private var inlineAgent:LocalAgentPanel?
    fileprivate let agentBack=NSButton(title:"Agent home",target:nil,action:nil)
    private var inlineRecall:RecallPanel?,recallSurface:NSView?,recallReturnPage:NSView?
    private weak var recallReturnFocus:NSButton?
    private var recallReturnOffset:NSPoint?
    private var retiredRecallHost:Process?
    private let recallBack=NSButton(title:"Lock & return to Agent",target:nil,action:nil)
    var hasInlineRecall:Bool{inlineRecall?.contentSurface.window===window && inlineRecall?.bridge.child.isRunning==true}
    var recallHostStopped:Bool{inlineRecall==nil && retiredRecallHost?.isRunning != true}
    var hasInlineAgent:Bool{inlineAgent?.contentSurface.window===window && inlineAgent?.bridge.child.isRunning==true}
    var agentHostStopped:Bool{inlineAgent?.bridge.child.isRunning != true}
    var agentSessionIdle:Bool{inlineAgent?.connected==false && inlineAgent?.busy==false && inlineAgent?.last==nil}
    func hostedAgentSelfTest()->Bool{inlineAgent?.hostedPresentationSelfTest()==true}
#endif
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
    fileprivate let searchButton=ParadiseSourceButton(title:"Search Paradise",target:nil,action:nil)
    private var pendingSearchOpen:UUID?
#endif
    var settingsPage:NSView?,developerPage:NSView?,guidePage:NSView?
    var pageWidths:[ObjectIdentifier:NSLayoutConstraint]=[:]
    var area:LauncherArea = .workspace
    var settingsOpen=false,developerOpen=false,guideOpen=false
    let root:URL, resources:URL
    var children:[String:Process]=[:]
    var busy=false,lastOK=false
    private var shuttingDown=false
    private var operation:Process?
    // Anonymous UI-only pipes. No network, credentials, persistent appearance
    // cache or general command channel. The launcher owns both generations.
    private var socialOutput:Pipe?,agentAppearance:Pipe?,toolsRoute:Pipe?
    private var relayBuffer=Data(),sourceSequence=0,appearanceSequence=0
    private func prepareWriter(_ p:Pipe)->Bool{
        let fd=p.fileHandleForWriting.fileDescriptor
        return fcntl(fd,F_SETFL,O_NONBLOCK) != -1 && fcntl(fd,F_SETNOSIGPIPE,1) != -1
    }
    private func boundedWrite(_ data:Data,to p:Pipe)->Bool{
        guard data.count>0,data.count<=2048 else{return false}
        let fd=p.fileHandleForWriting.fileDescriptor
        return data.withUnsafeBytes{Darwin.write(fd,$0.baseAddress,data.count)}==data.count
    }
    private func emitAppearance(_ cosmetics:[String:Any]?){
        guard let pipe=agentAppearance,children["local agent"]?.isRunning==true,appearanceSequence<Int(Int32.max)-1 else{return}
        appearanceSequence+=1
        var value:[String:Any]=["version":1,"kind":cosmetics==nil ? "clear":"appearance","sequence":appearanceSequence]
        if let cosmetics=cosmetics{value["cosmetics"]=cosmetics}
        guard var line=try? JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]),line.count<2048 else{return}
        line.append(10)
        if !boundedWrite(line,to:pipe){try? pipe.fileHandleForWriting.close();agentAppearance=nil}
    }
    private func stopSocialRelay(){
        socialOutput?.fileHandleForReading.readabilityHandler=nil
        try? socialOutput?.fileHandleForReading.close();socialOutput=nil
        relayBuffer.removeAll();sourceSequence=0;emitAppearance(nil)
    }
    private func relay(_ data:Data,source:Process){
        guard !shuttingDown,children["local social workspace"]===source,socialOutput != nil else{return}
        if data.isEmpty{stopSocialRelay();return}
        relayBuffer.append(data)
        while let end=relayBuffer.firstIndex(of:10){
            let line=Data(relayBuffer[..<end]);relayBuffer.removeSubrange(...end)
            guard line.count>0,line.count<2048,let value=(try? JSONSerialization.jsonObject(with:line)) as? [String:Any],
                let version=value["version"] as? NSNumber,CFGetTypeID(version) != CFBooleanGetTypeID(),version.intValue==1,version.doubleValue==1,
                let seq=value["sequence"] as? NSNumber,CFGetTypeID(seq) != CFBooleanGetTypeID(),seq.doubleValue==Double(seq.intValue),seq.intValue==sourceSequence+1,seq.intValue<=Int(Int32.max),
                let kind=value["kind"] as? String else{stopSocialRelay();return}
            sourceSequence=seq.intValue
            if kind=="remix",Set(value.keys)==["version","kind","sequence"]{openApprovedRemix();continue}
            if kind=="clear",Set(value.keys)==["version","kind","sequence"]{emitAppearance(nil);continue}
            if kind=="appearance",Set(value.keys)==["version","kind","sequence","cosmetics"],let cosmetics=value["cosmetics"] as? [String:Any],
               Set(cosmetics.keys)==["petColor","accessory","animation"]{
                if children["local agent"]?.isRunning != true{openLocalAgent()}
                emitAppearance(cosmetics);continue
            }
            stopSocialRelay();return
        }
        if relayBuffer.count>=2048{stopSocialRelay()}
    }
    private func openApprovedRemix(){
        // Only reached on the supervised social child's pipe from a confirmed
        // local Remix action. Tools independently validates exact handoff bytes.
        guard children["local social workspace"]?.isRunning==true else{return}
        // A verified Remix handoff returns the primary shell to its Canvas
        // route. Opening the isolated editor below remains the same trusted
        // handoff and independently reviewed draft; it is not publication.
        guard showArea(.workspace) else{return}
#if PARADISE_INLINE_CANVAS
        openTools("remix")
        return
#else
        if let existing=children["workspace tools"],existing.isRunning{
            _=NSRunningApplication(processIdentifier:existing.processIdentifier)?.activate(options:[.activateIgnoringOtherApps])
            if let pipe=toolsRoute,!boundedWrite(Data("remix\n".utf8),to:pipe){try? pipe.fileHandleForWriting.close();toolsRoute=nil}
            status.stringValue="Canvas editor open. Review your private draft.";return
        }
        openTools("remix")
#endif
    }
    init(root:URL,resources:URL)throws{
        // Bundle.main may expose the /var system alias after relocation.
        // Node resolves module identity to its real path but keeps argv as
        // supplied; trusted CLI entry guards require those identities match.
        // Canonicalize the installed Resources directory once, not user paths.
        var info=stat()
        guard let exactResources=canonicalPath(resources.path),lstat(exactResources,&info)==0,
              (info.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR) else{throw NSError(domain:"Paradise",code:1)}
        self.root=root;self.resources=URL(fileURLWithPath:exactResources,isDirectory:true)
        super.init()
        try privateDir(root)
        try privateDir(root.appendingPathComponent("workspace"))
        window.title="Paradise";window.isReleasedWhenClosed=false;window.delegate=self
        window.backgroundColor=ParadiseTheme.background
        wordmark.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);wordmark.textColor=ParadiseTheme.accentText
        tagline.font = .systemFont(ofSize:ParadiseTheme.metadataSize);tagline.textColor=ParadiseTheme.secondary
        let brand=NSStackView(views:[wordmark,tagline]);brand.orientation = .vertical;brand.alignment = .leading;brand.spacing=ParadiseTheme.spaceXS
        brand.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceSM,left:ParadiseTheme.spaceSM,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceSM)
        for (b,a) in [(workspace,#selector(openWorkspace)),(sample,#selector(installSample)),(manual,#selector(openManual)),(companion,#selector(openCompanion)),(localAgent,#selector(openLocalAgent)),(phase3,#selector(openPhase3)),(socialLocal,#selector(openSocialLocal)),(recall,#selector(openRecall)),(companionHome,#selector(openAgentCompanion)),(node,#selector(openNode)),(code,#selector(openCode)),(cleanup,#selector(openCleanup)),(repos,#selector(openRepos)),(rooms,#selector(openRooms)),(browser,#selector(openBrowser)),(terminal,#selector(openTerminal)),(media,#selector(openMedia)),(appearance,#selector(openAppearance)),(startCanvas,#selector(openWorkspace)),(startTemplate,#selector(openTemplates)),(startAgent,#selector(openLocalAgent))] {b.target=self;b.action=a}
        // Three fixed primary routes. Switching route changes presentation
        // only; the supervised renderer/host starts on its explicit action.
        // No cross-process view embedding or new mutation/permission pathway.
        let primaryNavigation:[(ParadiseSourceButton,LauncherArea,String)]=[(workspaceNav,.workspace,"1"),(communityNav,.community,"2"),(agentNav,.agent,"3")]
        for (button,route,key) in primaryNavigation{
            button.tag=route.rawValue;button.setButtonType(.toggle)
            button.configure(symbol:route == .workspace ? "square.grid.2x2":route == .community ? "person.2":"sparkles")
            button.target=self;button.action=#selector(selectArea(_:));button.setAccessibilityLabel(button.title)
            button.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium)
            button.keyEquivalent=key;button.keyEquivalentModifierMask = .command
            button.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true
        }
        for (button,action) in [(settingsDisclosure,#selector(toggleSettings)),(developerDisclosure,#selector(toggleDeveloper))]{
            button.setButtonType(.toggle);button.bezelStyle = .rounded;button.target=self;button.action=action
            button.setAccessibilityLabel(button.title)
            if button===settingsDisclosure{button.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true}
        }
        settingsDisclosure.configure(symbol:"gearshape");settingsDisclosure.updateSelection(false)
        terminal.toolTip="Open Terminal. No shell starts until you choose Start Shell."
        func description(_ text:String)->NSTextField{
            let field=NSTextField(wrappingLabelWithString:text)
            field.font = .systemFont(ofSize:ParadiseTheme.bodySize);field.textColor=ParadiseTheme.secondary
            field.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
            return field
        }
        func tile(_ button:NSButton,_ detail:String,primary:Bool)->ParadiseCard{
            button.bezelStyle = .rounded;button.setAccessibilityLabel(button.title)
            button.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:primary ? .semibold : .medium)
            ParadiseTheme.styleButton(button,emphasized:primary)
            let caption=description(detail)
            let card=ParadiseCard([button,caption],emphasized:primary)
            let inset=ParadiseTheme.spaceLG*2
            caption.widthAnchor.constraint(equalTo:card.widthAnchor,constant:-inset).isActive=true
            button.widthAnchor.constraint(lessThanOrEqualTo:card.widthAnchor,constant:-inset).isActive=true
            button.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true
            return card
        }
        func page(_ title:String,_ hint:String,primary:(NSButton,String)?=nil,secondary:[(NSButton,String)],contextual:Bool=false,contextLabel:String="More in this workspace",back:NSButton?=nil)->NSStackView{
            let heading=NSTextField(labelWithString:title)
            heading.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);heading.textColor=ParadiseTheme.heading
            let explanation=description(hint)
            let v=NSStackView(views:(back.map{[$0 as NSView]} ?? [])+[heading,explanation]);v.orientation = .vertical;v.alignment = .leading;v.spacing=ParadiseTheme.spaceLG
            explanation.widthAnchor.constraint(equalTo:v.widthAnchor).isActive=true
            if let (button,detail)=primary{
                let primaryCard=tile(button,detail,primary:true)
                v.addArrangedSubview(primaryCard)
                primaryCard.widthAnchor.constraint(equalTo:v.widthAnchor).isActive=true
            }
            if contextual{
                let label=NSTextField(labelWithString:contextLabel)
                label.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium);label.textColor=ParadiseTheme.secondary
                v.addArrangedSubview(label)
                let column=max(156,secondary.map{ceil($0.0.intrinsicContentSize.width)}.max() ?? 0)
                for (button,detail) in secondary{
                    button.bezelStyle = .rounded;button.setAccessibilityLabel(button.title)
                    ParadiseTheme.styleButton(button,emphasized:false)
                    button.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true
                    let caption=description(detail)
                    let row=NSStackView(views:[button,caption]);row.orientation = .horizontal;row.alignment = .centerY;row.spacing=ParadiseTheme.spaceMD
                    button.widthAnchor.constraint(equalToConstant:column).isActive=true
                    button.setContentCompressionResistancePriority(.required,for:.horizontal)
                    v.addArrangedSubview(row);row.widthAnchor.constraint(equalTo:v.widthAnchor).isActive=true
                    v.setCustomSpacing(ParadiseTheme.spaceXS,after:row)
                }
                return v
            }
            // Secondary actions use a quiet two-column bento arrangement. At
            // the minimum supported shell width captions wrap, not truncate.
            for offset in stride(from:0,to:secondary.count,by:2){
                let group=secondary[offset..<min(offset+2,secondary.count)]
                let cards:[NSView]=group.map{tile($0.0,$0.1,primary:false)}
                let row=NSStackView(views:cards);row.orientation = .horizontal
                row.alignment = .top;row.distribution = .fillEqually;row.spacing=ParadiseTheme.spaceMD
                v.addArrangedSubview(row);row.widthAnchor.constraint(equalTo:v.widthAnchor).isActive=true
            }
            return v
        }
#if PARADISE_INLINE_CANVAS
        let canvasDetail="Create, arrange and review your tools right here. Separate Blood view is optional."
#else
        let canvasDetail="Pick up where you left off. Your Canvas opens in its own window."
#endif
        pages[.workspace]=page("Canvas","Make this space your own. Your work stays private until you share it.",
            primary:(startCanvas,canvasDetail),
            secondary:[(startTemplate,"Start with an editable layout."),(phase3,"Make, arrange and manage your tools."),(browser,"Open the browser tools."),(media,"Work with your local media."),(terminal,"Open Terminal when you need it.")])
        pages[.community]=page("Community","See what people are making. Join in whenever you're ready.",
            primary:(socialLocal,"Open your own vault to explore your local feed, people and shared creations."),
            secondary:[(repos,"See creations and their history."),(rooms,"Open your private rooms."),(appearance,"Make your profile your own.")],contextual:true)
        pages[.agent]=page("Agent","Use AI you already have, or get started without it. Connecting is optional.",
            primary:(startAgent,"Choose a connection, then chat when you are ready."),
            secondary:[(recall,"Save and search your own encrypted references. Nothing is automatically sent to AI."),(companionHome,"Customize your local companion. Connecting an AI is optional.")],contextual:true)
        settingsBack.target=self;settingsBack.action=#selector(toggleSettings);settingsBack.setAccessibilityLabel(settingsBack.title)
        developerBack.target=self;developerBack.action=#selector(toggleDeveloper);developerBack.setAccessibilityLabel(developerBack.title)
        settingsPage=page("Settings & help","Local controls and help. Return to your workspace anytime. Private Recall locks when you leave it.",
            secondary:[(node,"Open the separate local node controls. Starting the node is a separate explicit action."),(manual,"Read the bundled offline Blood guide."),(developerDisclosure,"Explore optional local development tools.")],contextual:true,contextLabel:"Local controls",back:settingsBack)
        developerPage=page("Developer tools","Optional tools, not part of your everyday workspace. Opening this page runs nothing.",
            secondary:[(sample,"Approve the bundled sample before installing it in your local workspace."),(code,"Open a separate, isolated coding preview. Checks and changes require explicit actions."),(cleanup,"Open a separate cleanup review. Inspect exact changes before applying them."),(companion,"Open the optional companion demo in its own window.")],contextual:true,contextLabel:"Local development",back:developerBack)
        let sectionLabel=NSTextField(labelWithString:"WORKSPACE")
        sectionLabel.font = .systemFont(ofSize:ParadiseTheme.metadataSize,weight:.semibold);sectionLabel.textColor=ParadiseTheme.secondary
        let rail=NSStackView(views:[brand,sectionLabel,workspaceNav,communityNav,agentNav,NSBox(),settingsDisclosure])
        rail.orientation = .vertical;rail.alignment = .leading;rail.spacing=ParadiseTheme.spaceXS
        rail.widthAnchor.constraint(equalToConstant:180).isActive=true
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        searchButton.target=self;searchButton.action=#selector(openSearch)
        searchButton.keyEquivalent="k";searchButton.keyEquivalentModifierMask = .command
        searchButton.setAccessibilityLabel("Search Paradise");searchButton.toolTip="Find visible local items and actions (Command-K)"
        searchButton.configure(symbol:"magnifyingglass");searchButton.updateSelection(false)
        let searchChrome=ParadiseGlassControl(searchButton)
        searchChrome.heightAnchor.constraint(equalToConstant:ParadiseTheme.minControl).isActive=true
        rail.insertArrangedSubview(searchChrome,at:1)
        rail.setCustomSpacing(ParadiseTheme.spaceLG,after:searchChrome)
#endif
        for view in rail.arrangedSubviews{view.widthAnchor.constraint(equalTo:rail.widthAnchor).isActive=true}
        if let separator=rail.arrangedSubviews.first(where:{$0 is NSBox}) as? NSBox{separator.boxType = .separator}
        pageHost.orientation = .vertical;pageHost.alignment = .leading;pageHost.spacing=ParadiseTheme.spaceXXL
        let scroll=routeScroll;scroll.hasVerticalScroller=true;scroll.autohidesScrollers=true;scroll.drawsBackground=false
        let content=ParadiseScrollDocument();content.addSubview(pageHost);pageHost.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([pageHost.leadingAnchor.constraint(equalTo:content.leadingAnchor,constant:ParadiseTheme.spaceXS),pageHost.trailingAnchor.constraint(equalTo:content.trailingAnchor,constant:-ParadiseTheme.spaceSM),pageHost.topAnchor.constraint(equalTo:content.topAnchor,constant:ParadiseTheme.spaceXS),pageHost.bottomAnchor.constraint(equalTo:content.bottomAnchor,constant:-ParadiseTheme.spaceSM)])
        scroll.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;content.widthAnchor.constraint(equalTo:scroll.contentView.widthAnchor).isActive=true
        // The primary rail and truthful status footer stay visible while only
        // the current route scrolls. No second launcher or modal setup maze.
        let shell=NSView()
        let footer=NSBox();footer.boxType = .separator
        let sidebarSurface=ParadiseSidebarSurface()
        for view in [sidebarSurface,rail,scroll,footer,status] as [NSView]{shell.addSubview(view);view.translatesAutoresizingMaskIntoConstraints=false}
        let margin=ParadiseTheme.spaceXL
        status.font = .systemFont(ofSize:ParadiseTheme.metadataSize);status.textColor=ParadiseTheme.secondary
        NSLayoutConstraint.activate([
            rail.leadingAnchor.constraint(equalTo:shell.leadingAnchor,constant:margin),rail.topAnchor.constraint(equalTo:shell.topAnchor,constant:margin),
            sidebarSurface.leadingAnchor.constraint(equalTo:rail.leadingAnchor,constant:-12),sidebarSurface.trailingAnchor.constraint(equalTo:rail.trailingAnchor,constant:12),
            sidebarSurface.topAnchor.constraint(equalTo:rail.topAnchor,constant:-12),sidebarSurface.bottomAnchor.constraint(equalTo:footer.topAnchor,constant:-12),
            scroll.leadingAnchor.constraint(equalTo:rail.trailingAnchor,constant:margin),scroll.trailingAnchor.constraint(equalTo:shell.trailingAnchor,constant:-margin),
            scroll.topAnchor.constraint(equalTo:shell.topAnchor,constant:margin),scroll.bottomAnchor.constraint(equalTo:footer.topAnchor,constant:-ParadiseTheme.spaceMD),
            footer.leadingAnchor.constraint(equalTo:shell.leadingAnchor,constant:margin),footer.trailingAnchor.constraint(equalTo:shell.trailingAnchor,constant:-margin),footer.heightAnchor.constraint(equalToConstant:1),
            status.topAnchor.constraint(equalTo:footer.bottomAnchor,constant:ParadiseTheme.spaceSM),status.leadingAnchor.constraint(equalTo:shell.leadingAnchor,constant:margin),
            status.trailingAnchor.constraint(equalTo:shell.trailingAnchor,constant:-margin),status.bottomAnchor.constraint(equalTo:shell.bottomAnchor,constant:-ParadiseTheme.spaceSM),
            rail.bottomAnchor.constraint(lessThanOrEqualTo:footer.topAnchor,constant:-ParadiseTheme.spaceSM)
        ])
        window.contentView=shell
        window.afterKeyboardTraversal={[weak self] in self?.revealFocusedRouteControl()}
#if PARADISE_INLINE_CANVAS
        canvasHome=pages[.workspace]
        canvasBack.target=self;canvasBack.action=#selector(showCanvasHome)
        bloodPreview.target=self;bloodPreview.action=#selector(openBloodWorkspace);bloodPreview.toolTip="Optional separate native Blood window"
        window.minSize=NSSize(width:1000,height:640)
#else
        window.minSize=NSSize(width:760,height:520)
#endif
#if PARADISE_HOSTED_COMMUNITY
        communityHome=pages[.community];communityBack.target=self;communityBack.action=#selector(showCommunityHome)
#endif
#if PARADISE_HOSTED_AGENT
        agentHome=pages[.agent];agentBack.target=self;agentBack.action=#selector(showAgentHome)
#endif
        window.center()
        renderNavigation()
        window.initialFirstResponder=workspaceNav
        window.recalculateKeyViewLoop()
        sample.isEnabled = !FileManager.default.fileExists(atPath:root.appendingPathComponent("workspace/approved-widget.txt").path)
    }
    // A route switch cannot move a review/approval to a different screen.
    // Navigation remains presentation-only; local hosts start on explicit actions.
    private func canLeaveCurrentArea(for next:LauncherArea)->Bool{
        guard !shuttingDown else{return false}
        guard area != next else{return true}
        return canSuspendCurrentArea()
    }
    private func canSuspendCurrentArea()->Bool{
        guard !shuttingDown else{return false}
#if PARADISE_INLINE_CANVAS
        if area == .workspace && inlinePanel?.canLeaveHostedRoute==false{return false}
#endif
#if PARADISE_HOSTED_COMMUNITY
        if area == .community && inlineCommunity?.canLeaveHostedRoute==false{return false}
#endif
#if PARADISE_HOSTED_AGENT
        if area == .agent{
            if inlineRecall != nil && inlineRecall?.canLeaveHostedRoute==false{return false}
            if inlineRecall==nil && inlineAgent?.busy==true{return false}
        }
#endif
        return true
    }
    private func synchronizeHostedVisibility(){
#if PARADISE_INLINE_CANVAS && PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        inlinePanel?.setHostedSearchVisible(!settingsOpen && area == .workspace && inlineSurface != nil && pages[.workspace] === inlineSurface)
#endif
#if PARADISE_HOSTED_COMMUNITY
        inlineCommunity?.setHostedVisible(!settingsOpen && area == .community && communitySurface != nil && pages[.community] === communitySurface)
#endif
#if PARADISE_HOSTED_AGENT
        inlineAgent?.setHostedVisible(!settingsOpen && area == .agent && agentSurface != nil && pages[.agent] === agentSurface)
#endif
    }
    private func hideCurrentHostedRoute(){
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        pendingSearchOpen=nil
#if PARADISE_INLINE_CANVAS
        if area == .workspace{inlinePanel?.setHostedSearchVisible(false)}
#endif
        ParadiseSearchPanel.invalidate(in:window)
#endif
#if PARADISE_HOSTED_COMMUNITY
        if area == .community{inlineCommunity?.setHostedVisible(false)}
#endif
#if PARADISE_HOSTED_AGENT
        if area == .agent{inlineAgent?.setHostedVisible(false);if inlineRecall != nil{closeRecall(restore:false)}}
#endif
    }
    @discardableResult private func showArea(_ next:LauncherArea)->Bool{
        guard canLeaveCurrentArea(for:next) else{renderNavigation();status.stringValue="Finish the current local action first.";return false}
        let changed=area != next
        let leavingSettings=settingsOpen
        if changed && !leavingSettings{
            let offset=routeScroll.contentView.bounds.minY
#if PARADISE_HOSTED_AGENT
            let previousOffset:CGFloat=area == .agent && inlineRecall != nil ? (recallReturnOffset?.y ?? offset):offset
#else
            let previousOffset=offset
#endif
            hideCurrentHostedRoute()
            routeOffsets[area]=previousOffset
        }
        if changed || leavingSettings{
            area=next;routeGeneration &+= 1;settingsOpen=false;developerOpen=false;guideOpen=false
            settingsReturnFocus=nil
            status.stringValue=routeStatus(next)
        }
        renderNavigation()
        synchronizeHostedVisibility()
        refreshCanvasViewport()
        if changed || leavingSettings{
            routeScroll.layoutSubtreeIfNeeded()
            let clip=routeScroll.contentView
            let limit=max(0,(routeScroll.documentView?.bounds.height ?? 0)-clip.bounds.height)
            clip.scroll(to:NSPoint(x:0,y:min(max(0,routeOffsets[next] ?? 0),limit)))
            routeScroll.reflectScrolledClipView(clip)
            focusCurrentRoute()
        }
        return true
    }
    private func routeStatus(_ route:LauncherArea)->String{
        switch route{case .workspace:return "Canvas · local workspace";case .community:return "Community · local workspace";case .agent:return "Agent · optional local connection"}
    }
    private func focusCurrentRoute(){
        let control=area == .workspace ? workspaceNav:area == .community ? communityNav:agentNav
        if control.window===window{_=window.makeFirstResponder(control)}
    }
    @objc func selectArea(_ sender:NSButton){
        guard [workspaceNav,communityNav,agentNav].contains(where:{$0===sender}),let next=LauncherArea(rawValue:sender.tag) else{return}
#if PARADISE_INLINE_CANVAS
        if area == .workspace && next != .workspace && inlinePanel?.busy==true {
            renderNavigation();status.stringValue="Finish the current Canvas action first.";return
        }
#endif
        guard showArea(next) else{return}
        // If full keyboard access permits this button to take focus, restore
        // it to the still-mounted navigation rather than a detached page.
        focusCurrentRoute()
    }
    @objc func toggleSettings(){
        guard !shuttingDown,window.attachedSheet==nil,NSApp.modalWindow==nil else{renderNavigation();return}
        if settingsOpen{
            let focus=settingsReturnFocus
            guard showArea(area) else{return}
            if let focus=focus,focus.window===window,!focus.isHiddenOrHasHiddenAncestor{_=window.makeFirstResponder(focus)}
            return
        }
        guard canSuspendCurrentArea() else{renderNavigation();status.stringValue="Finish the current local action first.";return}
        let offset=routeScroll.contentView.bounds.minY
#if PARADISE_HOSTED_AGENT
        routeOffsets[area]=area == .agent && inlineRecall != nil ? (recallReturnOffset?.y ?? offset):offset
        if inlineRecall != nil{settingsReturnFocus=recallReturnFocus}
        else if let focus=window.firstResponder as? NSView,focus.isDescendant(of:pageHost){settingsReturnFocus=focus}
#else
        routeOffsets[area]=offset
        if let focus=window.firstResponder as? NSView,focus.isDescendant(of:pageHost){settingsReturnFocus=focus}
#endif
        hideCurrentHostedRoute()
        settingsOpen=true;developerOpen=false;guideOpen=false;routeGeneration &+= 1
        let label=area == .workspace ? "Canvas":area == .community ? "Community":"Agent"
        settingsBack.title="Back to "+label;settingsBack.setAccessibilityLabel(settingsBack.title)
        status.stringValue="Settings & help · local controls"
        renderNavigation();synchronizeHostedVisibility();scrollRouteToTop()
        _=window.makeFirstResponder(settingsBack)
    }
    @objc func toggleDeveloper(){
        guard settingsOpen,!shuttingDown,window.attachedSheet==nil,NSApp.modalWindow==nil,!guideOpen else{renderNavigation();return}
        developerOpen.toggle();routeGeneration &+= 1
        status.stringValue=developerOpen ? "Developer tools · optional local controls":"Settings & help · local controls"
        renderNavigation();scrollRouteToTop()
        _=window.makeFirstResponder(developerOpen ? developerBack:developerDisclosure)
    }
    func renderNavigation(){
        // Keep the selected page mounted when only a disclosure changes.
        // Detach absent views and their exact constraints, never duplicate a
        // route or create child processes from navigation.
        var visible:[NSView]=[]
        if settingsOpen,guideOpen,let guide=guidePage{visible.append(guide)}
        else if settingsOpen,developerOpen,let developer=developerPage{visible.append(developer)}
        else if settingsOpen,let settings=settingsPage{visible.append(settings)}
        else if let selected=pages[area]{visible.append(selected)}
        for view in pageHost.arrangedSubviews where !visible.contains(where:{$0===view}){
            let key=ObjectIdentifier(view)
            pageWidths.removeValue(forKey:key)?.isActive=false
            pageHost.removeArrangedSubview(view);view.removeFromSuperview()
        }
        for view in visible{
            let key=ObjectIdentifier(view)
            if pageWidths[key] != nil{continue}
            pageHost.addArrangedSubview(view)
            let width=view.widthAnchor.constraint(equalTo:pageHost.widthAnchor);width.isActive=true;pageWidths[key]=width
        }
        for button in [workspaceNav,agentNav,communityNav]{
            let active = !settingsOpen && button.tag==area.rawValue
            button.updateSelection(active)
        }
        settingsDisclosure.updateSelection(settingsOpen);developerDisclosure.state=developerOpen ? .on:.off
        window.recalculateKeyViewLoop()
    }
    func privateDir(_ url:URL)throws{
        let fm=FileManager.default
        let path=url.path
        // Resolve system aliases in the parent, but refuse an app-owned leaf
        // symlink before touching its target. All callers use root or direct
        // children of the private root.
        let parent=(path as NSString).deletingLastPathComponent
        guard let canonicalParent=canonicalPath(parent) else{throw NSError(domain:"Sanguine",code:1)}
        let exact=canonicalParent+"/"+(path as NSString).lastPathComponent
        if path != root.path{
            guard canonicalPath(root.path)==canonicalParent else{throw NSError(domain:"Sanguine",code:1)}
        }
        var st=stat()
        if lstat(exact,&st) != 0{
            guard errno==ENOENT else{throw NSError(domain:"Sanguine",code:1)}
            try fm.createDirectory(at:URL(fileURLWithPath:exact,isDirectory:true),withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        }
        guard lstat(exact,&st)==0,(st.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR),
              st.st_uid==getuid(),(st.st_mode & 0o777)==0o700,
              canonicalPath(path)==exact else{throw NSError(domain:"Sanguine",code:1)}
    }
    func bin(_ n:String)->URL{resources.appendingPathComponent("bin/"+n)}
    func resource(_ n:String)->String{resources.appendingPathComponent(n).path}
    func process(_ executable:URL,_ args:[String],cwd:URL)->Process{
        let p=Process();p.executableURL=executable;p.arguments=args;p.currentDirectoryURL=cwd
        p.environment=["PATH":"/usr/bin:/bin","HOME":root.path,"BLOOD_OFFLINE":"1","BLOOD_TOOLCHAIN_AUTO":"0","PYTHONNOUSERSITE":"1"]
        p.standardInput=FileHandle.nullDevice;p.standardOutput=FileHandle.nullDevice;p.standardError=FileHandle.nullDevice
        return p
    }
    func child(_ id:String,_ executable:URL,_ args:[String],cwd:URL,terminalRoot:URL?=nil){
        guard !shuttingDown else{return}
        let label = ["workspace":"Canvas","workspace tools":"Tools","local social workspace":"Community","local agent":"Agent","private recall":"Private recall","local node settings":"Node settings","companion":"Companion","coding demo":"Coding preview","Cleanup demo":"Cleanup preview"][id] ?? id
        if let running=children[id],running.isRunning{
            _=NSRunningApplication(processIdentifier:running.processIdentifier)?.activate(options:[.activateIgnoringOtherApps])
            status.stringValue=label+" is open."+((id=="workspace tools" || id=="local social workspace") ? " Choose a section in that window.":"");return
        }
        do{
            let p=process(executable,args,cwd:cwd)
            var socialPipe:Pipe?,agentPipe:Pipe?,routePipe:Pipe?
            if id=="local social workspace"{
                stopSocialRelay();let pipe=Pipe();p.standardOutput=pipe;socialPipe=pipe
                p.arguments=args+["--appearance-pipe"]
            }else if id=="local agent"{
                let pipe=Pipe();guard prepareWriter(pipe) else{throw NSError(domain:"Paradise",code:1)}
                p.standardInput=pipe;agentPipe=pipe;p.arguments=args+["--appearance-pipe"]
            }else if id=="workspace tools"{
                let pipe=Pipe();guard prepareWriter(pipe) else{throw NSError(domain:"Paradise",code:1)}
                p.standardInput=pipe;routePipe=pipe;p.arguments=args+["--route-pipe"]
            }
            if let terminalRoot=terminalRoot{
                var env=p.environment ?? [:]
                guard let terminalPath=canonicalPath(terminalRoot.path) else{throw NSError(domain:"Sanguine",code:1)}
                env["HOME"]=terminalPath
                env["PARADISE_HOME"]=(terminalPath as NSString).deletingLastPathComponent
                p.environment=env
            }
            // A child that exits during preflight was not successfully opened.
            p.terminationHandler = { [weak self] finished in
                DispatchQueue.main.async {
                    guard let self=self,!self.shuttingDown,self.children[id] === finished else{return}
                    if finished.terminationStatus != 0,self.status.stringValue=="Opened "+label{
                        self.status.stringValue="Couldn't open "+label+". Try opening it again."
                    }
                    if id=="local social workspace"{self.stopSocialRelay()}
                    if id=="local agent"{try? self.agentAppearance?.fileHandleForWriting.close();self.agentAppearance=nil}
                    if id=="workspace tools"{try? self.toolsRoute?.fileHandleForWriting.close();self.toolsRoute=nil}
                    self.children.removeValue(forKey:id)
                }
            }
            try p.run();children[id]=p
            if let pipe=socialPipe{
                socialOutput=pipe;sourceSequence=0;relayBuffer.removeAll()
                let mailbox=RelayMailbox()
                pipe.fileHandleForReading.readabilityHandler={[weak self,weak p] handle in
                    let data=handle.readData(ofLength:4096)
                    if data.isEmpty{handle.readabilityHandler=nil}
                    if mailbox.offer(data){DispatchQueue.main.async{
                        guard let self=self,let source=p,self.children["local social workspace"]===source else{return}
                        let (bytes,eof,overflow)=mailbox.drain()
                        if overflow{self.stopSocialRelay();return}
                        if !bytes.isEmpty{self.relay(bytes,source:source)}
                        if eof{self.stopSocialRelay()}
                    }}
                }
            }
            if let pipe=agentPipe{agentAppearance=pipe;appearanceSequence=0}
            if let pipe=routePipe{toolsRoute=pipe}
            status.stringValue="Opened "+label
        }
        catch{status.stringValue="Couldn't open "+label+". Try opening it again."}
    }
#if PARADISE_INLINE_CANVAS
    @objc func openWorkspace(){openTools("canvas")}
    @objc func openBloodWorkspace(){child("workspace",bin("blood-canvas"),[],cwd:root.appendingPathComponent("workspace"))}
    private func scrollCanvasToTop(){scrollRouteToTop()}
    @objc func showCanvasHome(){
        guard !shuttingDown,let home=canvasHome,inlinePanel?.busy != true else{return}
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        pendingSearchOpen=nil;inlinePanel?.setHostedSearchVisible(false);ParadiseSearchPanel.invalidate(in:window)
#endif
        pages[.workspace]=home;showArea(.workspace);scrollCanvasToTop();_=window.makeFirstResponder(startCanvas)
    }
#else
    @objc func openWorkspace(){child("workspace",bin("blood-canvas"),[],cwd:root.appendingPathComponent("workspace"))}
#endif
    private func revealFocusedRouteControl(){
        guard window.attachedSheet==nil,let document=routeScroll.documentView else{return}
        let target:NSView?
        if let editor=window.firstResponder as? NSTextView,editor.isFieldEditor{
            target=editor.delegate as? NSView
        }else{target=window.firstResponder as? NSView}
        guard let view=target,view.window===window,view.isDescendant(of:document),
              !view.isHiddenOrHasHiddenAncestor else{return}
        routeScroll.layoutSubtreeIfNeeded()
        // For a deliberately bounded inner detail/tab scroll, reveal its
        // focused child first and then its outer viewport, not hidden content.
        _=view.scrollToVisible(view.bounds)
        let outer=(view.enclosingScrollView.flatMap{$0===routeScroll ? nil:$0}) ?? view
        let rect=document.convert(outer.bounds,from:outer).insetBy(dx:0,dy:-8)
        if !routeScroll.contentView.bounds.contains(rect){
            _=document.scrollToVisible(rect)
            routeScroll.reflectScrolledClipView(routeScroll.contentView)
        }
    }
    private func refreshCanvasViewport(){
#if PARADISE_INLINE_CANVAS
        guard !settingsOpen,area == .workspace,let panel=inlinePanel,let surface=inlineSurface,pages[.workspace]===surface else{return}
        routeScroll.layoutSubtreeIfNeeded()
        panel.updateHostedViewport(height:routeScroll.contentView.bounds.height)
#endif
    }
    func windowDidResize(_ notification:Notification){refreshCanvasViewport();refreshGuideViewport()}
    private func refreshGuideViewport(){
        guard guideOpen,let height=guideHeight else{return}
        let next=max(220,min(780,routeScroll.contentView.bounds.height-180))
        if abs(height.constant-next)>0.5{height.constant=next}
    }
    private func scrollRouteToTop(){
        routeScroll.layoutSubtreeIfNeeded()
        routeScroll.contentView.scroll(to:.zero)
        routeScroll.reflectScrolledClipView(routeScroll.contentView)
    }
    @objc func openTerminal(){
        // Only the human-operated local terminal, fixed packaged executable.
        let fm=FileManager.default
        guard let ownerPath=canonicalPath(root.path),let resourcePath=canonicalPath(resources.path) else{status.stringValue="Sanguine Terminal unavailable";return}
        let terminalPath=ownerPath+"/terminal", executablePath=resourcePath+"/bin/sanguine-terminal", cliPath=resourcePath+"/bin/paradise"
        let d=URL(fileURLWithPath:terminalPath,isDirectory:true)
        let executable=URL(fileURLWithPath:executablePath)
        do{
            // Reject an existing symlink before calling privateDir (which sets
            // owner-only mode). A missing directory may be created normally.
            var st=stat()
            if lstat(terminalPath,&st)==0 {
                guard (st.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR),canonicalPath(terminalPath)==terminalPath else{throw NSError(domain:"Sanguine",code:1)}
            }else if errno != ENOENT {throw NSError(domain:"Sanguine",code:1)}
            guard [executablePath,cliPath].allSatisfy({path in
                guard canonicalPath(path)==path,
                      let attrs=try? fm.attributesOfItem(atPath:path) else{return false}
                return attrs[.type] as? FileAttributeType == .typeRegular && fm.isExecutableFile(atPath:path)
            }) else{throw NSError(domain:"Sanguine",code:1)}
            try privateDir(d)
            guard canonicalPath(d.path)==terminalPath else{throw NSError(domain:"Sanguine",code:1)}
            child("Sanguine Terminal",executable,[terminalPath,cliPath],cwd:d,terminalRoot:d)
        }catch{status.stringValue="Sanguine Terminal unavailable"}
    }
    @objc func installSample(){
        guard !shuttingDown,!busy,sample.isEnabled else{return};busy=true;lastOK=false;sample.isEnabled=false
        let generation=routeGeneration
        let p=process(bin("node"),[resource("native/macos/prepare-projection.mjs"),root.appendingPathComponent("app-store").path,resource("sample-package"),root.appendingPathComponent("workspace").path],cwd:root)
        do{try p.run();operation=p;DispatchQueue.global().async{p.waitUntilExit();DispatchQueue.main.async{self.operation=nil;self.busy=false;guard !self.shuttingDown else{return};self.lastOK=p.terminationStatus==0;if self.routeGeneration==generation{self.status.stringValue=self.lastOK ? "Sample approved and installed" : "Sample installation refused"};self.sample.isEnabled = !self.lastOK}}}
        catch{busy=false;sample.isEnabled=true;status.stringValue="Sample installation refused"}
    }
    // The guide reader only reads fixed signed bundle documents. Markdown,
    // include markers, links and examples are inert selectable text; no web,
    // arbitrary file paths, external app or compiler invocation.
    private func buildGuidePage()->NSView{
        guideBack.target=self;guideBack.action=#selector(closeManual);guideBack.keyEquivalent="[";guideBack.keyEquivalentModifierMask = .command;guideBack.toolTip="Back to Settings & help (Command-[)";guideBack.setAccessibilityLabel(guideBack.title)
        let heading=NSTextField(labelWithString:"Blood guide");heading.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);heading.textColor=ParadiseTheme.heading
        let hint=NSTextField(wrappingLabelWithString:"Bundled Blood 0.0.23 reference · offline, read-only. Examples and links are text, not commands.");hint.font = .systemFont(ofSize:ParadiseTheme.bodySize);hint.textColor=ParadiseTheme.secondary
        let fieldLabel=NSTextField(labelWithString:"Topic");fieldLabel.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium);fieldLabel.textColor=ParadiseTheme.text
        guideTopic.addItems(withTitles:guideTopics.map{$0.0});guideTopic.target=self;guideTopic.action=#selector(selectGuideTopic);guideTopic.setAccessibilityLabel("Blood guide topic")
        guideRaw.target=self;guideRaw.action=#selector(selectGuideTopic);guideRaw.keyEquivalent="s";guideRaw.keyEquivalentModifierMask=[.command,.shift];guideRaw.toolTip="Show exact guide source text (Command-Shift-S)";guideRaw.setAccessibilityLabel("Show exact guide source text")
        let selector=NSStackView(views:[fieldLabel,guideTopic,guideRaw]);selector.orientation = .horizontal;selector.spacing=ParadiseTheme.spaceMD
        guideText.isEditable=false;guideText.isSelectable=true;guideText.isRichText=false;guideText.isAutomaticLinkDetectionEnabled=false;guideText.isAutomaticQuoteSubstitutionEnabled=false
        guideText.isHorizontallyResizable=false;guideText.isVerticallyResizable=true;guideText.autoresizingMask=[.width]
        guideText.textContainer?.widthTracksTextView=true;guideText.textContainer?.lineBreakMode = .byWordWrapping;guideText.font = .systemFont(ofSize:ParadiseTheme.bodySize);guideText.textColor=ParadiseTheme.text
        guideText.backgroundColor=ParadiseTheme.surface;guideText.textContainerInset=NSSize(width:ParadiseTheme.spaceLG,height:ParadiseTheme.spaceMD);guideText.setAccessibilityLabel("Blood guide document")
        let scroll=NSScrollView();scroll.documentView=guideText;scroll.hasVerticalScroller=true;scroll.borderType = .bezelBorder
        let height=scroll.heightAnchor.constraint(equalToConstant:380);height.isActive=true;guideHeight=height
        guideScroll=scroll
        let page=NSStackView(views:[guideBack,heading,hint,selector,scroll]);page.orientation = .vertical;page.alignment = .leading;page.spacing=ParadiseTheme.spaceMD
        for view in [hint as NSView,scroll]{view.widthAnchor.constraint(equalTo:page.widthAnchor).isActive=true}
        return page
    }
    private func readGuide(_ index:Int)->String?{
        guard guideTopics.indices.contains(index),let root=canonicalPath(resources.path) else{return nil}
        let path=root+"/vendor/blood/0.0.23/"+guideTopics[index].1
        guard canonicalPath(path)==path else{return nil}
        var info=stat()
        guard lstat(path,&info)==0,(info.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG),info.st_size>0,info.st_size<=65536,
              let handle=FileHandle(forReadingAtPath:path) else{return nil}
        defer{try? handle.close()}
        guard let data=try? handle.read(upToCount:65537),data.count==Int(info.st_size),data.count<=65536 else{return nil}
        return String(data:data,encoding:.utf8)
    }
    @objc func selectGuideTopic(){
        guard settingsOpen,guideOpen,!shuttingDown,let source=readGuide(guideTopic.indexOfSelectedItem) else{
            guideText.string="Bundled reference unavailable.";return
        }
        let result=NSMutableAttributedString(string:""),lines=source.components(separatedBy:"\n")
        let raw=guideRaw.state == .on
        var code=guideTopics[guideTopic.indexOfSelectedItem].1.hasSuffix(".blood")
        let inline=try? NSRegularExpression(pattern:"(\\*\\*[^*]+\\*\\*|`[^`]+`)")
        for (index,line) in lines.enumerated(){
            let newline=index==lines.count-1 ? "":"\n"
            let fence=line.hasPrefix("```")
            if fence && !raw{code.toggle();continue}
            var display=line
            let heading = !code && line.hasPrefix("#")
            if !raw && heading{display=String(line.drop(while:{$0=="#" || $0==" "}))}
            if !raw && !code && display.hasPrefix("- "){display="• "+display.dropFirst(2)}
            if !raw && !code,display.hasPrefix("|"),display.hasSuffix("|"){
                let cells=display.dropFirst().dropLast().split(separator:"|",omittingEmptySubsequences:false).map{$0.trimmingCharacters(in:.whitespaces)}
                if cells.allSatisfy({$0.allSatisfy{"-: ".contains($0)}}){continue}
                if cells.count>=2{display=cells.joined(separator:"  ·  ")}
            }
            let font:NSFont=code || raw ? .monospacedSystemFont(ofSize:13,weight:.regular):heading ? .systemFont(ofSize:18,weight:.semibold):.systemFont(ofSize:ParadiseTheme.bodySize)
            let style:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:heading ? ParadiseTheme.heading:ParadiseTheme.text]
            if !raw && !code && !heading,let inline=inline{
                let ns=display as NSString
                var position=0
                for match in inline.matches(in:display,range:NSRange(location:0,length:ns.length)){
                    result.append(NSAttributedString(string:ns.substring(with:NSRange(location:position,length:match.range.location-position)),attributes:style))
                    let literal=ns.substring(with:match.range),isBold=literal.hasPrefix("**")
                    let trim=isBold ? 2:1
                    result.append(NSAttributedString(string:String(literal.dropFirst(trim).dropLast(trim)),attributes:[.font:isBold ? NSFont.systemFont(ofSize:ParadiseTheme.bodySize,weight:.semibold):NSFont.monospacedSystemFont(ofSize:13,weight:.regular),.foregroundColor:ParadiseTheme.text]))
                    position=NSMaxRange(match.range)
                }
                result.append(NSAttributedString(string:ns.substring(from:position)+newline,attributes:style))
            }else{result.append(NSAttributedString(string:display+newline,attributes:style))}
            if raw && fence{code.toggle()}
        }
        guideText.textStorage?.setAttributedString(result)
        guideText.scrollToBeginningOfDocument(nil)
        status.stringValue="Blood guide · "+guideTopics[guideTopic.indexOfSelectedItem].0
    }
    func guideSourceMatchesSelected()->Bool{
        guard guideRaw.state == .on,let source=readGuide(guideTopic.indexOfSelectedItem) else{return false}
        return guideText.string==source
    }
    @objc func openManual(){
        guard settingsOpen,!developerOpen,!shuttingDown,window.attachedSheet==nil,NSApp.modalWindow==nil else{return}
        if guidePage==nil{guidePage=buildGuidePage()}
        guideOpen=true;routeGeneration &+= 1;renderNavigation();refreshGuideViewport();selectGuideTopic();scrollRouteToTop()
        _=window.makeFirstResponder(guideTopic)
    }
    @objc func closeManual(){
        guard settingsOpen,guideOpen else{return}
        guideOpen=false;routeGeneration &+= 1;renderNavigation();scrollRouteToTop()
        status.stringValue="Settings & help · local controls";_=window.makeFirstResponder(manual)
    }
    @objc func openCompanion(){child("companion",bin("companion"),["--local-demo",bin("node").path,resource("packages/agent-host/demo-bridge.mjs")],cwd:root)}
    @objc func openLocalAgent(){
        let d=root.appendingPathComponent("agent-plan")
        do{
            guard canLeaveCurrentArea(for:.agent) else{status.stringValue="Finish the current local action first.";return}
#if PARADISE_HOSTED_AGENT
            if inlineRecall != nil{guard inlineRecall?.canLeaveHostedRoute==true else{status.stringValue="Finish the current private recall action first.";return};closeRecall(restore:true)}
#endif
            try privateDir(d)
#if PARADISE_HOSTED_AGENT
            let panel:LocalAgentPanel
            if let existing=inlineAgent, !existing.closed{
                guard existing.bridge.child.isRunning else{throw NSError(domain:"Paradise",code:1)}
                panel=existing
            }else{
                guard inlineAgent?.bridge.child.isRunning != true else{status.stringValue="Waiting for the local Agent connection to close.";return}
                inlineAgent?.closeResources()
                let bridge=try DemoBridge(executable:bin("node").path,script:resource("packages/agent-host/local-bridge.mjs"),extra:["11434",bin("chatgpt-credential").path,d.resolvingSymlinksInPath().path])
                panel=LocalAgentPanel(bridge:bridge,hostedIn:window,onShowChat:{[weak self] in self?.openLocalAgent()},onOpenRecall:{[weak self] in self?.openRecall()})
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY
                panel.onSearchInvalidated={[weak self] in self?.invalidateHostedSearch()}
#endif
                let bar=NSStackView(views:[agentBack]);bar.orientation = .horizontal
                let surface=NSStackView(views:[bar,panel.contentSurface]);surface.orientation = .vertical;surface.alignment = .leading;surface.spacing=ParadiseTheme.spaceSM
                panel.contentSurface.widthAnchor.constraint(equalTo:surface.widthAnchor).isActive=true
                inlineAgent=panel;agentSurface=surface
            }
            guard let surface=agentSurface else{throw NSError(domain:"Paradise",code:1)}
            let changed=pages[.agent] !== surface
            pages[.agent]=surface
            guard showArea(.agent) else{return}
            if changed{scrollRouteToTop();_=window.makeFirstResponder(agentBack)}
            status.stringValue="Agent · optional local connection"
#else
            child("local agent",bin("companion"),["--local-agent",bin("node").path,resource("packages/agent-host/local-bridge.mjs"),bin("chatgpt-credential").path,d.resolvingSymlinksInPath().path],cwd:root)
#endif
        }catch{status.stringValue="AI connections unavailable. Reopen Paradise to recover."}
    }
#if PARADISE_HOSTED_AGENT
    @objc private func showAgentHome(){
        guard !shuttingDown,inlineAgent?.busy != true,inlineRecall==nil,let home=agentHome else{return}
        inlineAgent?.setHostedVisible(false)
        pages[.agent]=home;_ = showArea(.agent);scrollRouteToTop();_=window.makeFirstResponder(startAgent)
    }
#endif
    @objc func openPhase3(){openTools("catalog")}
    @objc func openTemplates(){openTools("templates")}
    @objc func openBrowser(){openTools("browser")}
    @objc func openMedia(){openTools("media")}
    @discardableResult func openTools(_ route:String)->Bool{
        guard canLeaveCurrentArea(for:.workspace) else{status.stringValue="Finish the current local action first.";return false}
        let d=root.appendingPathComponent("phase3-tools")
#if PARADISE_INLINE_CANVAS
        guard !shuttingDown,let selected=WorkspaceRoute(rawValue:route) else{return false}
        do{
            try privateDir(d)
            // Exactly the same fixed packaged bridge and private roots as the
            // previously supervised Tools window. No arbitrary route payload.
            let panel:ToolPanel
            if let existing=inlinePanel{
                guard existing.bridge.child.isRunning,!existing.closing else{status.stringValue="Canvas connection closed. Reopen Paradise to recover.";return false}
                if selected == .remix && !existing.canReceiveHostedRemix{status.stringValue="Finish or discard the current private Canvas draft first.";return false}
                guard existing.selectRoute(selected) else{status.stringValue="Finish the current Canvas action first.";return false}
                panel=existing
            }else{
                let bridge=try ToolBridge(node:bin("node").path,script:resource("packages/phase3-host/native-bridge.mjs"),root:d.path,appStore:root.appendingPathComponent("app-store").path,workspace:root.appendingPathComponent("workspace").path)
                panel=ToolPanel(bridge:bridge,root:d,route:selected,hostedIn:window)
                #if PARADISE_HOSTED_COMMUNITY
                panel.onPublishExport={[weak self,weak panel] receipt in
                    guard let self=self,let panel=panel else{return false}
                    return self.openHostedCanvasPublication(receipt,source:panel)
                }
#endif
                panel.onHostedTabChanged={[weak self,weak panel] in
                    guard let self=self,!self.settingsOpen,self.area == .workspace,self.inlinePanel===panel else{return}
                    self.scrollRouteToTop()
                }
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
                panel.onSearchInvalidated={[weak self] in if let window=self?.window{ParadiseSearchPanel.invalidate(in:window)}}
#endif
                let bar=NSStackView(views:[canvasBack,bloodPreview]);bar.orientation = .horizontal;bar.spacing=ParadiseTheme.spaceSM
                let surface=NSStackView(views:[bar,panel.contentSurface]);surface.orientation = .vertical;surface.alignment = .leading;surface.spacing=ParadiseTheme.spaceSM
                panel.contentSurface.widthAnchor.constraint(equalTo:surface.widthAnchor).isActive=true
                panel.contentSurface.heightAnchor.constraint(greaterThanOrEqualToConstant:680).isActive=true
                inlinePanel=panel;inlineSurface=surface
            }
            guard let surface=inlineSurface else{throw NSError(domain:"Paradise",code:1)}
            let changed=pages[.workspace] !== surface
            pages[.workspace]=surface;showArea(.workspace)
            guard area == .workspace else{return false}
            refreshCanvasViewport()
            if changed{scrollCanvasToTop();_=window.makeFirstResponder(canvasBack)}
            if selected == .remix{
                guard panel.receiveRemixRoute() else{status.stringValue="Your private draft is retained; open it when Canvas is ready.";return false}
            }else{panel.startRoute(selected)}
            status.stringValue="Canvas · local workspace";return true
        }catch{status.stringValue="Canvas unavailable. Try opening it again.";return false}
#else
        do{try privateDir(d);child("workspace tools",bin("phase3-tools"),[bin("node").path,resource("packages/phase3-host/native-bridge.mjs"),d.path,root.appendingPathComponent("app-store").path,root.appendingPathComponent("workspace").path,route],cwd:root);return children["workspace tools"]?.isRunning==true}
        catch{status.stringValue="Workspace tools unavailable";return false}
#endif
    }
    @objc func openSocialLocal(){openSocial("feed")}
    @objc func openRepos(){openSocial("repositories")}
    @objc func openRooms(){openSocial("rooms")}
    @objc func openAppearance(){openSocial("profile")}
    func openSocial(_ route:String){
        guard canLeaveCurrentArea(for:.community) else{status.stringValue="Finish the current local action first.";return}
        let d=root.appendingPathComponent("local-social")
        do{
            let shared=root.appendingPathComponent("app-store")
            guard let owner=canonicalPath(root.path) else{throw NSError(domain:"Sanguine",code:1)}
            for (url,name) in [(d,"local-social"),(shared,"app-store")]{
                let exact=owner+"/"+name
                var info=stat()
                if lstat(exact,&info)==0{
                    guard canonicalPath(exact)==exact,(info.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR) else{throw NSError(domain:"Sanguine",code:1)}
                }else if errno != ENOENT{throw NSError(domain:"Sanguine",code:1)}
                try privateDir(url)
                guard canonicalPath(url.path)==exact else{throw NSError(domain:"Sanguine",code:1)}
            }
#if PARADISE_HOSTED_COMMUNITY
            guard LocalSocialPanel.routes.contains(route) else{return}
            let panel:LocalSocialPanel
            if let existing=inlineCommunity,existing.bridge.isRunning{
                guard existing.selectHostedRoute(route) else{status.stringValue="Finish the current Community action first.";return}
                panel=existing
            }else{
                inlineCommunity?.closeResources()
                let generation=UUID()
                communityGeneration=generation
                let bridge=try LocalSocialBridge(node:bin("node").path,script:resource("packages/social-network/native-local-bridge.mjs"),root:owner+"/local-social",appStoreRoot:owner+"/app-store")
                panel=LocalSocialPanel(bridge:bridge,route:route,hostedIn:window,
                    onRemix:{[weak self] in self?.openHostedRemix(generation) ?? false},
                    onAppearance:{[weak self] cosmetics in self?.applyHostedAppearance(cosmetics,generation:generation) ?? false},
                    onSearchInvalidated:{[weak self] in self?.invalidateHostedSearch()})
                let bar=NSStackView(views:[communityBack]);bar.orientation = .horizontal
                let surface=NSStackView(views:[bar,panel.contentSurface]);surface.orientation = .vertical;surface.alignment = .leading;surface.spacing=ParadiseTheme.spaceSM
                panel.contentSurface.widthAnchor.constraint(equalTo:surface.widthAnchor).isActive=true
                inlineCommunity=panel;communitySurface=surface
            }
            guard let surface=communitySurface else{throw NSError(domain:"Paradise",code:1)}
            let changed=pages[.community] !== surface
            pages[.community]=surface
            guard showArea(.community) else{return}
            if changed{scrollRouteToTop();_=window.makeFirstResponder(communityBack)}
            status.stringValue="Community · local workspace"
#else
            child("local social workspace",bin("social-local"),[bin("node").path,resource("packages/social-network/native-local-bridge.mjs"),owner+"/local-social",route,owner+"/app-store"],cwd:root)
#endif
        }catch{status.stringValue="Local social workspace unavailable"}
    }
#if PARADISE_HOSTED_COMMUNITY
    @objc private func showCommunityHome(){
        guard !shuttingDown,inlineCommunity?.canLeaveHostedRoute != false,let home=communityHome else{return}
        inlineCommunity?.setHostedVisible(false)
        pages[.community]=home;_ = showArea(.community);scrollRouteToTop();_=window.makeFirstResponder(socialLocal)
    }
#if PARADISE_INLINE_CANVAS
    private func openHostedCanvasPublication(_ receipt:CanvasExportReceipt,source:ToolPanel)->Bool{
        guard !shuttingDown,!settingsOpen,area == .workspace,inlinePanel===source,
              source.bridge.child.isRunning,source.canLeaveHostedRoute,receipt.valid,
              inlineCommunity?.canLeaveHostedRoute != false else{return false}
        openSocial("feed")
        guard area == .community,!settingsOpen,let panel=inlineCommunity,
              panel.bridge.isRunning,communitySurface===pages[.community] else{return false}
        return panel.offerCanvasExport(receipt)
    }
#endif
    private func openHostedRemix(_ generation:UUID)->Bool{
        guard !shuttingDown,!settingsOpen,communityGeneration==generation,area == .community,
              inlineCommunity?.bridge.isRunning==true,inlineCommunity?.canLeaveHostedRoute != false else{return false}
        // Callback is emitted only by the existing exact approved local
        // handoff; the workspace host independently validates that handoff.
        return openTools("remix")
    }
    private func applyHostedAppearance(_ cosmetics:[String:Any]?,generation:UUID)->Bool{
        guard communityGeneration==generation else{return false}
        if shuttingDown && cosmetics != nil{return false}
#if PARADISE_HOSTED_AGENT
        // No implicit Agent start or retained recipe. The already-open local
        // panel independently validates inert cosmetic fields.
        guard let panel=inlineAgent,!panel.closed,panel.bridge.child.isRunning else{return cosmetics==nil}
        return panel.applyHostedAppearance(cosmetics)
#else
        return cosmetics==nil
#endif
    }
    private func invalidateHostedSearch(){
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_AGENT
        ParadiseSearchPanel.invalidate(in:window)
#endif
    }
#endif
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
    // Step 4 palette: immediate scoped presentation snapshots, no persistent index.
    private func fixedSearchEntries()->[ParadiseSearchEntry]{
        // A route selection is presentation only. The fixed allowlist never
        // includes destructive, metered, provider, credential or publish actions.
        [
            .init(id:"canvas",kind:"route",title:"Canvas",context:"Your local creative workspace"),
            .init(id:"community",kind:"route",title:"Community",context:"Feed and people"),
            .init(id:"agent",kind:"route",title:"Agent",context:"Optional AI connections"),
            .init(id:"tools",kind:"route",title:"Canvas tools",context:"Create and arrange"),
            .init(id:"templates",kind:"route",title:"Starter layouts",context:"Canvas"),
            .init(id:"feed",kind:"route",title:"Feed & people",context:"Community"),
            .init(id:"profile",kind:"route",title:"Profile & appearance",context:"Community"),
            .init(id:"repositories",kind:"route",title:"Repositories",context:"Community"),
            .init(id:"rooms",kind:"route",title:"Rooms",context:"Community"),
            .init(id:"connections",kind:"route",title:"AI chat & connections",context:"Agent"),
            .init(id:"settings",kind:"route",title:"Settings & help",context:"Local controls")
        ]
    }
    private func searchSnapshot()->ParadiseSearchSnapshot{
        var entries=fixedSearchEntries(),scopes:[String:ParadiseSearchScope]=[:]
        guard !settingsOpen else{return ParadiseSearchSnapshot(entries:entries,scopes:scopes)}
#if PARADISE_INLINE_CANVAS
        if area == .workspace,let panel=inlinePanel,hasInlineBoard,let revision=panel.hostedSearchRevision(){
            scopes["canvas"]=ParadiseSearchScope(actor:"local",revision:revision)
            entries += panel.hostedSearchEntries().map{ParadiseSearchEntry(id:$0.id,kind:$0.kind,title:$0.title,context:$0.kind=="widget" ? "Canvas · placed widget":"Canvas · local tool",action:.openItem,scope:"canvas",actor:"local",revision:revision)}
        }
#endif
        if area == .community,let panel=inlineCommunity,hasInlineCommunity,let scope=panel.hostedSearchScope(){
            scopes["community"]=ParadiseSearchScope(actor:scope.actor,revision:scope.revision)
            entries += panel.hostedSearchEntries().map{ParadiseSearchEntry(id:$0.id,kind:$0.kind,title:$0.title,context:$0.subtitle,action:.openItem,scope:"community",actor:scope.actor,revision:scope.revision)}
        }
        if area == .agent,let panel=inlineAgent,hasInlineAgent,let revision=panel.hostedConversationSearchRevision(){
            scopes["agent"]=ParadiseSearchScope(actor:"local-agent",revision:revision)
            entries.append(.init(id:"agent-conversation:current",kind:"conversation",title:"Current conversation",
                context:"Agent · temporary local display",action:.openItem,scope:"agent",actor:"local-agent",revision:revision))
        }
        return ParadiseSearchSnapshot(entries:entries,scopes:scopes)
    }
    @objc func openSearch(){
        guard !shuttingDown,!busy,pendingSearchOpen==nil,window.attachedSheet==nil,NSApp.modalWindow==nil,window.isVisible,!window.isMiniaturized,!NSApp.isHidden,
              !(area == .workspace && inlinePanel?.canLeaveHostedRoute==false),
              !(area == .community && inlineCommunity?.canLeaveHostedRoute==false),
              !(area == .agent && inlineAgent?.busy==true) else{return}
#if PARADISE_INLINE_CANVAS
        if !settingsOpen,area == .workspace,let panel=inlinePanel,inlineSurface != nil,pages[.workspace] === inlineSurface{
            let generation=UUID();pendingSearchOpen=generation
            panel.refreshHostedSearchSnapshot(after:{[weak self,weak panel] _ in
                guard let self=self,self.pendingSearchOpen==generation else{return}
                self.pendingSearchOpen=nil
                guard self.area == .workspace,self.inlinePanel===panel else{return}
                self.presentSearch()
            })
            return
        }
#endif
        presentSearch()
    }
    private func presentSearch(){
        guard !shuttingDown,window.isVisible,!window.isMiniaturized,!NSApp.isHidden,window.attachedSheet==nil,NSApp.modalWindow==nil else{return}
        _=ParadiseSearchPanel.show(in:window,snapshot:{[weak self] in self?.searchSnapshot() ?? ParadiseSearchSnapshot(entries:[])},onNavigate:{[weak self] entry in self?.navigateSearch(entry)})
    }
    private func navigateSearch(_ entry:ParadiseSearchEntry){
        guard !shuttingDown else{return}
        if entry.action == .openItem{
            guard !settingsOpen else{return}
            // Even after palette validation, recheck actual current panel
            // revision and visibility; selecting does not mutate host state.
#if PARADISE_INLINE_CANVAS
            if entry.scope=="canvas",area == .workspace,let panel=inlinePanel,hasInlineBoard,entry.actor=="local",let revision=entry.revision,revision==panel.hostedSearchRevision(){
                _=panel.selectHostedSearchEntry(entry.id,expectedRevision:revision,expectedTitle:entry.title);return
            }
#endif
            if entry.scope=="community",area == .community,let panel=inlineCommunity,hasInlineCommunity,let scope=panel.hostedSearchScope(),entry.actor==scope.actor,entry.revision==scope.revision{
                _=panel.selectHostedSearchEntry(entry.id,actor:scope.actor,revision:scope.revision);return
            }
            if entry.scope=="agent",area == .agent,let panel=inlineAgent,hasInlineAgent,
               entry.id=="agent-conversation:current",entry.actor=="local-agent",let revision=entry.revision{
                _=panel.selectHostedConversation(expectedRevision:revision);return
            }
            return
        }
        guard entry.action == .openRoute,entry.scope==nil,entry.actor==nil,entry.revision==nil,
              fixedSearchEntries().contains(entry) else{return}
        switch entry.id{
        case "canvas":if showArea(.workspace){focusCurrentRoute()}
        case "community":if showArea(.community){focusCurrentRoute()}
        case "agent":if showArea(.agent){focusCurrentRoute()}
        case "tools":openPhase3()
        case "templates":openTemplates()
        case "feed":openSocialLocal()
        case "profile":openAppearance()
        case "repositories":openRepos()
        case "rooms":openRooms()
        case "connections":openLocalAgent()
        case "settings":if !settingsOpen{toggleSettings()}
        default:break
        }
    }
#endif
    @objc func openAgentCompanion(){
#if PARADISE_HOSTED_AGENT
        openLocalAgent()
        if area == .agent,let panel=inlineAgent,panel.contentSurface.window===window{panel.revealHostedCompanion()}
#else
        openCompanion()
#endif
    }
    @objc func openRecall(){
        let d=root.appendingPathComponent("recall")
        do{
            guard canLeaveCurrentArea(for:.agent) else{status.stringValue="Finish the current local action first.";return}
#if PARADISE_HOSTED_AGENT
            guard !shuttingDown,inlineAgent?.busy != true else{status.stringValue="Finish the current Agent action first.";return}
            if inlineRecall != nil{return}
            guard retiredRecallHost?.isRunning != true else{status.stringValue="Private recall is locking. Try again in a moment.";return}
            try privateDir(d)
            let bridge=try DemoBridge(executable:bin("node").path,script:resource("packages/recall/native-bridge.mjs"),extra:[d.resolvingSymlinksInPath().path])
            let panel=RecallPanel(bridge:bridge,hostedIn:window)
            recallReturnPage=pages[.agent] ?? agentHome
            recallReturnFocus=agentSurface != nil && pages[.agent]===agentSurface ? inlineAgent?.recallShortcut:recall
            recallReturnOffset=routeScroll.contentView.bounds.origin
            recallBack.target=self;recallBack.action=#selector(returnFromRecall);recallBack.setAccessibilityLabel("Lock private recall and return to Agent")
            let surface=NSStackView(views:[recallBack,panel.contentSurface]);surface.orientation = .vertical;surface.alignment = .leading;surface.spacing=ParadiseTheme.spaceSM
            panel.contentSurface.widthAnchor.constraint(equalTo:surface.widthAnchor).isActive=true
            inlineAgent?.setHostedVisible(false)
            inlineRecall=panel;recallSurface=surface;pages[.agent]=surface
            guard showArea(.agent) else{closeRecall(restore:false);return}
            scrollRouteToTop();status.stringValue="Private recall · encrypted local references"
            window.makeFirstResponder(panel.passphrase)
#else
            try privateDir(d);child("private recall",bin("companion"),["--private-recall",bin("node").path,resource("packages/recall/native-bridge.mjs"),d.path],cwd:root)
#endif
        }catch{status.stringValue="Private recall unavailable"}
    }
#if PARADISE_HOSTED_AGENT
    @objc fileprivate func returnFromRecall(){
        guard inlineRecall?.canLeaveHostedRoute==true else{status.stringValue="Finish the current private recall action first.";return}
        closeRecall(restore:true)
    }
    private func closeRecall(restore:Bool){
        guard let panel=inlineRecall else{return}
        // Invalidate private UI synchronously, drain at most the already
        // accepted action then EOF. Never retain a passphrase, selected
        // reference, host capability or a hidden decrypted Recall surface.
        panel.closeResources();retiredRecallHost=panel.bridge.child
        inlineRecall=nil;recallSurface=nil
        pages[.agent]=recallReturnPage ?? agentHome
        let focus=recallReturnFocus,offset=recallReturnOffset
        recallReturnPage=nil;recallReturnFocus=nil;recallReturnOffset=nil
        if restore && !shuttingDown && area == .agent{
            renderNavigation();synchronizeHostedVisibility();window.contentView?.layoutSubtreeIfNeeded()
            if let offset=offset{routeScroll.contentView.scroll(to:offset);routeScroll.reflectScrolledClipView(routeScroll.contentView)}
            status.stringValue=routeStatus(.agent)
            if let focus=focus,focus.window===window{window.makeFirstResponder(focus)}
            else{focusCurrentRoute()}
        }
    }
#endif
    func seed(_ d:URL,duplicate:Bool)throws{
        try privateDir(d)
        let fm=FileManager.default
        let source=resource(duplicate ? "cleanup-seed.blood" : "examples/first-blood-widget/main.blood")
        for (name,from) in [("main.blood",source),("package.blood",resource("examples/first-blood-widget/package.blood"))]{
            let dest=d.appendingPathComponent(name)
            if !fm.fileExists(atPath:dest.path){try fm.copyItem(atPath:from,toPath:dest.path);try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:dest.path)}
        }
    }
    @objc func openCode(){
        let d=root.appendingPathComponent("coding-demo")
        do{try seed(d,duplicate:false);child("coding demo",bin("companion"),["--coding-demo",bin("node").path,resource("packages/coding-workspace/native-bridge.mjs"),d.path,bin("blood").path,resource("examples/first-blood-widget/main.blood")],cwd:root)}
        catch{status.stringValue="Coding demo unavailable"}
    }
    @objc func openCleanup(){
        let a=root.appendingPathComponent("cleanup-seeded"),b=root.appendingPathComponent("cleanup-clean")
        do{try seed(a,duplicate:true);try seed(b,duplicate:false);child("Cleanup demo",bin("companion"),["--cleanup-demo",bin("node").path,resource("packages/global-cleanup/native-bridge.mjs"),a.path,b.path,bin("blood").path,resource("examples/first-blood-widget/main.blood")],cwd:root)}
        catch{status.stringValue="Cleanup demo unavailable"}
    }
    @objc func openNode(){
        if shuttingDown||busy||children["local node settings"]?.isRunning == true{return}
        let d=root.appendingPathComponent("node")
        do{
            try privateDir(d);busy=true;status.stringValue="Opening node settings…"
            let p=process(bin("node"),[resource("native/macos/bootstrap-local.mjs"),d.path],cwd:root)
            let out=Pipe();p.standardOutput=out
            try p.run();operation=p
            DispatchQueue.global().async{
                let data=out.fileHandleForReading.readDataToEndOfFile();p.waitUntilExit()
                DispatchQueue.main.async{
                    self.operation=nil;self.busy=false
                    guard !self.shuttingDown else{return}
                    guard p.terminationStatus==0,data.count<4096,
                          let j=try? JSONSerialization.jsonObject(with:data) as? [String:Int],
                          let ws=j["ws"],let port=j["port"] else{self.status.stringValue="Node settings unavailable";return}
                    self.child("local node settings",self.bin("node-control"),[self.resource("python/bin/python3"),self.resource("scripts/native_node_control.py"),self.bin("freenet").path,d.path,String(ws),String(port)],cwd:self.root)
                }
            }
        }catch{busy=false;status.stringValue="Node settings unavailable"}
    }
    func shutdown(){
        guard !shuttingDown else{return};shuttingDown=true
        stopSocialRelay();try? agentAppearance?.fileHandleForWriting.close();agentAppearance=nil;try? toolsRoute?.fileHandleForWriting.close();toolsRoute=nil
        var running=Array(children.values)+(operation.map{[$0]} ?? [])
#if PARADISE_INLINE_CANVAS
        // Close the host input first, allowing the existing workspace lease to
        // end normally. Bound shutdown; never launch a replacement host while
        // the previous process is still running.
        if let panel=inlinePanel {
            panel.closeResources()
            let host=panel.bridge.child,deadline=Date().addingTimeInterval(3)
            while host.isRunning && Date()<deadline{Thread.sleep(forTimeInterval:0.025)}
            // Include any still running inline host in the same bounded
            // process termination/reap lane as supervised child windows.
            running.append(host)
        }
#endif
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        ParadiseSearchPanel.invalidate(in:window)
#endif
#if PARADISE_HOSTED_COMMUNITY
        if let panel=inlineCommunity{
            panel.closeResources()
            // Normal EOF must let the private service release its exact
            // vault and state leases. Only send SIGTERM after this bounded
            // grace, and the real bridge also drains accepted work on signal.
            let deadline=Date().addingTimeInterval(3)
            while panel.bridge.isRunning && Date()<deadline{Thread.sleep(forTimeInterval:0.025)}
            running.append(panel.bridge.child)
            communityGeneration=nil
        }
#endif
#if PARADISE_HOSTED_AGENT
        if inlineRecall != nil{closeRecall(restore:false)}
        if let host=retiredRecallHost{
            let deadline=Date().addingTimeInterval(3)
            while host.isRunning && Date()<deadline{Thread.sleep(forTimeInterval:0.025)}
            running.append(host)
        }
        if let panel=inlineAgent{
            panel.closeResources()
            running.append(panel.bridge.child)
        }
#endif
        for p in running where p.isRunning{p.terminate()}
        // Terminal performs bounded child-group shutdown on SIGTERM. Give it
        // that window; no new helper can open from an asynchronous callback.
        let until=Date().addingTimeInterval(3)
        while Date()<until && running.contains(where:{$0.isRunning}){Thread.sleep(forTimeInterval:0.025)}
    }
    func applicationDidResignActive(_ notification:Notification){
#if PARADISE_HOSTED_AGENT
        if inlineRecall != nil{closeRecall(restore:true)}
#endif
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        pendingSearchOpen=nil;ParadiseSearchPanel.invalidate(in:window)
#endif
    }
    func windowWillMiniaturize(_ notification:Notification){
#if PARADISE_HOSTED_AGENT
        if inlineRecall != nil{closeRecall(restore:true)}
#endif
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
        pendingSearchOpen=nil;ParadiseSearchPanel.invalidate(in:window)
#endif
    }
    func applicationWillTerminate(_ notification:Notification){shutdown()}
    func windowShouldClose(_ sender:NSWindow)->Bool{shutdown();NSApp.terminate(nil);return false}
}
@main
struct LauncherEntry {
    // Standard edit commands travel only through AppKit's current responder.
    // No custom clipboard handler, background read or route/approval action.
    static func installApplicationMenu(_ app:NSApplication){
        let main=NSMenu()
        let applicationItem=NSMenuItem();main.addItem(applicationItem)
        let application=NSMenu(title:"Paradise")
        application.addItem(withTitle:"Quit Paradise",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        applicationItem.submenu=application
        let editItem=NSMenuItem();main.addItem(editItem)
        let edit=NSMenu(title:"Edit")
        for (title,action,key) in [("Cut",#selector(NSText.cut(_:)),"x"),("Copy",#selector(NSText.copy(_:)),"c"),("Paste",#selector(NSText.paste(_:)),"v"),("Select All",#selector(NSText.selectAll(_:)),"a")]{
            let item=edit.addItem(withTitle:title,action:action,keyEquivalent:key);item.target=nil
        }
        editItem.submenu=edit;app.mainMenu=main
    }
    // Existing canonical empty owner-only directory, never normal owner state.
    static func freshPerformanceRoot(_ path:String)->Bool{
        guard path.hasPrefix("/"),canonicalPath(path)==path else{return false}
        var info=stat()
        guard lstat(path,&info)==0,(info.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR),
              info.st_uid==getuid(),(info.st_mode & 0o777)==0o700 else{return false}
        let parent=(path as NSString).deletingLastPathComponent
        var parentInfo=stat()
        guard lstat(parent,&parentInfo)==0,(parentInfo.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR),
              parentInfo.st_uid==getuid(),(parentInfo.st_mode & 0o777)==0o700 else{return false}
        return (try? FileManager.default.contentsOfDirectory(atPath:path))?.isEmpty==true
    }
    static func main(){
        let launchStart=DispatchTime.now().uptimeNanoseconds
        let app=NSApplication.shared;app.setActivationPolicy(.regular)
        installApplicationMenu(app)
        let args=Array(CommandLine.arguments.dropFirst()),smoke=args.count==2 && args[0]=="--package-smoke"
        let perf=args.count==3 && args[0]=="--package-performance-smoke" && ["launch","idle"].contains(args[2])
        if perf && !freshPerformanceRoot(args[1]){exit(2)}
#if PARADISE_UI_POLISH_FIXTURE
        // Separate operator QA binary refuses normal startup (never owner data).
        let fixture=args.count==2 && args[0]=="--ui-polish-fixture"
        guard fixture else{exit(2)}
#else
        let fixture=false
#endif
        guard args.isEmpty || smoke || fixture || perf || args == ["--measure-responsiveness"],let resources=Bundle.main.resourceURL else{exit(2)}
        let root:URL
        if smoke || fixture || perf{root=URL(fileURLWithPath:args[1],isDirectory:true)}
        else{guard let d=try? FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true) else{exit(2)};root=d.appendingPathComponent("Sanguine")}
        let l:Launcher
        do{l=try Launcher(root:root,resources:resources)}catch{exit(3)}
        app.delegate=l
        defer{l.shutdown()}
        l.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
        if perf{
#if PARADISE_INLINE_CANVAS
            // Same normal account-free Canvas startup and AppKit event loop.
            // Poll only during bounded startup; no timer polling during idle.
            l.openWorkspace()
            let deadline=DispatchTime.now().uptimeNanoseconds+15_000_000_000
            let readyTimer=Timer(timeInterval:0.01,repeats:true){ timer in
                if let pid=l.performanceHostPID,l.window.isVisible{
                    timer.invalidate();l.window.displayIfNeeded()
                    let ns=DispatchTime.now().uptimeNanoseconds-launchStart
                    FileHandle.standardOutput.write(Data("PARADISE_PERF_READY \(getpid()) \(pid) \(ns)\n".utf8))
                    let hold:Double=args[2]=="idle" ? 30 : 0.25
                    DispatchQueue.main.asyncAfter(deadline:.now()+hold){
                        l.shutdown();exit(l.inlineHostStopped ? 0:3)
                    }
                }else if DispatchTime.now().uptimeNanoseconds>=deadline{
                    timer.invalidate();l.shutdown();exit(3)
                }
            }
            RunLoop.main.add(readyTimer,forMode:.common)
            app.run()
#else
            exit(2)
#endif
        }else if smoke{
            // Explicit smoke failures must reap only this launcher's owned children.
            func failSmoke(_ code:Int32)->Never{l.shutdown();exit(code)}
            func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:30);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
            guard l.children.isEmpty,l.window.isVisible,l.window.title=="Paradise",l.wordmark.stringValue=="PARADISE",l.tagline.stringValue=="written in blood." else{failSmoke(4)}
            guard l.startCanvas.title=="Open Canvas",l.startTemplate.title=="Choose a template",l.startAgent.title=="Connect your AI",l.workspace.title=="Canvas",l.localAgent.title=="AI chat & connections",l.socialLocal.title=="Feed & people",l.repos.title=="Repositories",l.browser.title=="Browser",l.terminal.title=="Sanguine Terminal",l.media.title=="Media",l.rooms.title=="Rooms" else{failSmoke(8)}
            guard l.area == .workspace,l.workspaceNav.state == .on,!l.settingsOpen,!l.developerOpen,l.pageHost.arrangedSubviews.count==1,
                  l.pageHost.arrangedSubviews.first===l.pages[.workspace],l.pageWidths.count==1 else{failSmoke(39)}
            let shell=l.window.contentView
            guard l.workspaceNav.keyEquivalent=="1",l.communityNav.keyEquivalent=="2",l.agentNav.keyEquivalent=="3",
                  [l.workspaceNav,l.communityNav,l.agentNav].allSatisfy({$0.keyEquivalentModifierMask == .command}) else{failSmoke(50)}
            l.agentNav.performClick(nil);guard l.area == .agent,l.agentNav.state == .on,l.children.isEmpty,
                  l.pageHost.arrangedSubviews.first===l.pages[.agent],l.window.contentView===shell,
                  l.status.stringValue=="Agent · optional local connection",l.window.firstResponder===l.agentNav else{failSmoke(40)}
            l.communityNav.performClick(nil);guard l.area == .community,l.communityNav.state == .on,l.children.isEmpty,
                  l.pageHost.arrangedSubviews.first===l.pages[.community],l.pageWidths.count==1,
                  l.status.stringValue=="Community · local workspace",l.window.firstResponder===l.communityNav else{failSmoke(41)}
            l.workspaceNav.performClick(nil);guard l.area == .workspace,l.children.isEmpty,l.window.contentView===shell,
                  l.status.stringValue=="Canvas · local workspace",l.window.firstResponder===l.workspaceNav else{failSmoke(42)}
#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
            guard CanvasSelectedReader.selfTest(),ParadiseExactReviewPane.selfTest(),ParadiseSearchPanel.selfTest(),l.searchButton.keyEquivalent=="k",
                  l.searchButton.keyEquivalentModifierMask == .command else{failSmoke(57)}
            l.searchButton.performClick(nil)
            guard l.window.attachedSheet != nil else{failSmoke(57)}
            ParadiseSearchPanel.invalidate(in:l.window)
            guard wait({l.window.attachedSheet==nil}),ParadiseSearchPanel.sheetSelfTest(in:l.window),l.children.isEmpty,l.area == .workspace else{failSmoke(57)}
#endif
            let originalPage=l.pageHost.arrangedSubviews.first
            l.toggleDeveloper();guard !l.developerOpen,l.pageHost.arrangedSubviews.count==1 else{failSmoke(51)}
            l.settingsDisclosure.performClick(nil);guard l.settingsOpen,l.pageHost.arrangedSubviews.count==1,l.children.isEmpty,
                  l.pageHost.arrangedSubviews.first===l.settingsPage,l.pageWidths.count==1,
                  originalPage?.window==nil,l.workspaceNav.state == .off,l.settingsDisclosure.state == .on,
                  l.status.stringValue=="Settings & help · local controls",l.window.firstResponder===l.settingsBack else{failSmoke(43)}
            l.manual.performClick(nil);guard l.settingsOpen,l.guideOpen,l.pageHost.arrangedSubviews.first===l.guidePage,l.children.isEmpty,
                  l.guideText.string.contains("traps"),l.guideTopic.numberOfItems==16,!l.guideText.isEditable,l.guideText.isSelectable else{failSmoke(80)}
            l.guideRaw.performClick(nil);guard l.guideText.string.contains("| Topic | Covers |"),l.guideText.string.contains("Changing a card") else{failSmoke(81)}
            for index in 0..<l.guideTopic.numberOfItems{l.guideTopic.selectItem(at:index);l.selectGuideTopic();guard l.guideSourceMatchesSelected() else{failSmoke(81)}}
            l.guideRaw.performClick(nil)
            for index in 0..<l.guideTopic.numberOfItems{l.guideTopic.selectItem(at:index);l.selectGuideTopic();guard !l.guideText.string.isEmpty,l.guideText.string != "Bundled reference unavailable." else{failSmoke(81)}}
            l.guideBack.performClick(nil);guard !l.guideOpen,l.settingsOpen,l.window.firstResponder===l.manual else{failSmoke(82)}
            print("PASS: all 16 bundled Blood guide documents rendered in one Settings context, exact source preserved; Back focus restored.")
            l.developerDisclosure.performClick(nil);guard l.settingsOpen,l.developerOpen,l.pageHost.arrangedSubviews.count==1,
                  l.pageHost.arrangedSubviews.first===l.developerPage,l.pageWidths.count==1,l.children.isEmpty,
                  l.settingsPage?.window==nil,l.status.stringValue=="Developer tools · optional local controls",l.window.firstResponder===l.developerBack else{failSmoke(45)}
            l.developerBack.performClick(nil);guard l.settingsOpen,!l.developerOpen,l.pageHost.arrangedSubviews.first===l.settingsPage,l.window.firstResponder===l.developerDisclosure else{failSmoke(45)}
            l.settingsBack.performClick(nil);guard !l.settingsOpen,l.pageHost.arrangedSubviews.first===originalPage,l.workspaceNav.state == .on,l.window.firstResponder===l.workspaceNav else{failSmoke(46)}
            l.settingsDisclosure.performClick(nil);l.developerDisclosure.performClick(nil)
            l.communityNav.performClick(nil);guard !l.settingsOpen,!l.developerOpen,l.pageHost.arrangedSubviews.count==1,
                  l.pageWidths.count==1,l.area == .community,l.children.isEmpty else{failSmoke(52)}
            l.workspaceNav.performClick(nil)
            let projection=root.appendingPathComponent("workspace/approved-widget.txt")
            if l.sample.isEnabled{
                l.settingsDisclosure.performClick(nil);l.developerDisclosure.performClick(nil)
                guard l.settingsOpen,l.developerOpen,l.children.isEmpty else{failSmoke(45)}
                l.sample.performClick(nil);guard wait({l.lastOK && !l.busy}) else{failSmoke(5)}
                l.settingsDisclosure.performClick(nil);guard !l.settingsOpen,!l.developerOpen,
                      l.pageHost.arrangedSubviews.count==1,l.pageWidths.count==1 else{failSmoke(46)}
            }
            guard !l.settingsOpen,!l.developerOpen,l.pageHost.arrangedSubviews.count==1,
                  l.pageWidths.count==1,l.area == .workspace,l.window.contentView===shell else{failSmoke(44)}
            guard (try? String(contentsOf:projection,encoding:.utf8))=="Sample checklist: 3/4 ready" else{failSmoke(6)}
            l.startCanvas.performClick(nil)
#if PARADISE_INLINE_CANVAS
            guard wait({l.hasInlineBoard}),l.window.contentView===shell,l.children["workspace tools"]==nil,l.window.firstResponder===l.canvasBack,SpatialBoardView.selectionAccessibilitySelfTest() else{failSmoke(53)}
            l.settingsDisclosure.performClick(nil)
            guard l.settingsOpen,!l.hasInlineBoard,l.pageHost.arrangedSubviews.first===l.settingsPage,l.children["workspace tools"]==nil else{failSmoke(74)}
            l.settingsBack.performClick(nil)
            guard wait({l.hasInlineBoard}),!l.settingsOpen,l.window.contentView===shell else{failSmoke(75)}
            l.openBrowser();guard l.hostedOfflinePreviewSelfTest(),l.window.contentView===shell,l.children["workspace tools"]==nil else{failSmoke(66)}
            l.openWorkspace();guard wait({l.hasInlineBoard}),l.window.contentView===shell else{failSmoke(53)}
            l.communityNav.performClick(nil);guard l.area == .community,l.window.contentView===shell else{failSmoke(54)}
            l.workspaceNav.performClick(nil);guard wait({l.hasInlineBoard}),l.window.contentView===shell else{failSmoke(55)}
            l.openBloodWorkspace()
            guard wait({l.hasInlineBoard}) else{failSmoke(55)}
#endif
#if PARADISE_HOSTED_COMMUNITY
            l.openSocialLocal()
            guard wait({l.hasInlineCommunity}),l.window.contentView===shell,l.children["local social workspace"]==nil,l.window.firstResponder===l.communityBack,l.hostedCommunitySelfTest() else{failSmoke(58)}
            guard wait({l.communityRouteReady}) else{failSmoke(76)}
            l.settingsDisclosure.performClick(nil);guard l.settingsOpen,!l.hasInlineCommunity,l.children["local social workspace"]==nil else{failSmoke(76)}
            l.settingsBack.performClick(nil);guard wait({l.hasInlineCommunity}),l.communityRouteReady,!l.settingsOpen else{failSmoke(77)}
            l.workspaceNav.performClick(nil);guard l.area == .workspace,l.window.contentView===shell else{failSmoke(59)}
#if PARADISE_INLINE_CANVAS
            // Returning to Canvas starts the safe local search revalidation.
            // Wait for the real idle snapshot before attempting another route.
            guard wait({l.hasInlineBoard}) else{failSmoke(59)}
#endif
            l.communityNav.performClick(nil);guard wait({l.hasInlineCommunity}),l.window.contentView===shell else{failSmoke(60)}
#endif
#if PARADISE_HOSTED_AGENT
            l.openLocalAgent()
            guard wait({l.hasInlineAgent}),l.agentSessionIdle,l.window.contentView===shell,l.children["local agent"]==nil,l.window.firstResponder===l.agentBack,l.hostedAgentSelfTest() else{failSmoke(61)}
            l.workspaceNav.performClick(nil);guard l.area == .workspace,l.window.contentView===shell else{failSmoke(62)}
#if PARADISE_INLINE_CANVAS
            guard wait({l.hasInlineBoard}) else{failSmoke(62)}
#endif
            l.agentNav.performClick(nil);guard l.hasInlineAgent,l.agentSessionIdle,l.window.contentView===shell else{failSmoke(63)}
            l.openRecall()
            guard l.hasInlineRecall,l.window.contentView===shell,l.children["private recall"]==nil else{failSmoke(67)}
            l.settingsDisclosure.performClick(nil);guard l.settingsOpen,!l.hasInlineRecall,wait({l.recallHostStopped}) else{failSmoke(78)}
            l.settingsBack.performClick(nil);guard l.hasInlineAgent,l.agentSessionIdle,!l.settingsOpen else{failSmoke(79)}
            l.openRecall();guard l.hasInlineRecall else{failSmoke(67)}
            l.returnFromRecall()
            guard wait({l.recallHostStopped}) else{failSmoke(68)}
            guard l.hasInlineAgent,l.agentSessionIdle,l.window.contentView===shell else{failSmoke(70)}
            l.openRecall()
            guard l.hasInlineRecall else{failSmoke(67)}
            l.communityNav.performClick(nil)
            guard wait({l.recallHostStopped}),l.area == .community,l.window.contentView===shell else{failSmoke(69)}
#if PARADISE_HOSTED_COMMUNITY
            // Community revalidates the selected private identity on return.
            // Wait for the same readiness gate that prevents a real user from
            // leaving during an in-flight local operation; no artificial sleep.
            guard wait({l.communityRouteReady}) else{failSmoke(71)}
#endif
            l.agentNav.performClick(nil)
            guard l.hasInlineAgent,l.agentSessionIdle,l.window.contentView===shell else{failSmoke(72)}
            guard !FileManager.default.fileExists(atPath:root.appendingPathComponent("recall/recall.v1.enc").path) else{failSmoke(73)}
            print("PASS: hosted Recall stays locked, returns to Agent, closes exact child on Settings and route exit and never creates an encrypted vault before explicit entry.")
#endif
            guard wait({l.children["workspace"]?.isRunning == true}) else{failSmoke(7)}
            guard l.children["Sanguine Terminal"]==nil,l.children["local node settings"]==nil else{failSmoke(36)}
            l.terminal.performClick(nil);guard wait({l.children["Sanguine Terminal"]?.isRunning == true}) else{failSmoke(37)}
            guard let ownerPath=canonicalPath(root.path),let resourcePath=canonicalPath(resources.path) else{failSmoke(38)}
            let terminalPath=ownerPath+"/terminal",cliPath=resourcePath+"/bin/paradise"
            let terminalRoot=URL(fileURLWithPath:terminalPath,isDirectory:true)
            guard let terminalProcess=l.children["Sanguine Terminal"],terminalProcess.arguments==[terminalPath,cliPath],
                  terminalProcess.currentDirectoryURL.flatMap({canonicalPath($0.path)})==terminalPath,
                  terminalProcess.environment?["HOME"]==terminalPath,
                  terminalProcess.environment?["PARADISE_HOME"]==ownerPath,
                  Set(terminalProcess.environment?.keys.map{$0} ?? [])==Set(["PATH","HOME","BLOOD_OFFLINE","BLOOD_TOOLCHAIN_AUTO","PYTHONNOUSERSITE","PARADISE_HOME"]),
                  l.children["local node settings"]==nil else{failSmoke(38)}
            // Verify the same packaged terminal actually creates its stopped native window,
            // not merely that Process.isRunning was true before startup guards executed.
            guard let terminalExecutable=terminalProcess.executableURL else{failSmoke(47)}
            let probe=l.process(terminalExecutable,["--window-smoke",terminalPath,cliPath],cwd:terminalRoot)
            probe.standardError=FileHandle.standardError;probe.standardOutput=FileHandle.standardOutput
            do{try probe.run();probe.waitUntilExit()}catch{failSmoke(47)}
            guard probe.terminationStatus==0,terminalProcess.isRunning else{failSmoke(48)}
            l.shutdown();guard l.children.values.allSatisfy({!$0.isRunning}) else{failSmoke(49)}
#if PARADISE_INLINE_CANVAS
            guard l.inlineHostStopped else{failSmoke(56)}
#endif
#if PARADISE_HOSTED_COMMUNITY
            guard l.communityHostStopped else{failSmoke(64)}
#endif
#if PARADISE_HOSTED_AGENT
            guard l.agentHostStopped else{failSmoke(65)}
#endif
            print("PASS: installed Paradise launcher opened actual Blood canvas and explicit fixed terminal route, reaped children, no implicit terminal or local-node start.")
#if PARADISE_INLINE_CANVAS
            print("PASS: primary same-process AppKit Canvas surface stayed attached to the primary shell and received a board snapshot through the separate native host.")
#endif
#if PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT
            print("PASS: explicit local Community and optional disconnected Agent surfaces mount, switch and close in the primary shell; no social or agent child window was launched.")
#endif
        }else{
#if PARADISE_INLINE_CANVAS
            // Starting the local Canvas is account-free and does not connect a
            // provider, network, terminal or external agent.
            l.openWorkspace()
#endif
            app.run()
        }
    }
}
