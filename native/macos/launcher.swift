import AppKit
import Foundation
import Darwin

final class Launcher:NSObject,NSWindowDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:510,height:500),styleMask:[.titled,.closable,.miniaturizable],backing:.buffered,defer:false)
    let wordmark=NSTextField(labelWithString:"PARADISE")
    let tagline=NSTextField(labelWithString:"written in blood.")
    let signature=NSColor(srgbRed:140.0/255,green:29.0/255,blue:44.0/255,alpha:1)
    let status=NSTextField(wrappingLabelWithString:"Local workspace. Network off until you explicitly start it.")
    let workspace=NSButton(title:"Open workspace",target:nil,action:nil)
    let sample=NSButton(title:"Approve and install sample widget",target:nil,action:nil)
    let manual=NSButton(title:"Read bundled Blood manual",target:nil,action:nil)
    let companion=NSButton(title:"Open companion (local demo)",target:nil,action:nil)
    let localAgent=NSButton(title:"Connect installed local agent",target:nil,action:nil)
    let phase3=NSButton(title:"Open community, media & browser tools",target:nil,action:nil)
    let socialLocal=NSButton(title:"Open local social workspace",target:nil,action:nil)
    let recall=NSButton(title:"Open private recall",target:nil,action:nil)
    let node=NSButton(title:"Local node settings (isolated)",target:nil,action:nil)
    let code=NSButton(title:"Coding demo (local toolchain)",target:nil,action:nil)
    let cleanup=NSButton(title:"Cleanup demo (local toolchain)",target:nil,action:nil)
    let root:URL, resources:URL
    var children:[String:Process]=[:]
    var busy=false,lastOK=false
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
        brand.layer?.cornerRadius=8
        let explanation=NSTextField(wrappingLabelWithString:"Internal local beta. The workspace is yours. Agent and coding demos are clearly labeled; no public network or cloud provider is connected.")
        for (b,a) in [(workspace,#selector(openWorkspace)),(sample,#selector(installSample)),(manual,#selector(openManual)),(companion,#selector(openCompanion)),(localAgent,#selector(openLocalAgent)),(phase3,#selector(openPhase3)),(socialLocal,#selector(openSocialLocal)),(recall,#selector(openRecall)),(node,#selector(openNode)),(code,#selector(openCode)),(cleanup,#selector(openCleanup))] {b.target=self;b.action=a}
        let stack=NSStackView(views:[brand,explanation,workspace,sample,manual,companion,localAgent,phase3,socialLocal,recall,node,code,cleanup,status]);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=10
        stack.edgeInsets=NSEdgeInsets(top:20,left:20,bottom:20,right:20);window.contentView=stack;window.center()
        sample.isEnabled = !FileManager.default.fileExists(atPath:root.appendingPathComponent("workspace/approved-widget.txt").path)
    }
    func privateDir(_ url:URL)throws{
        let fm=FileManager.default
        if !fm.fileExists(atPath:url.path){try fm.createDirectory(at:url,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])}
        let a=try fm.attributesOfItem(atPath:url.path)
        guard a[.type] as? FileAttributeType == .typeDirectory,
              (((a[.posixPermissions] as? NSNumber)?.intValue ?? -1) & 0o077) == 0,
              a[.ownerAccountID] as? NSNumber == NSNumber(value:getuid()) else{throw NSError(domain:"Sanguine",code:1)}
        try fm.setAttributes([.posixPermissions:0o700],ofItemAtPath:url.path)
    }
    func bin(_ n:String)->URL{resources.appendingPathComponent("bin/"+n)}
    func resource(_ n:String)->String{resources.appendingPathComponent(n).path}
    func process(_ executable:URL,_ args:[String],cwd:URL)->Process{
        let p=Process();p.executableURL=executable;p.arguments=args;p.currentDirectoryURL=cwd
        p.environment=["PATH":"/usr/bin:/bin","HOME":root.path,"BLOOD_OFFLINE":"1","BLOOD_TOOLCHAIN_AUTO":"0","PYTHONNOUSERSITE":"1"]
        p.standardInput=FileHandle.nullDevice;p.standardOutput=FileHandle.nullDevice;p.standardError=FileHandle.nullDevice
        return p
    }
    func child(_ id:String,_ executable:URL,_ args:[String],cwd:URL){
        if children[id]?.isRunning == true {status.stringValue="Already open";return}
        do{let p=process(executable,args,cwd:cwd);try p.run();children[id]=p;status.stringValue="Opened "+id}
        catch{status.stringValue="Unable to open "+id}
    }
    @objc func openWorkspace(){child("workspace",bin("blood-canvas"),[],cwd:root.appendingPathComponent("workspace"))}
    @objc func installSample(){
        guard !busy,sample.isEnabled else{return};busy=true;lastOK=false;sample.isEnabled=false
        let p=process(bin("node"),[resource("native/macos/prepare-projection.mjs"),root.appendingPathComponent("app-store").path,resource("sample-package"),root.appendingPathComponent("workspace").path],cwd:root)
        do{try p.run();DispatchQueue.global().async{p.waitUntilExit();DispatchQueue.main.async{self.busy=false;self.lastOK=p.terminationStatus==0;self.status.stringValue=self.lastOK ? "Sample approved and installed" : "Sample installation refused";self.sample.isEnabled = !self.lastOK}}}
        catch{busy=false;sample.isEnabled=true;status.stringValue="Sample installation refused"}
    }
    @objc func openManual(){
        let p=resources.appendingPathComponent("vendor/blood/0.0.23/docs/guide/README.md")
        do{
            let text=try String(contentsOf:p,encoding:.utf8)
            let alert=NSAlert();alert.messageText="Bundled Blood guide";alert.informativeText=String(text.prefix(1600))+"\n\nComplete manual: bundled vendor/blood/0.0.23."
            alert.addButton(withTitle:"Open full local manual");alert.addButton(withTitle:"Close")
            if alert.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(resources.appendingPathComponent("vendor/blood/0.0.23")) }
        }catch{status.stringValue="Bundled manual unavailable"}
    }
    @objc func openCompanion(){child("companion",bin("companion"),["--local-demo",bin("node").path,resource("packages/agent-host/demo-bridge.mjs")],cwd:root)}
    @objc func openLocalAgent(){child("local agent",bin("companion"),["--local-agent",bin("node").path,resource("packages/agent-host/local-bridge.mjs")],cwd:root)}
    @objc func openPhase3(){
        let d=root.appendingPathComponent("phase3-tools")
        do{try privateDir(d);child("workspace tools",bin("phase3-tools"),[bin("node").path,resource("packages/phase3-host/native-bridge.mjs"),d.path,root.appendingPathComponent("app-store").path,root.appendingPathComponent("workspace").path],cwd:root)}
        catch{status.stringValue="Workspace tools unavailable"}
    }
    @objc func openSocialLocal(){
        let d=root.appendingPathComponent("local-social")
        do{try privateDir(d);child("local social workspace",bin("social-local"),[bin("node").path,resource("packages/social-network/native-local-bridge.mjs"),d.resolvingSymlinksInPath().path],cwd:root)}catch{status.stringValue="Local social workspace unavailable"}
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
        if busy||children["local node settings"]?.isRunning == true{return}
        let d=root.appendingPathComponent("node")
        do{
            try privateDir(d);busy=true;status.stringValue="Preparing isolated settings…"
            let p=process(bin("node"),[resource("native/macos/bootstrap-local.mjs"),d.path],cwd:root)
            let out=Pipe();p.standardOutput=out
            try p.run()
            DispatchQueue.global().async{
                let data=out.fileHandleForReading.readDataToEndOfFile();p.waitUntilExit()
                DispatchQueue.main.async{
                    self.busy=false
                    guard p.terminationStatus==0,data.count<4096,
                          let j=try? JSONSerialization.jsonObject(with:data) as? [String:Int],
                          let ws=j["ws"],let port=j["port"] else{self.status.stringValue="Node settings unavailable";return}
                    self.child("local node settings",self.bin("node-control"),[self.resource("python/bin/python3"),self.resource("scripts/native_node_control.py"),self.bin("freenet").path,d.path,String(ws),String(port)],cwd:self.root)
                }
            }
        }catch{busy=false;status.stringValue="Node settings unavailable"}
    }
    func shutdown(){for p in children.values where p.isRunning{p.terminate()}}
    func windowShouldClose(_ sender:NSWindow)->Bool{shutdown();NSApp.terminate(nil);return false}
}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let args=Array(CommandLine.arguments.dropFirst()),smoke=args.count==2 && args[0]=="--package-smoke"
guard args.isEmpty || smoke,let resources=Bundle.main.resourceURL else{exit(2)}
let root:URL
if smoke{root=URL(fileURLWithPath:args[1],isDirectory:true)}
else{guard let d=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first else{exit(2)};root=d.appendingPathComponent("Sanguine")}
let l:Launcher
do{l=try Launcher(root:root,resources:resources)}catch{exit(3)}
defer{l.shutdown()}
l.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
if smoke{
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:30);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard l.children.isEmpty,l.window.isVisible,l.window.title=="Paradise",l.wordmark.stringValue=="PARADISE",l.tagline.stringValue=="written in blood." else{exit(4)}
    let projection=root.appendingPathComponent("workspace/approved-widget.txt")
    if l.sample.isEnabled{
        l.sample.performClick(nil);guard wait({l.lastOK && !l.busy}) else{exit(5)}
    }
    guard (try? String(contentsOf:projection,encoding:.utf8))=="Sample checklist: 3/4 ready" else{exit(6)}
    l.workspace.performClick(nil);guard wait({l.children["workspace"]?.isRunning == true}) else{exit(7)}
    print("PASS: installed Paradise launcher opened actual Blood canvas, exact approved sample projection, no implicit local-node start.")
}else{app.run()}
