import AppKit
import AVKit
import AVFoundation
import WebKit
import Foundation
import Darwin

func canonicalPath(_ path:String)->String? {
    guard let p=realpath(path,nil) else{return nil};defer{free(p)};return String(cString:p)
}

struct InstalledTool:Decodable {let id:String;let version:String}
struct StarterTemplate:Decodable {let id:String;let title:String;let description:String}
struct ToolReply:Decodable { let ok:Bool;let text:String;let count:Int;let reviewTicket:String?;let reviewDigest:String?;let runtimeId:String?;let approvalNonce:String?;let installedId:String?;let items:[InstalledTool]?;let appearance:String?;let templates:[StarterTemplate]?;let roomURL:String? }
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
// Built-in local preview. It never accepts URLs, opens a remote page, or runs page scripts.
// This is not the separately reviewed agent-controlled Chromium runtime.
final class LocalWebPreview:NSObject,WKNavigationDelegate,WKUIDelegate,NSWindowDelegate {
    let window=NSPanel(contentRect:NSRect(x:0,y:0,width:480,height:340),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let web:WKWebView
    let details=NSButton(title:"Open local details",target:nil,action:nil)
    let home=NSButton(title:"Home",target:nil,action:nil)
    let close=NSButton(title:"Close",target:nil,action:nil)
    var loaded=false,showingDetails=false
    init(){
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript=false
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        web=WKWebView(frame:.zero,configuration:config)
        super.init()
        web.navigationDelegate=self;web.uiDelegate=self
        window.title="Paradise · Offline web preview";window.delegate=self;window.isReleasedWhenClosed=false
        for (button,action) in [(home,#selector(showHome)),(details,#selector(showDetails)),(close,#selector(stop))]{button.target=self;button.action=action}
        let row=NSStackView(views:[home,details,close]);row.orientation = .horizontal;row.spacing=8
        let stack=NSStackView(views:[NSTextField(labelWithString:"Local example only · no websites or accounts"),row,web])
        stack.orientation = .vertical;stack.spacing=8;stack.edgeInsets=NSEdgeInsets(top:12,left:12,bottom:12,right:12)
        web.heightAnchor.constraint(greaterThanOrEqualToConstant:220).isActive=true
        web.widthAnchor.constraint(greaterThanOrEqualToConstant:420).isActive=true
        window.contentView=stack;window.center()
    }
    static func permits(_ url:URL?)->Bool {url?.absoluteString=="about:blank"}
    func render(detail:Bool){
        loaded=false;showingDetails=detail;web.stopLoading()
        let title=detail ? "Local workspace details" : "Paradise offline preview"
        let text=detail ? "Your tools remain local. This preview does not connect to a website." : "A small native web surface for local content."
        let html="<html><head><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><title>"+title+"</title><style>body{font:16px system-ui;margin:24px;background:#1C080E;color:#F6E7EB}h1{color:#F28B9D}</style></head><body><h1>"+title+"</h1><p>"+text+"</p></body></html>"
        web.loadHTMLString(html,baseURL:URL(string:"about:blank"))
    }
    @objc func showHome(){render(detail:false)}
    @objc func showDetails(){render(detail:true)}
    @objc func stop(){web.stopLoading();loaded=false;window.orderOut(nil)}
    func show(){window.makeKeyAndOrderFront(nil);showHome()}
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

final class ToolPanel:NSObject,NSWindowDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:680,height:640),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let player=AVPlayerView()
    let tabs=NSTabView()
    let status=NSTextField(wrappingLabelWithString:"Local tools · no public sharing or automatic downloads")
    let output=NSTextView()
    let search=NSTextField(),forkID=NSTextField(),forkTitle=NSTextField()
    let appearances=NSPopUpButton(),templates=NSPopUpButton(),templateID=NSTextField(),templateTitle=NSTextField()
    let applyTheme=NSButton(title:"Apply appearance",target:nil,action:nil)
    let listTemplates=NSButton(title:"List starter templates",target:nil,action:nil)
    let draftTemplate=NSButton(title:"Review local starter",target:nil,action:nil)
    let installTemplate=NSButton(title:"Approve starter install",target:nil,action:nil)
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
    let catalog=NSButton(title:"Import Blood Watch snapshot",target:nil,action:nil)
    let find=NSButton(title:"Search catalog",target:nil,action:nil)
    let inspect=NSButton(title:"Inspect signed publication",target:nil,action:nil)
    let install=NSButton(title:"Approve local install",target:nil,action:nil)
    let installed=NSPopUpButton(),listInstalled=NSButton(title:"List installed",target:nil,action:nil)
    let project=NSButton(title:"Show on canvas",target:nil,action:nil)
    let restoreSample=NSButton(title:"Restore sample on canvas",target:nil,action:nil)
    let rollback=NSButton(title:"Restore reviewed version",target:nil,action:nil)
    let remixIndex=NSTextField(),remixText=NSTextField()
    let reviewRemix=NSButton(title:"Review text remix",target:nil,action:nil)
    let saveRemix=NSButton(title:"Save reviewed remix",target:nil,action:nil)
    var remixReview:ToolReply?
    let fork=NSButton(title:"Save unsigned fork draft",target:nil,action:nil)
    let media=NSButton(title:"Import owned video",target:nil,action:nil)
    let reopen=NSButton(title:"Reopen retained video",target:nil,action:nil)
    let remove=NSButton(title:"Remove local cached video",target:nil,action:nil)
    let nativePreview=NSButton(title:"Open offline web preview",target:nil,action:nil)
    var webPreview:LocalWebPreview?
    let browser=NSButton(title:"Start optional reviewed browser",target:nil,action:nil)
    let read=NSButton(title:"Read preview",target:nil,action:nil)
    let details=NSButton(title:"Open preview details",target:nil,action:nil)
    let stop=NSButton(title:"Stop browser",target:nil,action:nil)
    let bridge:ToolBridge,root:URL
    var busy=false,hasCatalog=false,hasPublication=false,hasVideo=false,hasBrowser=false,closing=false
    var last:ToolReply?,publicationReview:ToolReply?,installedId:String?
    init(bridge:ToolBridge,root:URL){
        self.bridge=bridge;self.root=root;super.init()
        window.title="Paradise · Workspace tools";window.delegate=self
        search.placeholderString="Find community tools";forkID.placeholderString="New fork ID";forkTitle.placeholderString="Fork title";remixIndex.placeholderString="Block index";remixText.placeholderString="New literal text"
        appearances.addItems(withTitles:["Dark · Sanguine","Light · Sanguine"]);templateID.placeholderString="New app ID";templateTitle.placeholderString="App title"
        for (b,a) in [(catalog,#selector(importCatalog)),(find,#selector(searchCatalog)),(inspect,#selector(inspectPublication)),(install,#selector(installPublication)),(rollback,#selector(rollbackPublication)),(project,#selector(projectWidget)),(listInstalled,#selector(refreshInstalled)),(restoreSample,#selector(clearProjection)),(fork,#selector(forkPublication)),(reviewRemix,#selector(draftRemix)),(saveRemix,#selector(saveReviewedRemix)),(media,#selector(importMedia)),(reopen,#selector(reopenMedia)),(remove,#selector(removeMedia)),(prepareCopy,#selector(prepareLocalCopy)),(acceptCopy,#selector(acceptLocalCopy)),(stopCopy,#selector(stopLocalCopy)),(removeCopy,#selector(removeLocalCopy)),(reviewRoom,#selector(reviewLocalRooms)),(startRoom,#selector(startLocalRooms)),(roomHealth,#selector(checkRoomHealth)),(stopRoom,#selector(stopLocalRooms)),(openRoom,#selector(openLocalRoom)),(applyTheme,#selector(saveTheme)),(listTemplates,#selector(refreshTemplates)),(draftTemplate,#selector(reviewTemplate)),(installTemplate,#selector(approveTemplate)),(nativePreview,#selector(openNativePreview)),(browser,#selector(startBrowser)),(read,#selector(readBrowser)),(details,#selector(openDetails)),(stop,#selector(stopBrowser))]{b.target=self;b.action=a}
        output.isEditable=false;output.isSelectable=true
        let scroll=NSScrollView();scroll.documentView=output;scroll.hasVerticalScroller=true;scroll.heightAnchor.constraint(equalToConstant:155).isActive=true;scroll.widthAnchor.constraint(greaterThanOrEqualToConstant:610).isActive=true
        player.controlsStyle = .inline;player.heightAnchor.constraint(equalToConstant:170).isActive=true;player.widthAnchor.constraint(greaterThanOrEqualToConstant:610).isActive=true
        func line(_ views:[NSView])->NSStackView{let s=NSStackView(views:views);s.orientation = .horizontal;s.spacing=8;return s}
        func tab(_ label:String,_ views:[NSView]){
            let item=NSTabViewItem(identifier:label);item.label=label
            let content=NSStackView(views:views);content.orientation = .vertical;content.alignment = .leading;content.spacing=10
            content.edgeInsets=NSEdgeInsets(top:14,left:14,bottom:14,right:14)
            item.view=content;tabs.addTabViewItem(item)
        }
        tab("Community",[NSTextField(labelWithString:"BLOOD WATCH · DISCOVERY ONLY"),line([catalog,search,find]),line([inspect,install,rollback]),line([listInstalled,installed,project,restoreSample]),line([forkID,forkTitle,fork]),line([remixIndex,remixText]),line([reviewRemix,saveRemix])])
        tab("Media",[NSTextField(labelWithString:"AUTHORIZED LOCAL MEDIA"),line([media,reopen,remove]),player,NSTextField(labelWithString:"ONE-SHOT LOCAL COPY · NO PUBLIC SHARING"),line([prepareCopy,acceptCopy,stopCopy,removeCopy])])
        tab("Browser",[NSTextField(labelWithString:"OFFLINE PREVIEW / OPTIONAL REVIEWED RUNTIME"),line([nativePreview]),line([browser,read,details,stop])])
        tab("Appearance & starters",[NSTextField(labelWithString:"SANGUINE APPEARANCE · REOPEN CANVAS TO APPLY"),line([appearances,applyTheme]),NSTextField(labelWithString:"LOCAL STARTERS · NO CODE RUNS"),line([listTemplates,templates]),line([templateID,templateTitle]),line([draftTemplate,installTemplate])])
        tab("Rooms",[NSTextField(labelWithString:"OPTIONAL REVIEWED LOCAL ROOMS · READ ONLY"),line([reviewRoom,startRoom]),line([roomHealth,openRoom,stopRoom])])
        tabs.widthAnchor.constraint(greaterThanOrEqualToConstant:620).isActive=true;tabs.heightAnchor.constraint(equalToConstant:340).isActive=true
        let stack=NSStackView(views:[tabs,scroll,status])
        stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=8;stack.edgeInsets=NSEdgeInsets(top:12,left:16,bottom:12,right:16)
        window.contentView=stack;window.center();refresh()
    }
    func refresh(){
        catalog.isEnabled = !busy;find.isEnabled = !busy && hasCatalog;search.isEnabled=find.isEnabled
        inspect.isEnabled = !busy;install.isEnabled = !busy && hasPublication;rollback.isEnabled=install.isEnabled;listInstalled.isEnabled = !busy;installed.isEnabled = !busy;project.isEnabled = !busy && (installed.numberOfItems>0 || installedId != nil);restoreSample.isEnabled = !busy;fork.isEnabled=install.isEnabled;forkID.isEnabled=fork.isEnabled;forkTitle.isEnabled=fork.isEnabled;remixIndex.isEnabled=install.isEnabled;remixText.isEnabled=install.isEnabled;reviewRemix.isEnabled=install.isEnabled;saveRemix.isEnabled = !busy && remixReview != nil
        media.isEnabled = !busy && !hasVideo;reopen.isEnabled = !busy && hasVideo;remove.isEnabled = !busy && hasVideo
        prepareCopy.isEnabled = !busy && hasVideo && !receivedCopy && copyReview==nil;acceptCopy.isEnabled = !busy && copyReview != nil;stopCopy.isEnabled=acceptCopy.isEnabled;removeCopy.isEnabled = !busy && receivedCopy
        reviewRoom.isEnabled = !busy && !roomRunning;startRoom.isEnabled = !busy && roomReview != nil && !roomRunning;roomHealth.isEnabled = !busy && roomRunning;stopRoom.isEnabled=roomHealth.isEnabled;openRoom.isEnabled = !busy && roomRunning && roomURL != nil
        appearances.isEnabled = !busy;applyTheme.isEnabled = !busy;listTemplates.isEnabled = !busy;templates.isEnabled = !busy;templateID.isEnabled = !busy;templateTitle.isEnabled = !busy;draftTemplate.isEnabled = !busy && templates.numberOfItems>0;installTemplate.isEnabled = !busy && templateReview != nil
        nativePreview.isEnabled = !busy;browser.isEnabled = !busy && !hasBrowser;read.isEnabled = !busy && hasBrowser;details.isEnabled=read.isEnabled;stop.isEnabled=read.isEnabled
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
    func publicationPath(_ path:String){hasPublication=false;publicationReview=nil;remixReview=nil;request(["kind":"publication-inspect","path":path]){r in self.hasPublication=r.ok && r.reviewTicket != nil && r.reviewDigest != nil;self.publicationReview=self.hasPublication ? r:nil;self.output.string=r.text}}
    @objc func inspectPublication(){if let path=choose(){publicationPath(path)}}
    func publicationAction(_ kind:String,extra:[String:Any]=[:]){guard let r=publicationReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return};var m=extra;m["kind"]=kind;m["licenseReviewed"]=true;m["reviewTicket"]=ticket;m["reviewDigest"]=digest;hasPublication=false;publicationReview=nil;request(m){reply in self.output.string=reply.text;if let id=reply.installedId{self.installedId=id};if kind=="publication-remix-draft",reply.ok,reply.reviewTicket != nil,reply.reviewDigest != nil{self.remixReview=reply}}}
    func confirmedInstall(){publicationAction("publication-install")}
    @objc func installPublication(){if confirm("Install this exact local declaration?","Review the signature, attribution, license and capabilities displayed above. No code runs; resource-bearing imports are refused."){confirmedInstall()}}
    @objc func draftRemix(){
        guard let index=Int(remixIndex.stringValue),index>=0,!remixText.stringValue.isEmpty,!forkID.stringValue.isEmpty,!forkTitle.stringValue.isEmpty else{return}
        remixReview=nil
        publicationAction("publication-remix-draft",extra:["id":forkID.stringValue,"title":forkTitle.stringValue,"edits":[["index":index,"text":remixText.stringValue]]])
    }
    @objc func saveReviewedRemix(){
        guard let r=remixReview,let ticket=r.reviewTicket,let digest=r.reviewDigest,
              confirm("Save this exact unsigned remix?","Review the new literal content, inherited license and attribution. No code runs and nothing is published.") else{return}
        remixReview=nil;request(["kind":"publication-remix-save","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){v in self.output.string=v.text}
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
        guard let r=copyReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
        copyReview=nil
        request(["kind":"media-copy-accept","reviewTicket":ticket,"reviewDigest":digest,"rightsConfirmed":true]){v in self.receivedCopy=v.ok;self.output.string=v.text}
    }
    @objc func acceptLocalCopy(){if confirm("Accept these exact bytes?","Retain the reviewed signed copy in a separate local cache; original stays unchanged."){confirmedLocalCopy()}}
    @objc func stopLocalCopy(){guard let ticket=copyReview?.reviewTicket else{return};copyReview=nil;request(["kind":"media-copy-stop","reviewTicket":ticket]){r in self.output.string=r.text}}
    @objc func removeLocalCopy(){if confirm("Remove the received copy?","Only the separate local received cache changes."){request(["kind":"media-copy-remove"]){r in if r.ok{self.receivedCopy=false};self.output.string=r.text}}}
    @objc func reviewLocalRooms(){roomReview=nil;request(["kind":"room-review"]){r in self.roomReview=r.ok && r.reviewTicket != nil ? r:nil;self.output.string=r.text}}
    @objc func startLocalRooms(){
        guard let r=roomReview,let ticket=r.reviewTicket,let digest=r.reviewDigest,
              confirm("Start reviewed local gateway?","Exact review "+digest+"; loopback only, read-only. No public deployment.") else{return}
        roomReview=nil;request(["kind":"room-start","reviewTicket":ticket,"reviewDigest":digest]){v in
            self.roomRunning=v.ok;self.output.string=v.text
            if let raw=v.roomURL,let url=URL(string:raw),url.scheme=="http",url.host=="127.0.0.1",url.port==8780,url.path=="/sanguine"{self.roomURL=url}else{self.roomURL=nil}
        }
    }
    @objc func checkRoomHealth(){request(["kind":"room-health"]){r in self.output.string=r.text}}
    @objc func stopLocalRooms(){request(["kind":"room-stop"]){r in if r.ok{self.roomRunning=false;self.roomURL=nil};self.output.string=r.text}}
    @objc func openLocalRoom(){if let url=roomURL,roomRunning{NSWorkspace.shared.open(url)}}
    @objc func saveTheme(){let value=appearances.indexOfSelectedItem==1 ? "light":"dark";request(["kind":"theme-apply","appearance":value]){r in self.output.string=r.text}}
    @objc func refreshTemplates(){
        request(["kind":"template-list"]){r in
            self.templates.removeAllItems();if r.ok{for item in r.templates ?? []{self.templates.addItem(withTitle:item.title);self.templates.itemArray.last?.representedObject=item.id}}
            self.output.string=r.text
        }
    }
    @objc func reviewTemplate(){
        guard let id=templates.selectedItem?.representedObject as? String,!templateID.stringValue.isEmpty,!templateTitle.stringValue.isEmpty else{return}
        templateReview=nil
        request(["kind":"template-draft","templateId":id,"id":templateID.stringValue,"title":templateTitle.stringValue,"license":"MIT"]){r in
            if r.ok,r.reviewTicket != nil,r.reviewDigest != nil{self.templateReview=r};self.output.string=r.text
        }
    }
    func confirmedTemplateInstall(){
        guard let r=templateReview,let ticket=r.reviewTicket,let digest=r.reviewDigest else{return}
        templateReview=nil
        request(["kind":"template-install","reviewTicket":ticket,"reviewDigest":digest,"licenseReviewed":true]){v in self.output.string=v.text;if let id=v.installedId{self.installedId=id}}
    }
    @objc func approveTemplate(){if confirm("Install this exact local starter?","Review the MIT license label, manifest and literal content displayed. No resources or executable code are granted."){confirmedTemplateInstall()}}
    @objc func openNativePreview(){if webPreview==nil{webPreview=LocalWebPreview()};webPreview?.show()}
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
    func windowWillClose(_ n:Notification){closing=true;webPreview?.stop();player.player?.pause();bridge.close();NSApp.terminate(nil)}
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
    panel.webPreview?.stop();guard panel.webPreview?.window.isVisible==false else{exit(17)}
    print("PASS: actual nonpersistent native WebKit local preview, typed details and close; external URL policy denies.")
    panel.tabs.selectTabViewItem(at:3)
    panel.appearances.selectItem(at:1);panel.applyTheme.performClick(nil);guard wait({!panel.busy}),panel.last?.appearance=="light" else{exit(18)}
    panel.listTemplates.performClick(nil);guard wait({!panel.busy}),panel.templates.numberOfItems>=3 else{exit(19)}
    panel.templateID.stringValue="native-starter";panel.templateTitle.stringValue="Native starter";panel.draftTemplate.performClick(nil);guard wait({!panel.busy}),panel.installTemplate.isEnabled else{exit(20)}
    panel.confirmedTemplateInstall();guard wait({!panel.busy}),panel.last?.installedId=="native-starter" else{exit(21)}
    print("PASS: actual native appearance selection and exact reviewed starter template installation.")
    bridge.close();bridge.child.waitUntilExit()
    guard bridge.child.terminationStatus==0 else{exit(12)}
    print("PASS: native catalog import/search, reviewed local publication installation, AVPlayer ready, cache removal and unavailable browser fail-closed.")
}else{panel.request(["kind":"media-status"]){r in panel.hasVideo=r.ok && r.count==1;panel.request(["kind":"media-copy-status"]){c in panel.receivedCopy=c.ok && c.count==1}};app.run()}

