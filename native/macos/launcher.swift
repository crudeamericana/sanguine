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
final class Launcher:NSObject,NSWindowDelegate,NSApplicationDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:820,height:730),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let wordmark=NSTextField(labelWithString:"PARADISE")
    let tagline=NSTextField(labelWithString:"written in blood.")
    let signature=NSColor(srgbRed:140.0/255,green:29.0/255,blue:44.0/255,alpha:1)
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
    let node=NSButton(title:"Local node settings",target:nil,action:nil)
    let code=NSButton(title:"Coding preview",target:nil,action:nil)
    let cleanup=NSButton(title:"Cleanup preview",target:nil,action:nil)
    let workspaceNav=NSButton(title:"Canvas",target:nil,action:nil)
    let agentNav=NSButton(title:"Agent",target:nil,action:nil)
    let communityNav=NSButton(title:"Community",target:nil,action:nil)
    let settingsDisclosure=NSButton(title:"Settings & help",target:nil,action:nil)
    let developerDisclosure=NSButton(title:"Developer tools",target:nil,action:nil)
    let pageHost=NSStackView()
    var pages:[LauncherArea:NSView]=[:]
    var settingsPage:NSView?,developerPage:NSView?
    var pageWidths:[NSLayoutConstraint]=[]
    var area:LauncherArea = .workspace
    var settingsOpen=false,developerOpen=false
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
        if let existing=children["workspace tools"],existing.isRunning{
            _=NSRunningApplication(processIdentifier:existing.processIdentifier)?.activate(options:[.activateIgnoringOtherApps])
            if let pipe=toolsRoute,!boundedWrite(Data("remix\n".utf8),to:pipe){try? pipe.fileHandleForWriting.close();toolsRoute=nil}
            status.stringValue="Canvas editor open. Review your private draft.";return
        }
        openTools("remix")
    }
    init(root:URL,resources:URL)throws{
        self.root=root;self.resources=resources
        super.init()
        try privateDir(root)
        try privateDir(root.appendingPathComponent("workspace"))
        window.title="Paradise";window.isReleasedWhenClosed=false;window.delegate=self
        wordmark.font = .systemFont(ofSize:30,weight:.semibold);wordmark.textColor = .white
        tagline.textColor = .white
        let brand=NSStackView(views:[wordmark,tagline]);brand.orientation = .vertical;brand.alignment = .leading;brand.spacing=3
        brand.edgeInsets=NSEdgeInsets(top:12,left:14,bottom:12,right:14);brand.wantsLayer=true;brand.layer?.backgroundColor=signature.cgColor
        brand.layer?.cornerRadius=12
        for (b,a) in [(workspace,#selector(openWorkspace)),(sample,#selector(installSample)),(manual,#selector(openManual)),(companion,#selector(openCompanion)),(localAgent,#selector(openLocalAgent)),(phase3,#selector(openPhase3)),(socialLocal,#selector(openSocialLocal)),(recall,#selector(openRecall)),(node,#selector(openNode)),(code,#selector(openCode)),(cleanup,#selector(openCleanup)),(repos,#selector(openRepos)),(rooms,#selector(openRooms)),(browser,#selector(openBrowser)),(terminal,#selector(openTerminal)),(media,#selector(openMedia)),(appearance,#selector(openAppearance)),(startCanvas,#selector(openWorkspace)),(startTemplate,#selector(openTemplates)),(startAgent,#selector(openLocalAgent))] {b.target=self;b.action=a}
        // Navigation changes visible controls only. Opening a child always requires its own button.
        let primaryNavigation=[workspaceNav,agentNav,communityNav]
        for (index,button) in primaryNavigation.enumerated(){
            button.tag=index;button.setButtonType(.toggle);button.bezelStyle = .rounded
            button.target=self;button.action=#selector(selectArea(_:));button.setAccessibilityLabel(button.title)
            button.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive=true
        }
        for (button,action) in [(settingsDisclosure,#selector(toggleSettings)),(developerDisclosure,#selector(toggleDeveloper))]{
            button.setButtonType(.toggle);button.bezelStyle = .rounded;button.target=self;button.action=action
            button.setAccessibilityLabel(button.title);button.heightAnchor.constraint(greaterThanOrEqualToConstant:36).isActive=true
        }
        terminal.toolTip="Open Terminal. No shell starts until you choose Start Shell."
        func page(_ title:String,_ hint:String,_ buttons:[NSButton],primary:Bool=false)->NSStackView{
            let heading=NSTextField(labelWithString:title);heading.font = .systemFont(ofSize:24,weight:.semibold)
            let explanation=NSTextField(wrappingLabelWithString:hint);explanation.font = .systemFont(ofSize:14);explanation.textColor = .secondaryLabelColor
            let v=NSStackView(views:([heading as NSView,explanation as NSView]+buttons.map{$0 as NSView}))
            v.orientation = .vertical;v.alignment = .leading;v.spacing=10
            v.edgeInsets=NSEdgeInsets(top:14,left:14,bottom:14,right:14)
            v.wantsLayer=true;v.layer?.cornerRadius=12;v.layer?.borderWidth=1;v.layer?.borderColor=NSColor.separatorColor.cgColor
            explanation.widthAnchor.constraint(equalTo:v.widthAnchor,constant:-28).isActive=true
            for (index,button) in buttons.enumerated(){
                button.bezelStyle = .rounded;button.setAccessibilityLabel(button.title)
                button.widthAnchor.constraint(equalTo:v.widthAnchor,constant:-28).isActive=true
                button.heightAnchor.constraint(greaterThanOrEqualToConstant:(primary && index==0) ? 48:36).isActive=true
            }
            return v
        }
        pages[.workspace]=page("Canvas","Make this space your own. Your work stays private until you share it.",[startCanvas,startTemplate,phase3,browser,media,terminal],primary:true)
        pages[.agent]=page("Agent","Use AI you already have, or get started without it. Connecting is optional.",[startAgent,recall],primary:true)
        pages[.community]=page("Community","See what people are making. Join in whenever you're ready.",[socialLocal,repos,rooms,appearance],primary:true)
        settingsPage=page("Settings & help","Manage your local node or read the Blood guide offline.",[node,manual])
        developerPage=page("Developer tools","Try local developer tools. Nothing runs until you open it.",[sample,companion,code,cleanup])
        let rail=NSStackView(views:[brand,workspaceNav,communityNav,agentNav,NSBox(),settingsDisclosure,developerDisclosure])
        rail.orientation = .vertical;rail.alignment = .leading;rail.spacing=10
        rail.widthAnchor.constraint(equalToConstant:190).isActive=true
        for view in rail.arrangedSubviews{view.widthAnchor.constraint(equalTo:rail.widthAnchor).isActive=true}
        if let separator=rail.arrangedSubviews[4] as? NSBox{separator.boxType = .separator}
        pageHost.orientation = .vertical;pageHost.alignment = .leading;pageHost.spacing=14
        let columns=NSStackView(views:[rail,pageHost]);columns.orientation = .horizontal;columns.alignment = .top;columns.spacing=20
        let stack=NSStackView(views:[columns,status]);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=14
        stack.edgeInsets=NSEdgeInsets(top:20,left:20,bottom:20,right:20)
        let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.drawsBackground=false
        let content=NSView();content.addSubview(stack);stack.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:content.leadingAnchor),stack.trailingAnchor.constraint(equalTo:content.trailingAnchor),stack.topAnchor.constraint(equalTo:content.topAnchor),stack.bottomAnchor.constraint(equalTo:content.bottomAnchor)])
        scroll.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;content.widthAnchor.constraint(equalTo:scroll.contentView.widthAnchor).isActive=true
        columns.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-40).isActive=true
        pageHost.widthAnchor.constraint(equalTo:columns.widthAnchor,constant:-210).isActive=true
        status.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-40).isActive=true
        window.contentView=scroll;window.minSize=NSSize(width:720,height:500);window.center()
        renderNavigation()
        sample.isEnabled = !FileManager.default.fileExists(atPath:root.appendingPathComponent("workspace/approved-widget.txt").path)
    }
    @objc func selectArea(_ sender:NSButton){guard let next=LauncherArea(rawValue:sender.tag) else{return};area=next;renderNavigation()}
    @objc func toggleSettings(){settingsOpen.toggle();renderNavigation()}
    @objc func toggleDeveloper(){developerOpen.toggle();renderNavigation()}
    func renderNavigation(){
        // Reattach a single selected page plus any explicitly disclosed secondary panels.
        NSLayoutConstraint.deactivate(pageWidths);pageWidths.removeAll()
        for view in pageHost.arrangedSubviews{pageHost.removeArrangedSubview(view);view.removeFromSuperview()}
        var visible:[NSView]=[]
        if let selected=pages[area]{visible.append(selected)}
        if settingsOpen,let settings=settingsPage{visible.append(settings)}
        if developerOpen,let developer=developerPage{visible.append(developer)}
        for view in visible{
            pageHost.addArrangedSubview(view)
            let width=view.widthAnchor.constraint(equalTo:pageHost.widthAnchor);width.isActive=true;pageWidths.append(width)
        }
        for button in [workspaceNav,agentNav,communityNav]{button.state=button.tag==area.rawValue ? .on:.off}
        settingsDisclosure.state=settingsOpen ? .on:.off;developerDisclosure.state=developerOpen ? .on:.off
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
    @objc func openWorkspace(){child("workspace",bin("blood-canvas"),[],cwd:root.appendingPathComponent("workspace"))}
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
        let p=process(bin("node"),[resource("native/macos/prepare-projection.mjs"),root.appendingPathComponent("app-store").path,resource("sample-package"),root.appendingPathComponent("workspace").path],cwd:root)
        do{try p.run();operation=p;DispatchQueue.global().async{p.waitUntilExit();DispatchQueue.main.async{self.operation=nil;self.busy=false;guard !self.shuttingDown else{return};self.lastOK=p.terminationStatus==0;self.status.stringValue=self.lastOK ? "Sample approved and installed" : "Sample installation refused";self.sample.isEnabled = !self.lastOK}}}
        catch{busy=false;sample.isEnabled=true;status.stringValue="Sample installation refused"}
    }
    @objc func openManual(){
        let p=resources.appendingPathComponent("vendor/blood/0.0.23/docs/guide/README.md")
        do{
            let text=try String(contentsOf:p,encoding:.utf8)
            let alert=NSAlert();alert.messageText="Blood guide";alert.informativeText=String(text.prefix(1600))+"\n\nComplete manual: bundled vendor/blood/0.0.23."
            alert.addButton(withTitle:"Open guide folder");alert.addButton(withTitle:"Close")
            if alert.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(resources.appendingPathComponent("vendor/blood/0.0.23")) }
        }catch{status.stringValue="Couldn't open the Blood guide."}
    }
    @objc func openCompanion(){child("companion",bin("companion"),["--local-demo",bin("node").path,resource("packages/agent-host/demo-bridge.mjs")],cwd:root)}
    @objc func openLocalAgent(){let d=root.appendingPathComponent("agent-plan");do{try privateDir(d);child("local agent",bin("companion"),["--local-agent",bin("node").path,resource("packages/agent-host/local-bridge.mjs"),bin("chatgpt-credential").path,d.resolvingSymlinksInPath().path],cwd:root)}catch{status.stringValue="AI connections unavailable"}}
    @objc func openPhase3(){openTools("catalog")}
    @objc func openTemplates(){openTools("templates")}
    @objc func openBrowser(){openTools("browser")}
    @objc func openMedia(){openTools("media")}
    func openTools(_ route:String){
        let d=root.appendingPathComponent("phase3-tools")
        do{try privateDir(d);child("workspace tools",bin("phase3-tools"),[bin("node").path,resource("packages/phase3-host/native-bridge.mjs"),d.path,root.appendingPathComponent("app-store").path,root.appendingPathComponent("workspace").path,route],cwd:root)}
        catch{status.stringValue="Workspace tools unavailable"}
    }
    @objc func openSocialLocal(){openSocial("feed")}
    @objc func openRepos(){openSocial("repositories")}
    @objc func openRooms(){openSocial("rooms")}
    @objc func openAppearance(){openSocial("profile")}
    func openSocial(_ route:String){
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
            child("local social workspace",bin("social-local"),[bin("node").path,resource("packages/social-network/native-local-bridge.mjs"),owner+"/local-social",route,owner+"/app-store"],cwd:root)
        }catch{status.stringValue="Local social workspace unavailable"}
    }
    @objc func openRecall(){
        let d=root.appendingPathComponent("recall")
        do{try privateDir(d);child("private recall",bin("companion"),["--private-recall",bin("node").path,resource("packages/recall/native-bridge.mjs"),d.path],cwd:root)}
        catch{status.stringValue="Private recall unavailable"}
    }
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
        let running=Array(children.values)+(operation.map{[$0]} ?? [])
        for p in running where p.isRunning{p.terminate()}
        // Terminal performs bounded child-group shutdown on SIGTERM. Give it
        // that window; no new helper can open from an asynchronous callback.
        let until=Date().addingTimeInterval(3)
        while Date()<until && running.contains(where:{$0.isRunning}){Thread.sleep(forTimeInterval:0.025)}
    }
    func applicationWillTerminate(_ notification:Notification){shutdown()}
    func windowShouldClose(_ sender:NSWindow)->Bool{shutdown();NSApp.terminate(nil);return false}
}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let args=Array(CommandLine.arguments.dropFirst()),smoke=args.count==2 && args[0]=="--package-smoke"
guard args.isEmpty || smoke,let resources=Bundle.main.resourceURL else{exit(2)}
let root:URL
if smoke{root=URL(fileURLWithPath:args[1],isDirectory:true)}
else{guard let d=try? FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true) else{exit(2)};root=d.appendingPathComponent("Sanguine")}
let l:Launcher
do{l=try Launcher(root:root,resources:resources)}catch{exit(3)}
app.delegate=l
defer{l.shutdown()}
l.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
if smoke{
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:30);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard l.children.isEmpty,l.window.isVisible,l.window.title=="Paradise",l.wordmark.stringValue=="PARADISE",l.tagline.stringValue=="written in blood." else{exit(4)}
    guard l.startCanvas.title=="Open Canvas",l.startTemplate.title=="Choose a template",l.startAgent.title=="Connect your AI",l.workspace.title=="Canvas",l.localAgent.title=="AI chat & connections",l.socialLocal.title=="Feed & people",l.repos.title=="Repositories",l.browser.title=="Browser",l.terminal.title=="Sanguine Terminal",l.media.title=="Media",l.rooms.title=="Rooms" else{exit(8)}
    guard l.area == .workspace,l.workspaceNav.state == .on,!l.settingsOpen,!l.developerOpen,l.pageHost.arrangedSubviews.count==1 else{exit(39)}
    l.agentNav.performClick(nil);guard l.area == .agent,l.agentNav.state == .on,l.children.isEmpty else{exit(40)}
    l.communityNav.performClick(nil);guard l.area == .community,l.communityNav.state == .on,l.children.isEmpty else{exit(41)}
    l.workspaceNav.performClick(nil);guard l.area == .workspace,l.children.isEmpty else{exit(42)}
    l.settingsDisclosure.performClick(nil);guard l.settingsOpen,l.pageHost.arrangedSubviews.count==2,l.children.isEmpty else{exit(43)}
    l.settingsDisclosure.performClick(nil);guard !l.settingsOpen,l.pageHost.arrangedSubviews.count==1 else{exit(44)}
    let projection=root.appendingPathComponent("workspace/approved-widget.txt")
    if l.sample.isEnabled{
        l.developerDisclosure.performClick(nil);guard l.developerOpen,l.pageHost.arrangedSubviews.count==2,l.children.isEmpty else{exit(45)}
        l.sample.performClick(nil);guard wait({l.lastOK && !l.busy}) else{exit(5)}
        l.developerDisclosure.performClick(nil);guard !l.developerOpen else{exit(46)}
    }
    guard (try? String(contentsOf:projection,encoding:.utf8))=="Sample checklist: 3/4 ready" else{exit(6)}
    l.startCanvas.performClick(nil);guard wait({l.children["workspace"]?.isRunning == true}) else{exit(7)}
    guard l.children["Sanguine Terminal"]==nil,l.children["local node settings"]==nil else{exit(36)}
    l.terminal.performClick(nil);guard wait({l.children["Sanguine Terminal"]?.isRunning == true}) else{exit(37)}
    guard let ownerPath=canonicalPath(root.path),let resourcePath=canonicalPath(resources.path) else{exit(38)}
    let terminalPath=ownerPath+"/terminal",cliPath=resourcePath+"/bin/paradise"
    let terminalRoot=URL(fileURLWithPath:terminalPath,isDirectory:true)
    guard let terminalProcess=l.children["Sanguine Terminal"],terminalProcess.arguments==[terminalPath,cliPath],
          terminalProcess.currentDirectoryURL.flatMap({canonicalPath($0.path)})==terminalPath,
          terminalProcess.environment?["HOME"]==terminalPath,
          terminalProcess.environment?["PARADISE_HOME"]==ownerPath,
          Set(terminalProcess.environment?.keys.map{$0} ?? [])==Set(["PATH","HOME","BLOOD_OFFLINE","BLOOD_TOOLCHAIN_AUTO","PYTHONNOUSERSITE","PARADISE_HOME"]),
          l.children["local node settings"]==nil else{exit(38)}
    // Verify the same packaged terminal actually creates its stopped native window,
    // not merely that Process.isRunning was true before startup guards executed.
    guard let terminalExecutable=terminalProcess.executableURL else{exit(47)}
    let probe=l.process(terminalExecutable,["--window-smoke",terminalPath,cliPath],cwd:terminalRoot)
    probe.standardError=FileHandle.standardError;probe.standardOutput=FileHandle.standardOutput
    do{try probe.run();probe.waitUntilExit()}catch{exit(47)}
    guard probe.terminationStatus==0,terminalProcess.isRunning else{exit(48)}
    l.shutdown();guard l.children.values.allSatisfy({!$0.isRunning}) else{exit(49)}
    print("PASS: installed Paradise launcher opened actual Blood canvas and explicit fixed terminal route, reaped children, no implicit terminal or local-node start.")
}else{app.run()}
