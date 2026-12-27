import AppKit
import Foundation

// Trusted local native panel. The fixed child is not a web server or a fixture.
// Passphrases travel only in the private stdin pipe, never argv, env, output or logs.
final class LocalSocialBridge {
    private let process=Process(), input=Pipe(), output=Pipe()
    private let worker=DispatchQueue(label:"paradise.local.social.pipe")
    private var buffer=Data()
    private var closed=false
    init(node:String,script:String,root:String)throws{
        process.executableURL=URL(fileURLWithPath:node)
        process.arguments=[script,root];process.currentDirectoryURL=URL(fileURLWithPath:root)
        process.environment=["PATH":"/usr/bin:/bin","HOME":root,"BLOOD_OFFLINE":"1","BLOOD_TOOLCHAIN_AUTO":"0"]
        process.standardInput=input;process.standardOutput=output;process.standardError=FileHandle.nullDevice
        try process.run()
    }
    func send(_ request:[String:Any],completion:@escaping ([String:Any])->Void){
        worker.async{
            var reply:[String:Any]=["ok":false,"text":"Local service unavailable."]
            do{
                guard !self.closed,self.process.isRunning else{throw NSError(domain:"Paradise",code:1)}
                var bytes=try JSONSerialization.data(withJSONObject:request)
                guard bytes.count<=512*1024 else{throw NSError(domain:"Paradise",code:2)}
                bytes.append(10);try self.input.fileHandleForWriting.write(contentsOf:bytes);bytes.resetBytes(in:0..<bytes.count)
                while !self.buffer.contains(10){
                    let chunk=self.output.fileHandleForReading.availableData
                    guard !chunk.isEmpty,self.buffer.count+chunk.count<=512*1024 else{throw NSError(domain:"Paradise",code:3)}
                    self.buffer.append(chunk)
                }
                guard let i=self.buffer.firstIndex(of:10) else{throw NSError(domain:"Paradise",code:4)}
                let line=Data(self.buffer[..<i]);self.buffer.removeSubrange(...i)
                guard let obj=try JSONSerialization.jsonObject(with:line) as? [String:Any] else{throw NSError(domain:"Paradise",code:5)}
                reply=obj
            }catch{self.closed=true;try? self.input.fileHandleForWriting.close();if self.process.isRunning{self.process.terminate()}}
            DispatchQueue.main.async{completion(reply)}
        }
    }
    func close(){worker.async{if !self.closed{self.closed=true;try? self.input.fileHandleForWriting.close()}}}
}
final class LocalSocialPanel:NSObject,NSWindowDelegate{
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:880,height:640),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let bridge:LocalSocialBridge
    let status=NSTextField(wrappingLabelWithString:"Locked. Create or unlock your own local workspace.")
    let output=NSTextView()
    let pass=NSSecureTextField()
    let actor=NSTextField()
    let message=NSTextField()
    let repository=NSTextField(),descriptionField=NSTextField(),repositoryID=NSTextField(),draftID=NSTextField(),reviewID=NSTextField(),approvalDigest=NSTextField()
    let reviewerKey=NSTextField(),reviewLicense=NSTextField(),reviewNotice=NSTextField(),reviewAttribution=NSTextField(),reviewDigest=NSTextField()
    private var outgoingReviewDigest:String?,encryptedReviewDigest:String?
    let roomName=NSTextField(),roomID=NSTextField(),roomText=NSTextField(),releaseID=NSTextField(),widgetID=NSTextField(),widgetTitle=NSTextField(),widgetText=NSTextField()
    let companionPreview=NSTextField(labelWithString:"•  •")
    let palette=NSPopUpButton(),banner=NSPopUpButton(),badge=NSPopUpButton(),pet=NSPopUpButton(),accessory=NSPopUpButton(),animation=NSPopUpButton()
    let reduced=NSButton(checkboxWithTitle:"Reduced motion",target:nil,action:nil),hide=NSButton(checkboxWithTitle:"Hide companion",target:nil,action:nil),hideCosmetics=NSButton(checkboxWithTitle:"Hide cosmetics",target:nil,action:nil),publicProfile=NSButton(checkboxWithTitle:"Show cosmetic profile locally",target:nil,action:nil)
    private var busy=false,unlocked=false
    private var mutators:[NSButton]=[]
    init(bridge:LocalSocialBridge){
        self.bridge=bridge;super.init()
        window.title="Paradise — Local network workspace";window.delegate=self
        let heading=NSTextField(labelWithString:"PARADISE / written in blood.");heading.font = .systemFont(ofSize:22,weight:.semibold);heading.textColor=NSColor(srgbRed:0.55,green:0.11,blue:0.17,alpha:1)
        let notice=NSTextField(wrappingLabelWithString:"Your own local identity and work. No public network, verified-human badge, imported accounts, or independent review until separately available.")
        pass.placeholderString="Local passphrase (16+ UTF-8 bytes)";actor.placeholderString="Local actor ID from status";message.placeholderString="Write a local post"
        reviewerKey.placeholderString="Independently verified reviewer key fingerprint";reviewLicense.placeholderString="License identifier";reviewNotice.placeholderString="Exact license notice";reviewAttribution.placeholderString="Author attribution";reviewDigest.placeholderString="Exact reviewed composer digest";repository.placeholderString="Repository name";descriptionField.placeholderString="Description";repositoryID.placeholderString="Repository ID";draftID.placeholderString="Reviewed draft ID";reviewID.placeholderString="Independent review ID";approvalDigest.placeholderString="Exact review digest"
        roomName.placeholderString="Room name";roomID.placeholderString="Room ID";roomText.placeholderString="Private room message";releaseID.placeholderString="Exact release ID";widgetID.placeholderString="Local tool ID (lowercase)";widgetTitle.placeholderString="Tool title";widgetText.placeholderString="Literal text for your tool"
        companionPreview.font = .systemFont(ofSize:30,weight:.bold);companionPreview.textColor = .white;companionPreview.wantsLayer=true;companionPreview.layer?.backgroundColor=NSColor(srgbRed:0.55,green:0.11,blue:0.17,alpha:1).cgColor;companionPreview.layer?.cornerRadius=24;companionPreview.alignment = .center;companionPreview.widthAnchor.constraint(equalToConstant:80).isActive=true;companionPreview.heightAnchor.constraint(equalToConstant:64).isActive=true
        let tabs=NSTabView()
        let home=stack([label("Your local timeline"),button("Refresh feed",#selector(feed)),message,button("Post…",#selector(post))])
        let work=stack([label("Repository work stays local until deliberate, independently reviewed Publish."),repository,descriptionField,button("Create repository…",#selector(repoCreate)),button("List repositories",#selector(reposRead)),widgetID,widgetTitle,widgetText,button("Create private local tool…",#selector(createTool)),repositoryID,button("Inspect repository",#selector(repoView)),draftID,reviewID,approvalDigest,button("Publish reviewed release…",#selector(publish)),releaseID,button("Inspect release",#selector(inspectRelease)),button("Approve install…",#selector(installRelease))])
        let review=stack([label("Independent local review. Exchange signed public contacts and short-lived encrypted files with a separately controlled vault. No proof of unique humans."),reviewerKey,rowButtons([button("Export signed contact…",#selector(exportContact)),button("Import pinned contact…",#selector(importContact))]),label("Use Work tab for repository ID, tool ID, title and literal text."),reviewLicense,reviewNotice,reviewAttribution,button("Sign exact review draft…",#selector(stageReviewDraft)),button("Prepare review request…",#selector(prepareReviewRequest)),button("Create receive session file…",#selector(createReviewSession)),button("Seal outgoing packet to session…",#selector(sealReviewPacket)),button("Save encrypted packet…",#selector(saveReviewPacket)),button("Open selected encrypted packet…",#selector(openReviewPacket)),button("Inspect received review request",#selector(inspectReviewRequest)),reviewDigest,button("Approve exact review…",#selector(approveReviewRequest)),button("Import received approval…",#selector(importReviewResponse)),button("Clear temporary review session",#selector(clearReviewSession))])
        let rooms=stack([label("Private local room. No external participants are automatically imported."),roomName,button("Create room…",#selector(roomCreate)),button("List rooms",#selector(roomsRead)),roomID,roomText,button("Send private message…",#selector(roomSend))])
        for (control,values) in [(palette,["sanguine","paper","ink"]),(banner,["plain","ribbon","release-star"]),(badge,["none","maker","builder","remixer","keeper","collaborator"]),(pet,["sanguine","rose","ink","leaf"]),(accessory,["none","bow","cap","glasses","scarf","friend-pin"]),(animation,["still","blink","celebrate"])]{control.addItems(withTitles:values)}
        reduced.state = .on
        let companion=stack([label("Optional cosmetic preferences only. Earned choices require local verified evidence."),button("My achievements & companion",#selector(recognition)),companionPreview,row("Palette",palette),row("Banner",banner),row("Badge",badge),row("Pet color",pet),row("Accessory",accessory),row("Animation",animation),reduced,hide,hideCosmetics,publicProfile,button("Save cosmetic preferences…",#selector(saveAppearance))])
        let account=stack([label("Create your own local key or unlock an existing encrypted vault."),pass,rowButtons([button("Create vault…",#selector(createVault),false),button("Unlock…",#selector(unlock),false),button("Lock",#selector(lock),false)]),button("Local identities",#selector(accountStatus),false),button("Register local human key…",#selector(register)),actor,button("Register existing local key…",#selector(registerExisting)),button("Select local identity…",#selector(selectActor)),button("Export encrypted recovery…",#selector(backup)),button("Restore empty vault…",#selector(recover),false)])
        for (name,content) in [("Account",account),("Home",home),("Work / Publish",work),("Independent review",review),("Rooms",rooms),("Companion",companion)]{let tab=NSTabViewItem(identifier:name);tab.label=name;tab.view=content;tabs.addTabViewItem(tab)}
        output.isEditable=false;output.isSelectable=true;output.font = .monospacedSystemFont(ofSize:12,weight:.regular)
        let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.documentView=output;scroll.borderType = .bezelBorder;scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:160).isActive=true
        let all=NSStackView(views:[heading,notice,tabs,status,scroll]);all.orientation = .vertical;all.alignment = .leading;all.spacing=10;all.edgeInsets=NSEdgeInsets(top:16,left:18,bottom:18,right:18);all.translatesAutoresizingMaskIntoConstraints=false
        let container=NSView();container.addSubview(all);NSLayoutConstraint.activate([all.leadingAnchor.constraint(equalTo:container.leadingAnchor),all.trailingAnchor.constraint(equalTo:container.trailingAnchor),all.topAnchor.constraint(equalTo:container.topAnchor),all.bottomAnchor.constraint(equalTo:container.bottomAnchor),tabs.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-36),scroll.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-36)]);window.contentView=container;window.center();refreshButtons()
    }
    func label(_ s:String)->NSTextField{NSTextField(wrappingLabelWithString:s)}
    func button(_ title:String,_ sel:Selector,_ protected:Bool=true)->NSButton{let b=NSButton(title:title,target:self,action:sel);if protected{mutators.append(b)};return b}
    func row(_ title:String,_ control:NSView)->NSStackView{let s=NSStackView(views:[NSTextField(labelWithString:title),control]);s.orientation = .horizontal;s.spacing=8;return s}
    func rowButtons(_ buttons:[NSButton])->NSStackView{let s=NSStackView(views:buttons);s.orientation = .horizontal;return s}
    func stack(_ views:[NSView])->NSView{let sc=NSScrollView();sc.hasVerticalScroller=true;let content=NSView();let s=NSStackView(views:views);s.orientation = .vertical;s.alignment = .leading;s.spacing=8;s.edgeInsets=NSEdgeInsets(top:12,left:12,bottom:12,right:12);s.translatesAutoresizingMaskIntoConstraints=false;content.addSubview(s);NSLayoutConstraint.activate([s.leadingAnchor.constraint(equalTo:content.leadingAnchor),s.trailingAnchor.constraint(equalTo:content.trailingAnchor),s.topAnchor.constraint(equalTo:content.topAnchor),s.bottomAnchor.constraint(equalTo:content.bottomAnchor)]);sc.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;NSLayoutConstraint.activate([content.widthAnchor.constraint(equalTo:sc.contentView.widthAnchor)]);for view in views where view is NSTextField && !(view as! NSTextField).isBordered{view.widthAnchor.constraint(lessThanOrEqualTo:content.widthAnchor,constant:-24).isActive=true};for view in views where view is NSTextField && (view as! NSTextField).isBordered{view.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-24).isActive=true};return sc}
    func refreshButtons(){for b in mutators{b.isEnabled=unlocked && !busy}}
    func confirm(_ title:String,_ body:String)->Bool{let a=NSAlert();a.messageText=title;a.informativeText=String(body.prefix(12000));a.addButton(withTitle:"Approve");a.addButton(withTitle:"Cancel");return a.runModal() == .alertFirstButtonReturn}
    func show(_ r:[String:Any]){
        status.stringValue=(r["text"] as? String) ?? "Local response"
        if let u=r["unlocked"] as? Bool{unlocked=u}
        if let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]]{output.string=items.map{item in let author=(item["profile"] as? [String:Any])?["name"] as? String ?? String((item["author"] as? String ?? "").prefix(12));let release=item["release"] as? [String:Any];return author+"\n"+((item["text"] as? String) ?? (release?["title"] as? String) ?? "Shared reference")+"\n"+((item["id"] as? String) ?? "")}.joined(separator:"\n\n");refreshButtons();return}
        if let data=r["data"] as? [String:Any]{let cosmetics=(data["cosmetics"] as? [String:Any]) ?? (data["format"] as? String == "paradise.cosmetics.v1" ? data:nil);if let c=cosmetics{self.companionPreview.isHidden=(c["petHidden"] as? Bool) ?? false;let assets=c["assets"] as? [String:Any],color=(assets?["petColor"] as? [String:Any])?["fill"] as? String;let colors:[String:NSColor]=["#8C1D2C":NSColor(srgbRed:0.55,green:0.11,blue:0.17,alpha:1),"#C75B79":NSColor(srgbRed:0.78,green:0.36,blue:0.47,alpha:1),"#365F86":NSColor(srgbRed:0.21,green:0.37,blue:0.53,alpha:1),"#398054":NSColor(srgbRed:0.22,green:0.50,blue:0.33,alpha:1)];self.companionPreview.layer?.backgroundColor=(colors[color ?? ""] ?? colors["#8C1D2C"]!).cgColor}}
        var safe=r;for key in ["recovery","token","digest","passphrase","privateKey","stateKey"]{safe.removeValue(forKey:key)}
        if let data=try? JSONSerialization.data(withJSONObject:safe,options:[.prettyPrinted,.sortedKeys]),let s=String(data:data,encoding:.utf8){output.string=String(s.prefix(36000))}else{output.string=status.stringValue}
        refreshButtons()
    }
    func call(_ q:[String:Any],then:(([String:Any])->Void)?=nil){
        guard !busy else{return};busy=true;refreshButtons();status.stringValue="Working locally…"
        bridge.send(q){r in self.busy=false;if let then=then{then(r)}else{self.show(r)};self.refreshButtons()}
    }
    func mutate(_ action:[String:Any]){
        call(["command":"prepare","action":action]){r in
            guard r["ok"] as? Bool != false,let token=r["token"] as? String,let digest=r["digest"] as? String else{self.show(r);return}
            let preview:String
            if let data=r["data"],JSONSerialization.isValidJSONObject(data),let bytes=try? JSONSerialization.data(withJSONObject:data,options:[.prettyPrinted,.sortedKeys]),let exact=String(data:bytes,encoding:.utf8){preview=exact}else{preview=r["preview"] as? String ?? "Review exact local action"}
            guard preview.utf8.count<=12000 else{self.status.stringValue="Exact review too large for this panel; action held.";self.call(["command":"cancel"]);return}
            guard self.confirm("Review local action",preview+"\nExact review digest: "+digest) else{self.status.stringValue="Cancelled; no action applied.";return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true])
        }
    }
    func login(_ create:Bool){let secret=pass.stringValue;pass.stringValue="";guard confirm(create ? "Create encrypted local vault?":"Unlock local vault?","This creates or unlocks only your local keys. A key is not verified personhood.") else{return};call(["command":"unlock","passphrase":secret,"create":create,"approved":true])}
    @objc func createVault(){login(true)}
    @objc func unlock(){login(false)}
    @objc func lock(){call(["command":"lock"])}
    @objc func accountStatus(){call(["command":"status"])}
    @objc func register(){mutate(["command":"register","type":"paradise-human"])}
    @objc func registerExisting(){mutate(["command":"register-existing","actor":actor.stringValue])}
    @objc func selectActor(){guard confirm("Select this local identity?",actor.stringValue) else{return};call(["command":"select","actor":actor.stringValue,"approved":true])}
    @objc func feed(){call(["command":"feed"])}
    @objc func post(){mutate(["command":"post","text":message.stringValue])}
    @objc func repoCreate(){mutate(["command":"repo-create","title":repository.stringValue,"text":descriptionField.stringValue])}
    @objc func reposRead(){call(["command":"repositories"])}
    @objc func createTool(){mutate(["command":"create-local-widget","id":widgetID.stringValue,"title":widgetTitle.stringValue,"text":widgetText.stringValue,"version":"1.0.0"])}
    @objc func inspectRelease(){call(["command":"artifact-inspect","releaseId":releaseID.stringValue])}
    @objc func installRelease(){mutate(["command":"artifact-install","releaseId":releaseID.stringValue,"licenseReviewed":true])}
    @objc func repoView(){call(["command":"repository","repo":repositoryID.stringValue])}
    @objc func publish(){mutate(["command":"publish","repo":repositoryID.stringValue,"draft":draftID.stringValue,"review":reviewID.stringValue,"approvalDigest":approvalDigest.stringValue,"visibility":"public","share":true])}
    @objc func roomCreate(){mutate(["command":"room-create","title":roomName.stringValue])}
    @objc func roomsRead(){call(["command":"rooms"])}
    @objc func roomSend(){mutate(["command":"room-message","room":roomID.stringValue,"text":roomText.stringValue])}
    @objc func recognition(){call(["command":"recognition"])}
    @objc func saveAppearance(){let choices:[String:Any]=["palette":palette.titleOfSelectedItem ?? "sanguine","banner":banner.titleOfSelectedItem ?? "plain","badge":badge.titleOfSelectedItem ?? "none","petColor":pet.titleOfSelectedItem ?? "sanguine","accessory":accessory.titleOfSelectedItem ?? "none","animation":animation.titleOfSelectedItem ?? "still","reducedMotion":reduced.state == .on,"hidePet":hide.state == .on,"hideCosmetics":hideCosmetics.state == .on,"publicProfile":publicProfile.state == .on];mutate(["command":"cosmetics-select","choices":choices])}
    func readPublicJSON(_ title:String)->[String:Any]?{
        let p=NSOpenPanel();p.title=title;p.canChooseDirectories=false;p.allowsMultipleSelection=false
        guard p.runModal() == .OK,let url=p.url,let file=try? FileHandle(forReadingFrom:url) else{return nil}
        defer{try? file.close()}
        guard let bytes=try? file.read(upToCount:64*1024+1),bytes.count<=64*1024,let value=try? JSONSerialization.jsonObject(with:bytes) as? [String:Any] else{status.stringValue="Invalid selected public contact/session file.";return nil}
        return value
    }
    func savePublicJSON(_ value:Any,_ name:String){
        guard JSONSerialization.isValidJSONObject(value),let bytes=try? JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]),bytes.count<=64*1024 else{status.stringValue="Invalid public object.";return}
        let p=NSSavePanel();p.nameFieldStringValue=name
        if p.runModal() == .OK,let url=p.url{do{try bytes.write(to:url,options:.withoutOverwriting);status.stringValue="Signed public contact/session saved."}catch{status.stringValue="File save refused; no overwrite."}}
    }
    func reviewed(_ action:[String:Any],then:@escaping ([String:Any])->Void){
        call(["command":"prepare","action":action]){r in
            guard r["ok"] as? Bool == true,let token=r["token"] as? String,let digest=r["digest"] as? String,let data=r["data"],JSONSerialization.isValidJSONObject(data),let bytes=try? JSONSerialization.data(withJSONObject:data,options:[.prettyPrinted,.sortedKeys]),let preview=String(data:bytes,encoding:.utf8),bytes.count<=12000 else{self.show(r);return}
            if let d=data as? [String:Any]{if let h=d["approvalDigest"] as? String{self.approvalDigest.stringValue=h}else if let review=d["review"] as? [String:Any],let h=review["approvalDigest"] as? String{self.approvalDigest.stringValue=h}}
            guard self.confirm("Review exact local action",preview+"\nDigest: "+digest) else{self.call(["command":"cancel"]);return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true],then:then)
        }
    }
    @objc func exportContact(){reviewed(["command":"registration-export"]){r in self.show(r);if r["ok"] as? Bool == true,let d=r["data"] as? [String:Any],let c=d["registration"]{self.savePublicJSON(c,"Paradise-contact.json")}}}
    @objc func importContact(){guard let c=readPublicJSON("Select signed public contact"),confirm("Pin independently obtained key?",reviewerKey.stringValue) else{return};reviewed(["command":"registration-import","registration":c,"expectedActor":reviewerKey.stringValue]){r in self.show(r)}}
    @objc func stageReviewDraft(){guard confirm("Confirm own artifact rights","Review exact license notice and attribution; only your original rights-authorized literal content.") else{return};reviewed(["command":"repo-draft-local","repo":repositoryID.stringValue,"reviewer":reviewerKey.stringValue,"id":widgetID.stringValue,"version":"1.0.0","title":widgetTitle.stringValue,"text":widgetText.stringValue,"description":descriptionField.stringValue,"license":reviewLicense.stringValue,"licenseText":reviewNotice.stringValue,"attribution":reviewAttribution.stringValue,"visibility":"public","share":true,"licenseReviewed":true]){r in self.show(r);if let d=r["data"] as? [String:Any],let id=d["id"] as? String{self.draftID.stringValue=id}}}
    @objc func prepareReviewRequest(){reviewed(["command":"review-request-export","repo":repositoryID.stringValue,"draft":draftID.stringValue,"reviewer":reviewerKey.stringValue,"expiresAt":Int(Date().timeIntervalSince1970*1000)+300000]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.outgoingReviewDigest=d["id"] as? String}}}
    @objc func createReviewSession(){guard confirm("Create short-lived receive session?",reviewerKey.stringValue) else{return};call(["command":"review-channel-session","peer":reviewerKey.stringValue,"expiresAt":Int(Date().timeIntervalSince1970*1000)+240000,"approved":true]){r in self.show(r);if let d=r["data"] as? [String:Any],let v=d["session"]{self.savePublicJSON(v,"Paradise-receive-session.json")}}}
    @objc func sealReviewPacket(){guard let digest=outgoingReviewDigest,let session=readPublicJSON("Select intended recipient's signed receive session"),confirm("Seal exact private review?",digest+"\nRecipient: "+reviewerKey.stringValue) else{return};call(["command":"review-channel-seal","peer":reviewerKey.stringValue,"session":session,"approvedDigest":digest,"approved":true]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.encryptedReviewDigest=d["digest"] as? String}}}
    @objc func saveReviewPacket(){guard let digest=encryptedReviewDigest else{return};let p=NSSavePanel();p.nameFieldStringValue="Paradise-review.json";guard p.runModal() == .OK,let u=p.url,confirm("Write encrypted packet to selected owner-only folder?",digest) else{return};call(["command":"review-file-write","root":u.deletingLastPathComponent().resolvingSymlinksInPath().path,"filename":u.lastPathComponent,"approvedDigest":digest,"approved":true])}
    @objc func openReviewPacket(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=false;guard p.runModal() == .OK,let u=p.url else{return};call(["command":"review-file-read","root":u.deletingLastPathComponent().resolvingSymlinksInPath().path,"filename":u.lastPathComponent,"approved":true]){r in self.show(r);guard let d=r["data"] as? [String:Any],let digest=d["digest"] as? String,self.confirm("Open exact encrypted review packet?",digest) else{return};self.call(["command":"review-channel-open","approvedDigest":digest,"approved":true])}}
    @objc func inspectReviewRequest(){call(["command":"review-request-inspect"]){r in self.show(r);if let d=r["data"] as? [String:Any],let c=d["composer"] as? [String:Any],let digest=c["approvalDigest"] as? String{self.reviewDigest.stringValue=digest}}}
    @objc func approveReviewRequest(){reviewed(["command":"review-request-approve","approvedDigest":reviewDigest.stringValue]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.outgoingReviewDigest=d["id"] as? String}}}
    @objc func importReviewResponse(){reviewed(["command":"review-response-import"]){r in self.show(r);if let d=r["data"] as? [String:Any],let id=d["id"] as? String{self.reviewID.stringValue=id;if !self.reviewDigest.stringValue.isEmpty{self.approvalDigest.stringValue=self.reviewDigest.stringValue}}}}
    @objc func clearReviewSession(){outgoingReviewDigest=nil;encryptedReviewDigest=nil;call(["command":"review-channel-reset"])}
    func secretPrompt(_ title:String)->String?{let a=NSAlert();a.messageText=title;a.informativeText="Use a separate passphrase of at least 16 UTF-8 bytes. It will not be stored in the UI.";let field=NSSecureTextField(frame:NSRect(x:0,y:0,width:300,height:24));a.accessoryView=field;a.addButton(withTitle:"Continue");a.addButton(withTitle:"Cancel");let result=a.runModal() == .alertFirstButtonReturn ? field.stringValue:nil;field.stringValue="";return result}
    @objc func backup(){guard let secret=secretPrompt("Encrypted identity recovery backup"),confirm("Export identity recovery package?","Encrypted local keys and workspace key only. Save separately from your device. This is not a backup of your workspace data.") else{return}
        call(["command":"backup","passphrase":secret,"approved":true]){r in
            guard r["ok"] as? Bool == true,let raw=r["recovery"] as? String,let data=Data(base64Encoded:raw),data.count<=256*1024 else{self.show(r);return}
            let p=NSSavePanel();p.nameFieldStringValue="Paradise-recovery.enc";if p.runModal() == .OK,let url=p.url{do{try data.write(to:url,options:.withoutOverwriting);self.status.stringValue="Encrypted recovery saved."}catch{self.status.stringValue="Unable to save without overwriting."}}
        }
    }
    @objc func recover(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=false;guard p.runModal() == .OK,let url=p.url,let file=try? FileHandle(forReadingFrom:url) else{return};defer{try? file.close()};guard let bytes=try? file.read(upToCount:256*1024+1),bytes.count<=256*1024,let old=secretPrompt("Recovery package passphrase"),let next=secretPrompt("New local vault passphrase"),confirm("Restore only into empty vault?","Existing vaults are never replaced. Workspace files must be restored independently.") else{return};call(["command":"recover","recovery":bytes.base64EncodedString(),"passphrase":old,"newPassphrase":next,"approved":true])}
    func windowWillClose(_ notification:Notification){bridge.close();NSApp.terminate(nil)}
}
let a=Array(CommandLine.arguments.dropFirst())
guard a.count==3,let bridge=try? LocalSocialBridge(node:a[0],script:a[1],root:a[2]) else{exit(2)}
let app=NSApplication.shared;app.setActivationPolicy(.regular);let panel=LocalSocialPanel(bridge:bridge);panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true);app.run()
