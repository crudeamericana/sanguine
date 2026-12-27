import AppKit
import AVKit
import AVFoundation
import Foundation
import Darwin

func canonicalPath(_ path:String)->String? {
    guard let p=realpath(path,nil) else{return nil};defer{free(p)};return String(cString:p)
}

struct InstalledTool:Decodable {let id:String;let version:String}
struct ToolReply:Decodable { let ok:Bool;let text:String;let count:Int;let reviewTicket:String?;let reviewDigest:String?;let runtimeId:String?;let approvalNonce:String?;let installedId:String?;let items:[InstalledTool]? }
final class ToolBridge {
    let child=Process(),input=Pipe(),output=Pipe()
    let queue=DispatchQueue(label:"paradise.workspace.tools")
    init(node:String,script:String,root:String,appStore:String,workspace:String,diagnostic:Bool=false)throws{
        child.executableURL=URL(fileURLWithPath:node)
        child.arguments=[script,root,appStore,workspace];child.environment=["PATH":"/usr/bin:/bin"]
        child.standardInput=input;child.standardOutput=output;child.standardError=diagnostic ? FileHandle.standardError : FileHandle.nullDevice
        try child.run()
    }
    func request(_ m:[String:Any],done:@escaping(ToolReply?)->Void){
        queue.async {
            let r:ToolReply?=try? {
                let data=try JSONSerialization.data(withJSONObject:m)
                guard data.count<=12000,self.child.isRunning else{throw NSError(domain:"Paradise",code:1)}
                try self.input.fileHandleForWriting.write(contentsOf:data+Data([10]))
                var b=Data()
                while b.count<50000{
                    guard let x=try self.output.fileHandleForReading.read(upToCount:1),!x.isEmpty else{throw NSError(domain:"Paradise",code:2)}
                    if x.first==10{return try JSONDecoder().decode(ToolReply.self,from:b)};b.append(x)
                }
                throw NSError(domain:"Paradise",code:3)
            }()
            DispatchQueue.main.async{done(r)}
        }
    }
    func close(){try? input.fileHandleForWriting.close()}
    deinit{close()}
}
final class ToolPanel:NSObject,NSWindowDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:680,height:640),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let player=AVPlayerView()
    let status=NSTextField(wrappingLabelWithString:"Local tools · no public sharing or automatic downloads")
    let output=NSTextView()
    let search=NSTextField(),forkID=NSTextField(),forkTitle=NSTextField()
    let catalog=NSButton(title:"Import Blood Watch snapshot",target:nil,action:nil)
    let find=NSButton(title:"Search catalog",target:nil,action:nil)
    let inspect=NSButton(title:"Inspect signed publication",target:nil,action:nil)
    let install=NSButton(title:"Approve local install",target:nil,action:nil)
    let installed=NSPopUpButton(),listInstalled=NSButton(title:"List installed",target:nil,action:nil)
    let project=NSButton(title:"Show on canvas",target:nil,action:nil)
    let restoreSample=NSButton(title:"Restore sample on canvas",target:nil,action:nil)
    let rollback=NSButton(title:"Restore reviewed version",target:nil,action:nil)
    let fork=NSButton(title:"Save unsigned fork draft",target:nil,action:nil)
    let media=NSButton(title:"Import owned video",target:nil,action:nil)
    let reopen=NSButton(title:"Reopen retained video",target:nil,action:nil)
    let remove=NSButton(title:"Remove local cached video",target:nil,action:nil)
    let browser=NSButton(title:"Start isolated browser preview",target:nil,action:nil)
    let read=NSButton(title:"Read preview",target:nil,action:nil)
    let details=NSButton(title:"Open preview details",target:nil,action:nil)
    let stop=NSButton(title:"Stop browser",target:nil,action:nil)
    let bridge:ToolBridge,root:URL
    var busy=false,hasCatalog=false,hasPublication=false,hasVideo=false,hasBrowser=false,closing=false
    var last:ToolReply?,publicationReview:ToolReply?,installedId:String?
    init(bridge:ToolBridge,root:URL){
        self.bridge=bridge;self.root=root;super.init()
        window.title="Paradise · Workspace tools";window.delegate=self
        search.placeholderString="Find community tools";forkID.placeholderString="New fork ID";forkTitle.placeholderString="Fork title"
        for (b,a) in [(catalog,#selector(importCatalog)),(find,#selector(searchCatalog)),(inspect,#selector(inspectPublication)),(install,#selector(installPublication)),(rollback,#selector(rollbackPublication)),(project,#selector(projectWidget)),(listInstalled,#selector(refreshInstalled)),(restoreSample,#selector(clearProjection)),(fork,#selector(forkPublication)),(media,#selector(importMedia)),(reopen,#selector(reopenMedia)),(remove,#selector(removeMedia)),(browser,#selector(startBrowser)),(read,#selector(readBrowser)),(details,#selector(openDetails)),(stop,#selector(stopBrowser))]{b.target=self;b.action=a}
        output.isEditable=false;output.isSelectable=true
        let scroll=NSScrollView();scroll.documentView=output;scroll.hasVerticalScroller=true;scroll.heightAnchor.constraint(equalToConstant:155).isActive=true;scroll.widthAnchor.constraint(greaterThanOrEqualToConstant:610).isActive=true
        player.controlsStyle = .inline;player.heightAnchor.constraint(equalToConstant:170).isActive=true;player.widthAnchor.constraint(greaterThanOrEqualToConstant:610).isActive=true
        func line(_ views:[NSView])->NSStackView{let s=NSStackView(views:views);s.orientation = .horizontal;s.spacing=8;return s}
        let stack=NSStackView(views:[NSTextField(labelWithString:"BLOOD WATCH · DISCOVERY ONLY"),line([catalog,search,find]),line([inspect,install,rollback]),line([listInstalled,installed,project,restoreSample]),line([forkID,forkTitle,fork]),scroll,NSTextField(labelWithString:"LOCAL MEDIA · NO SHARING"),line([media,reopen,remove]),player,NSTextField(labelWithString:"BROWSER · LOCAL PREVIEW ONLY"),line([browser,read,details,stop]),status])
        stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=8;stack.edgeInsets=NSEdgeInsets(top:12,left:16,bottom:12,right:16)
        window.contentView=stack;window.center();refresh()
    }
    func refresh(){
        catalog.isEnabled = !busy;find.isEnabled = !busy && hasCatalog;search.isEnabled=find.isEnabled
        inspect.isEnabled = !busy;install.isEnabled = !busy && hasPublication;rollback.isEnabled=install.isEnabled;listInstalled.isEnabled = !busy;installed.isEnabled = !busy;project.isEnabled = !busy && (installed.numberOfItems>0 || installedId != nil);restoreSample.isEnabled = !busy;fork.isEnabled=install.isEnabled;forkID.isEnabled=fork.isEnabled;forkTitle.isEnabled=fork.isEnabled
        media.isEnabled = !busy && !hasVideo;reopen.isEnabled = !busy && hasVideo;remove.isEnabled = !busy && hasVideo
        browser.isEnabled = !busy && !hasBrowser;read.isEnabled = !busy && hasBrowser;details.isEnabled=read.isEnabled;stop.isEnabled=read.isEnabled
    }
    func request(_ m:[String:Any],done:@escaping(ToolReply)->Void={_ in}){
        guard !busy && !closing else{return};busy=true;last=nil;refresh()
        var request=m;request["approved"]=true
        bridge.request(request){r in
            self.busy=false;self.last=r
            if !self.closing{
                self.status.stringValue=r?.ok == true ? "Local action completed" : (r?.text ?? "Local workspace unavailable")
                if let r=r{done(r)};self.refresh()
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
    func publicationPath(_ path:String){hasPublication=false;publicationReview=nil;request(["kind":"publication-inspect","path":path]){r in self.hasPublication=r.ok && r.reviewTicket != nil && r.reviewDigest != nil;self.publicationReview=self.hasPublication ? r:nil;self.output.string=r.text}}
    @objc func inspectPublication(){if let path=choose(){publicationPath(path)}}
    func publicationAction(_ kind:String,extra:[String:Any]=[:]){guard let r=publicationReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return};var m=extra;m["kind"]=kind;m["licenseReviewed"]=true;m["reviewTicket"]=ticket;m["reviewDigest"]=digest;hasPublication=false;publicationReview=nil;request(m){reply in self.output.string=reply.text;if let id=reply.installedId{self.installedId=id}}}
    func confirmedInstall(){publicationAction("publication-install")}
    @objc func installPublication(){if confirm("Install this exact local declaration?","Review the signature, attribution, license and capabilities displayed above. No code runs; resource-bearing imports are refused."){confirmedInstall()}}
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
    @objc func removeMedia(){if confirm("Remove local cache?","Your selected original file remains unchanged."){player.player?.pause();player.player=nil;request(["kind":"media-remove"]){r in if r.ok{self.hasVideo=false}}}}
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
    func windowWillClose(_ n:Notification){closing=true;player.player?.pause();bridge.close();NSApp.terminate(nil)}
}
let args=Array(CommandLine.arguments.dropFirst()),smoke=args.count==9 && args[0]=="--smoke"
let a=smoke ? Array(args.dropFirst()) : args
guard a.count==5 || (smoke && a.count==8) else{exit(2)}
guard let rawRoot=canonicalPath(a[2]),(try? FileManager.default.attributesOfItem(atPath:a[2])[.type] as? FileAttributeType) == .typeDirectory else{exit(2)}
let root=URL(fileURLWithPath:rawRoot)
guard let bridge=try? ToolBridge(node:a[0],script:a[1],root:rawRoot,appStore:a[3],workspace:a[4],diagnostic:smoke) else{exit(2)}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let panel=ToolPanel(bridge:bridge,root:root);panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
if smoke {
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:15);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard !panel.find.isEnabled,!panel.install.isEnabled,!panel.remove.isEnabled else{exit(3)}
    panel.catalogPath(a[5]);guard wait({!panel.busy}),panel.hasCatalog,panel.find.isEnabled else{print("FAIL synthetic catalog: "+(panel.last?.text ?? "bridge response missing"));exit(4)}
    print("PASS: native synthetic catalog import.")
    panel.search.stringValue="widget";panel.find.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("Synthetic") else{print("FAIL synthetic search: "+(panel.last?.text ?? "response missing"));exit(5)}
    panel.publicationPath(a[6]);guard wait({panel.hasPublication && !panel.busy}),panel.install.isEnabled else{print("FAIL synthetic publication inspection: "+(panel.last?.text ?? "response missing"));exit(6)}
    panel.confirmedInstall();guard wait({!panel.busy}),panel.output.string.contains("Synthetic approved widget"),panel.project.isEnabled else{print("FAIL synthetic publication install: "+(panel.last?.text ?? "response missing"));exit(7)}
    panel.project.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("Reopen workspace") else{exit(13)}
    panel.request(["kind":"publication-clear-projection"]){r in panel.output.string=r.text};guard wait({!panel.busy}),panel.output.string.contains("cleared") else{exit(14)}
    panel.mediaPath(a[7]);guard wait({panel.hasVideo && !panel.busy}),panel.remove.isEnabled else{print("FAIL synthetic media import: "+panel.status.stringValue+" "+(panel.last?.ok==false ? (panel.last?.text ?? "") : ""));exit(8)}
    guard wait({panel.player.player?.currentItem?.status == .readyToPlay}) else{print("FAIL synthetic AVPlayer: "+(panel.player.player?.currentItem?.error?.localizedDescription ?? "not ready"));exit(9)}
    panel.player.player?.pause();panel.player.player=nil
    panel.request(["kind":"media-remove"]){r in if r.ok{panel.hasVideo=false}}
    guard wait({!panel.busy && !panel.hasVideo}) else{exit(10)}
    panel.browser.performClick(nil);guard wait({!panel.busy}),panel.output.string.contains("not installed"),!panel.hasBrowser else{exit(11)}
    bridge.close();bridge.child.waitUntilExit()
    guard bridge.child.terminationStatus==0 else{exit(12)}
    print("PASS: native catalog import/search, reviewed local publication installation, AVPlayer ready, cache removal and unavailable browser fail-closed.")
}else{panel.request(["kind":"media-status"]){r in panel.hasVideo=r.ok && r.count==1};app.run()}

