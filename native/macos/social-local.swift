import AppKit
import Foundation

// Trusted local native panel. The fixed child is not a web server or a fixture.
// Passphrases travel only in the private stdin pipe, never argv, env, output or logs.
final class LocalSocialBridge {
    private let process=Process(), input=Pipe(), output=Pipe()
    private let worker=DispatchQueue(label:"paradise.local.social.pipe")
    private var buffer=Data()
    private var closed=false
    init(node:String,script:String,root:String,appStoreRoot:String?=nil)throws{
        process.executableURL=URL(fileURLWithPath:node)
        process.arguments=[script,root]+(appStoreRoot.map{[$0]} ?? []);process.currentDirectoryURL=URL(fileURLWithPath:root)
        process.environment=["PATH":"/usr/bin:/bin","HOME":root,"BLOOD_OFFLINE":"1","BLOOD_TOOLCHAIN_AUTO":"0"]
        process.standardInput=input;process.standardOutput=output;process.standardError=FileHandle.nullDevice
        try process.run()
    }
    func send(_ request:[String:Any],completion:@escaping ([String:Any])->Void){
        worker.async{
            var reply:[String:Any]=["ok":false,"unlocked":false,"text":"Local service unavailable."]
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
final class LocalSocialPanel:NSObject,NSWindowDelegate,NSTabViewDelegate{
    static let routes=["account","feed","profile","repositories","rooms","appearance","review"]
    let tabs=NSTabView()
    private var desiredRoute:String
    private var selectedActor:String?
    private var identityRoutePending=true
    private var tabTransition=false
    private var vaultButtons:[NSButton]=[],lockedButtons:[NSButton]=[]
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:880,height:640),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let bridge:LocalSocialBridge
    let status=NSTextField(wrappingLabelWithString:"Locked. Your workspace is private.")
    let accountTitle=NSTextField(labelWithString:"Unlock your workspace")
    let accountGuide=NSTextField(wrappingLabelWithString:"Create a vault on your first visit, or unlock your existing vault.")
    let profileName=NSTextField(),profileBio=NSTextField()
    let profileTitle=NSTextField(labelWithString:"Local profile")
    let profileGuide=NSTextField(wrappingLabelWithString:"Select an identity to set its display name and short bio.")
    let livingTitle=NSTextField(),livingSignature=NSTextField(),livingOtherActor=NSTextField()
    let livingAccent=NSColorWell(frame:.zero),livingBackground=NSColorWell(frame:.zero),livingStrokeColor=NSColorWell(frame:.zero)
    let livingLayout=NSPopUpButton(),livingLicense=NSPopUpButton(),livingWidth=NSTextField(),livingPoints=NSTextField()
    let livingReduced=NSButton(checkboxWithTitle:"Reduce motion",target:nil,action:nil)
    let livingPreview=LivingProfileView(frame:.zero)
    let livingIdentity=NSTextField(wrappingLabelWithString:"No local profile selected.")
    let livingStrokeCount=NSTextField(labelWithString:"0 strokes")
    private var livingLoaded=false
    private var livingPrevious:String?,livingOrigin:[String:Any]?,livingPublic:[String:Any]?,livingAttachedLicense:String?
    private var livingStrokes:[[String:Any]]=[]
    private var livingActions:[NSButton]=[]
    private var livingRemix:NSButton?,livingSeed:NSButton?,livingUnseed:NSButton?
    let output=NSTextView()
    let pass=NSSecureTextField()
    let actor=NSComboBox()
    let message=NSTextField(),feedQuery=NSTextField(),postID=NSComboBox(),replyText=NSTextField()
    let feedMode=NSPopUpButton()
    let repository=NSTextField(),descriptionField=NSTextField(),repositoryID=NSComboBox(),draftID=NSComboBox(),reviewID=NSTextField(),approvalDigest=NSTextField()
    let reviewerKey=NSTextField(),reviewLicense=NSTextField(),reviewNotice=NSTextField(),reviewAttribution=NSTextField(),reviewDigest=NSTextField()
    private var outgoingReviewDigest:String?,encryptedReviewDigest:String?
    let roomName=NSTextField(),roomID=NSComboBox(),roomText=NSTextField(),releaseID=NSComboBox(),widgetID=NSTextField(),widgetTitle=NSTextField(),widgetText=NSTextField()
    let companionPreview=CompanionPetView(frame:.zero)
    let livingCompanionPreview=CompanionPetView(frame:.zero)
    let companionDetails=NSTextField(wrappingLabelWithString:"Load the saved local companion preferences.")
    let achievementDetails=NSTextField(wrappingLabelWithString:"Local achievement evidence is not loaded.")
    let livingCompanionDetails=NSTextField(wrappingLabelWithString:"")
    let livingAchievementDetails=NSTextField(wrappingLabelWithString:"")
    let achievementPublic=NSButton(checkboxWithTitle:"Show achievement evidence on my local public profile",target:nil,action:nil)
    private var recognitionLoaded=false,canShareAchievements=false
    private var appearanceSave:NSButton?,achievementSave:NSButton?
    let palette=NSPopUpButton(),banner=NSPopUpButton(),badge=NSPopUpButton(),pet=NSPopUpButton(),accessory=NSPopUpButton(),animation=NSPopUpButton()
    let reduced=NSButton(checkboxWithTitle:"Reduced motion",target:nil,action:nil),hide=NSButton(checkboxWithTitle:"Hide companion",target:nil,action:nil),hideCosmetics=NSButton(checkboxWithTitle:"Hide cosmetics",target:nil,action:nil),publicProfile=NSButton(checkboxWithTitle:"Show cosmetic profile locally",target:nil,action:nil)
    private var busy=false,unlocked=false
    private var mutators:[NSButton]=[]
    init(bridge:LocalSocialBridge,route:String="feed"){
        self.bridge=bridge;self.desiredRoute=route;super.init()
        window.title="Paradise — Local workspace";window.delegate=self;window.minSize=NSSize(width:740,height:580)
        let heading=NSTextField(labelWithString:"PARADISE / written in blood.");heading.font = .systemFont(ofSize:22,weight:.semibold);heading.textColor = .labelColor
        let notice=NSTextField(wrappingLabelWithString:"Your workspace stays on this device unless you explicitly exchange approved files. A local key is not proof of personhood.");notice.textColor = .secondaryLabelColor
        pass.placeholderString="Local passphrase (16+ UTF-8 bytes)";actor.placeholderString="Choose or paste your local identity ID";actor.completes=false;actor.setAccessibilityLabel("Local identity");pass.setAccessibilityLabel("Vault passphrase");profileName.placeholderString="Display name (80 UTF-8 bytes maximum)";profileBio.placeholderString="Short bio (256 UTF-8 bytes maximum)";message.placeholderString="Write a local post"
        reviewerKey.placeholderString="Independently verified reviewer key fingerprint";reviewLicense.placeholderString="License identifier";reviewNotice.placeholderString="Exact license notice";reviewAttribution.placeholderString="Author attribution";reviewDigest.placeholderString="Exact reviewed composer digest";repository.placeholderString="Repository name";descriptionField.placeholderString="Description";repositoryID.placeholderString="Repository ID";draftID.placeholderString="Reviewed draft ID";reviewID.placeholderString="Independent review ID";approvalDigest.placeholderString="Exact review digest"
        roomName.placeholderString="Room name";roomID.placeholderString="Room ID";roomText.placeholderString="Private room message";releaseID.placeholderString="Exact release ID";widgetID.placeholderString="Local tool ID (lowercase)";widgetTitle.placeholderString="Tool title";widgetText.placeholderString="Literal text for your tool"
        for combo in [repositoryID,draftID,roomID,releaseID,postID]{combo.completes=false}
        feedMode.addItems(withTitles:["All","Following","Discover"]);feedQuery.placeholderString="Search local posts";postID.placeholderString="Selected post ID";replyText.placeholderString="Write a reply"
        for preview in [companionPreview,livingCompanionPreview]{
            preview.widthAnchor.constraint(equalToConstant:104).isActive=true;preview.heightAnchor.constraint(equalToConstant:80).isActive=true
            preview.setAccessibilityLabel("Local cosmetic companion appearance preview");preview.isHidden=true
        }
        livingCompanionDetails.isHidden=true;livingAchievementDetails.isHidden=true
        let home=stack([label("Your feed · local posts and deliberately published creations"),row("View",feedMode),feedQuery,button("Refresh feed",#selector(feed)),message,button("Post…",#selector(post)),label("Select a post to interact with it."),postID,rowButtons([button("Like…",#selector(like)),button("Unlike…",#selector(unlike)),button("Repost…",#selector(repost)),button("Read replies",#selector(thread))]),replyText,button("Reply…",#selector(replyPost))])
        livingTitle.placeholderString="Profile canvas title"
        livingSignature.placeholderString="Short literal signature"
        livingOtherActor.placeholderString="Public profile key fingerprint"
        livingWidth.placeholderString="Stroke width 1–24";livingWidth.stringValue="4"
        livingPoints.placeholderString="Points: 100,500; 400,250; 850,650"
        livingLayout.addItems(withTitles:["classic","studio","compact"])
        livingLicense.addItems(withTitles:["CC-BY-4.0","CC0-1.0"])
        livingAccent.color=NSColor(srgbRed:0.55,green:0.11,blue:0.17,alpha:1)
        livingBackground.color=NSColor(srgbRed:0.98,green:0.95,blue:0.95,alpha:1)
        livingStrokeColor.color=livingAccent.color;livingReduced.state = .on
        livingPreview.widthAnchor.constraint(equalToConstant:420).isActive=true
        livingPreview.heightAnchor.constraint(equalToConstant:190).isActive=true
        livingPreview.setAccessibilityLabel("Living profile preview")
        livingIdentity.font = .systemFont(ofSize:12);livingIdentity.textColor = .secondaryLabelColor
        let previewDraft=button("Preview draft",#selector(previewLiving))
        let savePrivate=button("Save private…",#selector(saveLivingPrivate))
        let publishPublic=button("Publish public…",#selector(publishLivingPublic))
        let importDraft=button("Import agent design…",#selector(importLivingDraft))
        let addStroke=button("Add stroke",#selector(addLivingStroke))
        let flourish=button("Add flourish",#selector(addLivingFlourish))
        let undoStroke=button("Undo stroke",#selector(undoLivingStroke))
        livingActions=[previewDraft,savePrivate,publishPublic,importDraft,addStroke,flourish,undoStroke]
        let remix=button("Remix displayed design…",#selector(remixLiving))
        let seedProfile=button("Keep local copy…",#selector(seedLiving))
        let stopProfile=button("Stop local retention…",#selector(unseedLiving))
        livingRemix=remix;livingSeed=seedProfile;livingUnseed=stopProfile
        var profileViews:[NSView]=[section("Living profile"),label("Design a small personal canvas. Your signed identity and permissions stay separate. Drafts stay private until explicitly published."),livingIdentity,livingPreview,livingCompanionPreview,livingCompanionDetails,livingAchievementDetails]
        profileViews.append(rowButtons([button("Load my saved profile…",#selector(reloadLiving)),button("Replay preview",#selector(replayLiving))]))
        let editViews:[NSView]=[section("Edit your design"),livingTitle,livingSignature,row("Accent",livingAccent),row("Background",livingBackground),row("Layout",livingLayout),livingReduced]
        profileViews.append(contentsOf:editViews)
        let strokeViews:[NSView]=[section("Draw a signature"),livingStrokeCount,row("Stroke color",livingStrokeColor),livingWidth,livingPoints,label("Points use a 0–1000 canvas. Add a flourish for a quick start, or enter your own points."),rowButtons([addStroke,flourish,undoStroke])]
        profileViews.append(contentsOf:strokeViews)
        let reviewViews:[NSView]=[importDraft,previewDraft,row("Public license",livingLicense),rowButtons([savePrivate,publishPublic]),section("Explore a public design"),livingOtherActor,button("View public profile",#selector(viewLivingPublic)),rowButtons([remix,seedProfile,stopProfile])]
        profileViews.append(contentsOf:reviewViews)
        let profile=stack(profileViews)
        let work=stack([label("Repository work stays local until deliberate, independently reviewed Publish."),repository,descriptionField,button("Create repository…",#selector(repoCreate)),button("List repositories",#selector(reposRead)),widgetID,widgetTitle,widgetText,button("Create private local tool…",#selector(createTool)),repositoryID,button("Inspect repository",#selector(repoView)),draftID,reviewID,approvalDigest,button("Publish reviewed release…",#selector(publish)),releaseID,button("Inspect release",#selector(inspectRelease)),button("Approve install…",#selector(installRelease)),label("Retain approved bytes locally; no network seeding starts here."),rowButtons([button("Keep local copy for 1 hour…",#selector(seed)),button("Stop retention…",#selector(unseed))])])
        let review=stack([label("Independent local review. Exchange signed public contacts and short-lived encrypted files with a separately controlled vault. No proof of unique humans."),reviewerKey,rowButtons([button("Export signed contact…",#selector(exportContact)),button("Import pinned contact…",#selector(importContact))]),label("Use Repositories for the selected repository, tool ID, title and literal text."),reviewLicense,reviewNotice,reviewAttribution,button("Sign exact review draft…",#selector(stageReviewDraft)),button("Prepare review request…",#selector(prepareReviewRequest)),button("Create receive session file…",#selector(createReviewSession)),button("Seal outgoing packet to session…",#selector(sealReviewPacket)),button("Save encrypted packet…",#selector(saveReviewPacket)),button("Open selected encrypted packet…",#selector(openReviewPacket)),button("Inspect received review request",#selector(inspectReviewRequest)),reviewDigest,button("Approve exact review…",#selector(approveReviewRequest)),button("Import received approval…",#selector(importReviewResponse)),button("Clear temporary review session",#selector(clearReviewSession))])
        let rooms=stack([label("Private local room. No external participants are automatically imported."),roomName,button("Create room…",#selector(roomCreate)),button("List rooms",#selector(roomsRead)),roomID,button("Open room",#selector(roomView)),roomText,button("Send private message…",#selector(roomSend))])
        for (control,values) in [(palette,["sanguine","paper","ink"]),(banner,["plain","ribbon","release-star"]),(badge,["none","maker","builder","remixer","keeper","collaborator"]),(pet,["sanguine","rose","ink","leaf"]),(accessory,["none","bow","cap","glasses","scarf","friend-pin"]),(animation,["still","blink","celebrate"])]{control.addItems(withTitles:values)}
        reduced.state = .on
        let saveCosmetics=button("Save cosmetic preferences…",#selector(saveAppearance)),saveEvidence=button("Save achievement visibility…",#selector(saveAchievementVisibility))
        appearanceSave=saveCosmetics;achievementSave=saveEvidence
        let companion=stack([section("Companion appearance"),label("Your choices are optional and cosmetic. They do not change identity, AI access or permissions."),button("My achievements & companion",#selector(recognition)),companionPreview,companionDetails,row("Palette",palette),row("Banner",banner),row("Badge",badge),row("Pet color",pet),row("Accessory",accessory),row("Animation",animation),reduced,hide,hideCosmetics,publicProfile,saveCosmetics,section("Contribution evidence"),achievementDetails,achievementPublic,saveEvidence,label("No points, streaks or required activity. Evidence scope is labeled; badges do not establish human identity or trust.")])
        let create=button("Create vault…",#selector(createVault),false),open=button("Unlock…",#selector(unlock),false),close=button("Lock",#selector(lock),false),restore=button("Restore empty vault…",#selector(recover),false)
        let createIdentity=button("Create local identity…",#selector(register),false),registerKey=button("Register existing local key…",#selector(registerExisting),false),select=button("Select identity…",#selector(selectActor),false),recoverKey=button("Export encrypted recovery…",#selector(backup),false)
        lockedButtons=[create,open,restore];vaultButtons=[close,createIdentity,registerKey,select,recoverKey]
        accountTitle.font = .systemFont(ofSize:20,weight:.semibold)
        profileTitle.font = .systemFont(ofSize:16,weight:.semibold)
        accountGuide.textColor = .secondaryLabelColor;profileGuide.textColor = .secondaryLabelColor
        let account=stack([accountTitle,accountGuide,label("Vault passphrase"),pass,rowButtons([create,open,close]),section("Identity"),button("Refresh identities",#selector(accountStatus),false),createIdentity,label("Choose an active local key"),actor,rowButtons([select,registerKey]),profileTitle,profileGuide,label("Display name"),profileName,label("Bio"),profileBio,button("Save local profile…",#selector(saveProfile)),section("Recovery"),label("Export encrypted identity recovery separately from workspace data."),recoverKey,restore])
        for (route,name,content) in [("account","Account",account),("feed","Feed",home),("profile","Profile",profile),("repositories","Repositories",work),("rooms","Rooms",rooms),("appearance","Appearance",companion),("review","Review",review)]{let tab=NSTabViewItem(identifier:route);tab.label=name;tab.view=content;tabs.addTabViewItem(tab)}
        tabs.delegate=self
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:"account");tabTransition=false
        tabs.heightAnchor.constraint(greaterThanOrEqualToConstant:250).isActive=true
        output.isEditable=false;output.isSelectable=true;output.isHorizontallyResizable=false;output.isVerticallyResizable=true;output.autoresizingMask=[.width];output.textContainer?.widthTracksTextView=true;output.font = .systemFont(ofSize:13);output.textColor = .textColor;output.backgroundColor = .textBackgroundColor;output.textContainerInset=NSSize(width:12,height:10);output.setAccessibilityLabel("Workspace details");status.font = .systemFont(ofSize:13,weight:.medium);status.textColor = .labelColor
        let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.documentView=output;scroll.borderType = .bezelBorder;scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:160).isActive=true
        let all=NSStackView(views:[heading,notice,tabs,status,scroll]);all.orientation = .vertical;all.alignment = .leading;all.spacing=10;all.edgeInsets=NSEdgeInsets(top:16,left:18,bottom:18,right:18);all.translatesAutoresizingMaskIntoConstraints=false
        let container=NSView();container.addSubview(all);NSLayoutConstraint.activate([all.leadingAnchor.constraint(equalTo:container.leadingAnchor),all.trailingAnchor.constraint(equalTo:container.trailingAnchor),all.topAnchor.constraint(equalTo:container.topAnchor),all.bottomAnchor.constraint(equalTo:container.bottomAnchor),tabs.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-36),scroll.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-36),notice.widthAnchor.constraint(equalTo:tabs.widthAnchor),status.widthAnchor.constraint(equalTo:tabs.widthAnchor)]);window.contentView=container;window.center();clearRecognitionState();clearLivingCompanion();refreshButtons();output.string="Create a vault if this is your first visit, or unlock your existing vault. Nothing is loaded while locked."
    }
    func label(_ s:String)->NSTextField{let field=NSTextField(wrappingLabelWithString:s);field.textColor = .labelColor;return field}
    func section(_ s:String)->NSTextField{let f=NSTextField(labelWithString:s);f.font = .systemFont(ofSize:16,weight:.semibold);f.textColor = .labelColor;return f}
    func button(_ title:String,_ sel:Selector,_ protected:Bool=true)->NSButton{let b=NSButton(title:title,target:self,action:sel);b.setAccessibilityLabel(title);if protected{mutators.append(b)};return b}
    func row(_ title:String,_ control:NSView)->NSStackView{let s=NSStackView(views:[NSTextField(labelWithString:title),control]);s.orientation = .horizontal;s.spacing=10;control.setAccessibilityLabel(title);return s}
    func rowButtons(_ buttons:[NSButton])->NSStackView{let s=NSStackView(views:buttons);s.orientation = .horizontal;return s}
    func stack(_ views:[NSView])->NSView{let sc=NSScrollView();sc.hasVerticalScroller=true;let content=NSView();let s=NSStackView(views:views);s.orientation = .vertical;s.alignment = .leading;s.spacing=10;s.edgeInsets=NSEdgeInsets(top:14,left:14,bottom:14,right:14);s.translatesAutoresizingMaskIntoConstraints=false;content.addSubview(s);NSLayoutConstraint.activate([s.leadingAnchor.constraint(equalTo:content.leadingAnchor),s.trailingAnchor.constraint(equalTo:content.trailingAnchor),s.topAnchor.constraint(equalTo:content.topAnchor),s.bottomAnchor.constraint(equalTo:content.bottomAnchor)]);sc.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;NSLayoutConstraint.activate([content.widthAnchor.constraint(equalTo:sc.contentView.widthAnchor)]);for view in views where view is NSTextField && !(view as! NSTextField).isBordered{view.widthAnchor.constraint(lessThanOrEqualTo:content.widthAnchor,constant:-28).isActive=true};for view in views{if let field=view as? NSTextField,field.isBordered{field.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-28).isActive=true;if let name=field.placeholderString, !name.isEmpty{field.setAccessibilityLabel(name)}}};return sc}
    func refreshButtons(){
        for b in mutators{b.isEnabled=unlocked && selectedActor != nil && !busy}
        for b in vaultButtons{b.isEnabled=unlocked && !busy}
        for b in lockedButtons{b.isEnabled = !unlocked && !busy}
        pass.isEnabled = !unlocked && !busy
        actor.isEnabled=unlocked && !busy
        let active=unlocked && selectedActor != nil
        profileName.isEnabled=active && !busy;profileBio.isEnabled=active && !busy
        let appearanceReady=active && recognitionLoaded && !busy
        let appearanceControls:[NSControl]=[palette,banner,badge,pet,accessory,animation,reduced,hide,hideCosmetics,publicProfile]
        for control in appearanceControls{control.isEnabled=appearanceReady}
        appearanceSave?.isEnabled=appearanceReady;achievementPublic.isEnabled=appearanceReady && canShareAchievements;achievementSave?.isEnabled=appearanceReady && canShareAchievements
        let canEdit=active && livingLoaded && !busy
        for b in livingActions{b.isEnabled=canEdit}
        let editor:[NSControl]=[livingTitle,livingSignature,livingAccent,livingBackground,livingStrokeColor,livingLayout,livingLicense,livingWidth,livingPoints,livingReduced]
        for control in editor{control.isEnabled=canEdit}
        livingLicense.isEnabled=canEdit && livingAttachedLicense==nil
        livingOtherActor.isEnabled=active && !busy
        livingRemix?.isEnabled=canEdit && livingPrevious==nil && livingPublic != nil
        livingSeed?.isEnabled=active && !busy && livingPublic != nil
        livingUnseed?.isEnabled=active && !busy && livingPublic != nil
        if !unlocked{
            accountTitle.stringValue="Unlock your workspace"
            accountGuide.stringValue="First visit? Create an encrypted local vault. Returning? Unlock with your existing passphrase. No online account required."
            profileGuide.stringValue="Unlock and select a local identity first."
        }else if !active{
            accountTitle.stringValue="Choose your local identity"
            accountGuide.stringValue="Your vault is unlocked. Create an identity or select an existing active key. No online account is needed."
            profileGuide.stringValue="Select an active identity to edit its local display name."
        }else{
            accountTitle.stringValue="Your workspace is ready"
            accountGuide.stringValue="Your local identity is active. Use the other tabs to start working, or lock your vault here."
            profileGuide.stringValue="Enter new profile details to save a deliberate signed local update. This is not verified personhood."
        }
    }
    private func routeName()->String{(tabs.selectedTabViewItem?.identifier as? String) ?? "account"}
    func tabView(_ tabView:NSTabView,shouldSelect tabViewItem:NSTabViewItem?)->Bool{
        guard let route=tabViewItem?.identifier as? String else{return false}
        if route=="account"{return !busy}
        guard unlocked,selectedActor != nil,!busy else{
            if !busy{desiredRoute=route;identityRoutePending=true;status.stringValue=unlocked ? "Choose your local identity first." : "Unlock your own vault first."}
            return false
        }
        return true
    }
    func tabView(_ tabView:NSTabView,didSelect tabViewItem:NSTabViewItem?){
        guard !tabTransition,let route=tabViewItem?.identifier as? String else{return}
        output.string=""
        if route=="account"{accountStatus();return}
        desiredRoute=route
        refreshRoute(route)
    }
    private func refreshRoute(_ route:String){
        guard unlocked,selectedActor != nil,!busy else{return}
        switch route {
        case "feed":feed()
        case "profile":if !livingLoaded{readLiving()}else{status.stringValue="Your editable local design is ready."}
        case "repositories":reposRead()
        case "rooms":roomsRead()
        case "appearance":recognition()
        case "review":output.string="Exchange signed contacts before starting a private review. The reviewed draft stays private until you explicitly Publish."
        default:break
        }
    }
    private func enterDesiredRoute(){
        guard identityRoutePending,unlocked,selectedActor != nil,!busy else{return}
        identityRoutePending=false
        let route=desiredRoute
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:route);tabTransition=false
        output.string=""
        if route=="account"{accountStatus()}else{refreshRoute(route)}
    }
    private func clearPrivateViews(){
        output.string="";pass.stringValue="";actor.stringValue="";actor.removeAllItems();selectedActor=nil
        let privateFields:[NSTextField]=[profileName,profileBio,message,feedQuery,postID,replyText,repository,descriptionField,repositoryID,draftID,reviewID,approvalDigest,reviewerKey,reviewLicense,reviewNotice,reviewAttribution,reviewDigest,roomName,roomID,roomText,releaseID,widgetID,widgetTitle,widgetText]
        for f in privateFields{f.stringValue=""};feedMode.selectItem(at:0)
        for combo in [repositoryID,draftID,roomID,releaseID,postID]{combo.removeAllItems()}
        outgoingReviewDigest=nil;encryptedReviewDigest=nil;identityRoutePending=true
        clearLivingState()
        clearRecognitionState()
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:"account");tabTransition=false
    }
    private func applyIdentityStatus(_ data:[String:Any])->Bool{
        guard let identities=data["identities"] as? [[String:Any]] else{return false}
        let next=data["selected"] as? String
        if let previous=selectedActor,previous != next{clearPrivateViews()}
        selectedActor=next
        actor.removeAllItems();actor.addItems(withObjectValues:identities.compactMap{$0["id"] as? String})
        if let next=next{actor.stringValue=next}
        output.string=identities.isEmpty ? "No identities yet. Create a local identity to start." : identities.map{item in
            let id=item["id"] as? String ?? "";let active=(item["active"] as? Bool)==true;let registered=(item["registered"] as? Bool)==true
            return (id==next ? "Selected · " : "")+(active ? "Active local key" : registered ? "Inactive local key" : "Unregistered local key")+"\n"+id
        }.joined(separator:"\n\n")
        status.stringValue=next==nil ? "Vault unlocked. Select an active local identity or create one." : "Your local identity is active."
        refreshButtons()
        enterDesiredRoute()
        return true
    }
    func confirm(_ title:String,_ body:String)->Bool{let a=NSAlert();a.messageText=title;a.informativeText=String(body.prefix(12000));a.addButton(withTitle:"Approve");a.addButton(withTitle:"Cancel");return a.runModal() == .alertFirstButtonReturn}
    func show(_ r:[String:Any]){
        status.stringValue=(r["text"] as? String) ?? "Local response"
        if let u=r["unlocked"] as? Bool{unlocked=u;if !u{clearPrivateViews();output.string="Workspace locked. Private views cleared.";refreshButtons();return}}
        if unlocked,let data=r["data"] as? [String:Any],applyIdentityStatus(data){return}
        if let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]] {
            var rows: [String] = []
            for item in items {
                let profile = item["profile"] as? [String:Any]
                let fallback = String((item["author"] as? String ?? "").prefix(12))
                let author: String = profile?["name"] as? String ?? fallback
                let release = item["release"] as? [String:Any]
                let kind: String = item["type"] as? String ?? "post"
                let likes: Int = item["likes"] as? Int ?? 0
                let title: String = release?["title"] as? String ?? "Shared reference"
                let body: String = item["text"] as? String ?? title
                let id: String = item["id"] as? String ?? ""
                let header = "\(author) · \(kind) · \(likes) likes"
                rows.append([header,body,id].joined(separator:"\n"))
            }
            output.string = rows.isEmpty ? "No posts yet. Write your first local post." : rows.joined(separator:"\n\n")
            refreshButtons()
            return
        }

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
            guard self.confirm("Review local action",preview+"\nExact review digest: "+digest) else{self.call(["command":"cancel"]);return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true]){result in
                self.show(result)
                guard result["ok"] as? Bool == true else{return}
                let data=result["data"] as? [String:Any]
                switch action["command"] as? String {
                case "post":self.message.stringValue="";self.feed()
                case "like","repost":self.feed()
                case "reply":self.replyText.stringValue="";self.thread()
                case "repo-create":
                    if let id=data?["id"] as? String{self.repositoryID.stringValue=id}
                    self.repository.stringValue="";self.reposRead()
                case "room-create":
                    if let id=data?["id"] as? String{self.roomID.stringValue=id}
                    self.roomName.stringValue="";self.roomsRead()
                case "room-message":self.roomText.stringValue="";self.roomView()
                case "cosmetics-select","recognition-display":self.recognition()
                case "profile":self.profileName.stringValue="";self.profileBio.stringValue="";self.status.stringValue="Local profile saved."
                default:break
                }
            }
        }
    }
    func login(_ create:Bool){let secret=pass.stringValue;pass.stringValue="";guard (16...1024).contains(secret.utf8.count) else{status.stringValue="Use a passphrase of 16 to 1024 UTF-8 bytes.";return};if create{guard let repeated=secretPrompt("Confirm new vault passphrase"),repeated==secret else{status.stringValue="Passphrase confirmation did not match; no vault created.";return}};guard confirm(create ? "Create encrypted local vault?":"Unlock local vault?","This creates or unlocks only your local keys. A key is not verified personhood.") else{return};call(["command":"unlock","passphrase":secret,"create":create,"approved":true]){r in self.show(r);if r["unlocked"] as? Bool == true{self.accountStatus()}}}
    @objc func saveProfile(){let name=profileName.stringValue,bio=profileBio.stringValue;guard !name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,name.utf8.count<=80,bio.utf8.count<=256 else{status.stringValue="Enter a display name (up to 80 UTF-8 bytes) and bio (up to 256).";return};mutate(["command":"profile","name":name,"bio":bio])}
    @objc func createVault(){login(true)}
    @objc func unlock(){login(false)}
    @objc func lock(){call(["command":"lock"])}
    @objc func accountStatus(){call(["command":"status"])}
    @objc func register(){mutate(["command":"register","type":"paradise-human"])}
    @objc func registerExisting(){mutate(["command":"register-existing","actor":actor.stringValue])}
    @objc func selectActor(){guard confirm("Select this local identity?",actor.stringValue) else{return};call(["command":"select","actor":actor.stringValue,"approved":true])}
    @objc func feed(){
        let mode=["all","following","discover"][max(0,min(2,feedMode.indexOfSelectedItem))]
        call(["command":"feed","mode":mode,"query":feedQuery.stringValue]){r in
            self.show(r)
            if r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]]{self.IDs(self.postID,items)}
        }
    }
    @objc func like(){mutate(["command":"like","target":postID.stringValue,"enabled":true])}
    @objc func unlike(){mutate(["command":"like","target":postID.stringValue,"enabled":false])}
    @objc func repost(){mutate(["command":"repost","target":postID.stringValue])}
    @objc func replyPost(){mutate(["command":"reply","target":postID.stringValue,"text":replyText.stringValue])}
    @objc func thread(){call(["command":"thread","post":postID.stringValue]){r in
        self.show(r)
        if let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]],items.isEmpty{self.output.string="No replies yet."}
    }}
    @objc func post(){mutate(["command":"post","text":message.stringValue])}
    @objc func repoCreate(){mutate(["command":"repo-create","title":repository.stringValue,"text":descriptionField.stringValue])}
    private func IDs(_ field:NSComboBox,_ rows:[[String:Any]]){
        let prior=field.stringValue;field.removeAllItems()
        field.addItems(withObjectValues:rows.compactMap{$0["id"] as? String})
        field.stringValue=prior
    }
    @objc func reposRead(){call(["command":"repositories"]){r in
        self.show(r)
        guard r["ok"] as? Bool == true,let rows=r["data"] as? [[String:Any]] else{return}
        self.IDs(self.repositoryID,rows)
        self.output.string=rows.isEmpty ? "No repositories yet. Create one to organize your work." : rows.map{
            let name=$0["name"] as? String ?? "Repository";let summary=$0["description"] as? String ?? "";let id=$0["id"] as? String ?? ""
            return name+"\n"+summary+"\nID: "+id
        }.joined(separator:"\n\n")
    }}
    @objc func createTool(){mutate(["command":"create-local-widget","id":widgetID.stringValue,"title":widgetTitle.stringValue,"text":widgetText.stringValue,"version":"1.0.0"])}
    @objc func inspectRelease(){call(["command":"artifact-inspect","releaseId":releaseID.stringValue])}
    @objc func installRelease(){mutate(["command":"artifact-install","releaseId":releaseID.stringValue,"licenseReviewed":true])}
    @objc func seed(){
        guard confirm("Retain this local release?","Keep only its verified bytes for one hour. Confirm you have retention rights. No public network sharing.") else{return}
        mutate(["command":"seed","releaseId":releaseID.stringValue,"rightsConfirmed":true,"expiresAt":Int(Date().timeIntervalSince1970*1000)+3600000])
    }
    @objc func unseed(){mutate(["command":"unseed","releaseId":releaseID.stringValue])}
    @objc func repoView() {
        let request: [String:Any] = ["command":"repository","repo":repositoryID.stringValue]
        call(request) { response in self.renderRepository(response) }
    }
    private func renderRepository(_ r:[String:Any]) {
        show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any] else{return}
        let drafts: [[String:Any]] = data["drafts"] as? [[String:Any]] ?? []
        let releases: [[String:Any]] = data["releases"] as? [[String:Any]] ?? []
        IDs(draftID,drafts)
        IDs(releaseID,releases)
        let name: String = data["name"] as? String ?? "Repository"
        let summary: String = data["description"] as? String ?? ""
        var draftRows: [String] = []
        for item in drafts {
            let title: String = item["title"] as? String ?? "Draft"
            let id: String = item["id"] as? String ?? ""
            draftRows.append("\(title) · \(id)")
        }
        var releaseRows: [String] = []
        for item in releases {
            let title: String = item["title"] as? String ?? "Release"
            let version: String = item["version"] as? String ?? ""
            let id: String = item["id"] as? String ?? ""
            releaseRows.append(["\(title) · \(version)",id].joined(separator:"\n"))
        }
        let draftText = draftRows.isEmpty ? "None" : draftRows.joined(separator:"\n")
        let releaseText = releaseRows.isEmpty ? "None" : releaseRows.joined(separator:"\n\n")
        output.string = [name,summary,"","DRAFTS",draftText,"","RELEASES",releaseText].joined(separator:"\n")
    }
    @objc func publish(){mutate(["command":"publish","repo":repositoryID.stringValue,"draft":draftID.stringValue,"review":reviewID.stringValue,"approvalDigest":approvalDigest.stringValue,"visibility":"public","share":true])}
    @objc func roomCreate(){mutate(["command":"room-create","title":roomName.stringValue])}
    @objc func roomsRead(){call(["command":"rooms"]){r in
        self.show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let rows=data["rooms"] as? [[String:Any]] else{return}
        self.IDs(self.roomID,rows)
        self.output.string=rows.isEmpty ? "No private rooms yet. Create a room or stay on your personal workspace." : rows.map{
            let title=$0["title"] as? String ?? "Room",id=$0["id"] as? String ?? ""
            return title+"\nID: "+id
        }.joined(separator:"\n\n")
    }}
    @objc func roomView(){call(["command":"room","room":roomID.stringValue]){r in
        self.show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let rows=data["messages"] as? [[String:Any]] else{return}
        let title=data["title"] as? String ?? "Private room"
        self.output.string=title+"\n\n"+(rows.isEmpty ? "No messages yet." : rows.map{row in
            let author=String((row["author"] as? String ?? "").prefix(12));let text=(row["redacted"] as? Bool)==true ? "[Removed]" : (row["text"] as? String ?? "")
            return author+"\n"+text
        }.joined(separator:"\n\n"))
    }}
    @objc func roomSend(){mutate(["command":"room-message","room":roomID.stringValue,"text":roomText.stringValue])}
    @objc func recognition(){
        guard let owner=selectedActor else{return}
        clearRecognitionState();refreshButtons()
        call(["command":"recognition"]){r in
            guard self.selectedActor==owner,r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],self.applyRecognition(data) else{
                self.clearRecognitionState();self.status.stringValue="Saved appearance unavailable; controls held.";self.output.string="No cosmetic or achievement evidence was loaded.";return
            }
            self.status.stringValue="Saved appearance and local contribution evidence loaded."
            self.output.string="Only currently available cosmetic choices are offered. Nothing changes until you explicitly save."
        }
    }
    @objc func saveAchievementVisibility(){
        guard recognitionLoaded,canShareAchievements else{return}
        mutate(["command":"recognition-display","enabled":achievementPublic.state == .on])
    }
    @objc func saveAppearance(){guard recognitionLoaded else{return};let choices:[String:Any]=["palette":palette.titleOfSelectedItem ?? "sanguine","banner":banner.titleOfSelectedItem ?? "plain","badge":badge.titleOfSelectedItem ?? "none","petColor":pet.titleOfSelectedItem ?? "sanguine","accessory":accessory.titleOfSelectedItem ?? "none","animation":animation.titleOfSelectedItem ?? "still","reducedMotion":reduced.state == .on,"hidePet":hide.state == .on,"hideCosmetics":hideCosmetics.state == .on,"publicProfile":publicProfile.state == .on];mutate(["command":"cosmetics-select","choices":choices])}
    private func appearanceOptions()->[(String,NSPopUpButton,[String])]{
        return [("palette",palette,["sanguine","paper","ink"]),("banner",banner,["plain","ribbon","release-star"]),("badge",badge,["none","maker","builder","remixer","keeper","collaborator"]),("petColor",pet,["sanguine","rose","ink","leaf"]),("accessory",accessory,["none","bow","cap","glasses","scarf","friend-pin"]),("animation",animation,["still","blink","celebrate"])]
    }
    private func clearRecognitionState(){
        recognitionLoaded=false;canShareAchievements=false
        companionPreview.clear();companionPreview.isHidden=true
        companionDetails.stringValue="Load your saved appearance to see available choices."
        achievementDetails.stringValue="No evidence loaded."
        for (_,control,known) in appearanceOptions(){control.removeAllItems();control.addItem(withTitle:known[0]);control.selectItem(at:0)}
        reduced.state = .on;hide.state = .off;hideCosmetics.state = .off;publicProfile.state = .off;achievementPublic.state = .off
    }
    private func clearLivingCompanion(){
        livingCompanionPreview.clear();livingCompanionPreview.isHidden=true
        livingCompanionDetails.stringValue="";livingCompanionDetails.isHidden=true
        livingAchievementDetails.stringValue="";livingAchievementDetails.isHidden=true
    }
    private func achievementSummary(_ rows:[[String:Any]],own:Bool)->String{
        let labels=["first-publish":"First published creation","first-install":"First independently installed creation","first-reviewed-fork":"First reviewed fork","first-retention":"First voluntary retention","first-collaboration":"First collaboration"]
        var seen=Set<String>(),lines:[String]=[]
        for row in rows.prefix(5){
            guard let kind=row["kind"] as? String,let label=labels[kind],seen.insert(kind).inserted,
                let scope=row["scope"] as? String,scope=="local-synthetic",let corrected=row["corrected"] as? Bool else{continue}
            // Current graph evidence is local-synthetic; never promote it to live personhood or trust.
            lines.append(label+" · Local synthetic evidence"+(corrected ? " · Corrected":""))
        }
        if lines.isEmpty{return own ? "No achievement evidence yet. All free appearance choices remain available.":"No shared achievement evidence."}
        return lines.joined(separator:"\n")
    }
    private func renderCosmeticPreview(_ c:[String:Any],view:CompanionPetView,details:NSTextField)->Bool{
        guard c["format"] as? String=="paradise.cosmetics.v1",c["scope"] as? String=="cosmetic-only",
            let assets=c["assets"] as? [String:Any],let hidden=c["hidden"] as? Bool,let petHidden=c["petHidden"] as? Bool else{return false}
        let paletteNames=["#191317":"Sanguine","#FFF9F7":"Paper","#101820":"Ink"]
        let bannerNames=["solid":"Plain","stripe":"Ribbon","stars":"Release star"]
        let badgeNames=["none":"None","star":"Maker","square":"Builder","fork":"Remixer","leaf":"Keeper","link":"Collaborator"]
        let petNames=["#8C1D2C":"Sanguine","#C75B79":"Rose","#365F86":"Ink","#398054":"Leaf"]
        let accessoryNames=["none":"None","bow":"Bow","cap":"Cap","glasses":"Glasses","scarf":"Scarf","link":"Friend pin"]
        let animationNames=["still":"Still","blink":"Blink","bounce":"Celebrate"]
        guard let pal=(assets["palette"] as? [String:Any])?["background"] as? String,let paletteName=paletteNames[pal],
            let ban=(assets["banner"] as? [String:Any])?["pattern"] as? String,let bannerName=bannerNames[ban],
            let bad=(assets["badge"] as? [String:Any])?["shape"] as? String,let badgeName=badgeNames[bad] else{return false}
        var lines=["Palette: "+paletteName+" · Banner: "+bannerName+" · Badge: "+badgeName]
        if hidden{lines.insert("Cosmetics hidden; default appearance shown.",at:0)}
        view.isHidden=petHidden
        if petHidden{
            view.clear();lines.append("Companion hidden by preference.")
        }else{
            guard let fill=(assets["petColor"] as? [String:Any])?["fill"] as? String,let petName=petNames[fill],
                let shape=(assets["accessory"] as? [String:Any])?["shape"] as? String,let accessoryName=accessoryNames[shape],
                let motion=(assets["animation"] as? [String:Any])?["kind"] as? String,let animationName=animationNames[motion] else{return false}
            // Appearance-only preview, not a running agent lifecycle. Never animate automatically here.
            view.setState("idle",cosmetics:["petColor":["fill":fill],"accessory":["shape":shape],"animation":["kind":"still"]],reducedMotion:true)
            lines.append("Companion: "+petName+" · Accessory: "+accessoryName+" · Saved animation: "+animationName)
        }
        lines.append("Appearance preview only · No AI session or trust status.")
        details.stringValue=lines.joined(separator:"\n");details.isHidden=false
        return true
    }
    private func applyRecognition(_ data:[String:Any])->Bool{
        guard let c=data["cosmetics"] as? [String:Any],let selected=c["selected"] as? [String:Any],
            let available=c["available"] as? [String:Any],let rows=data["achievements"] as? [[String:Any]],rows.count<=5,
            let display=data["display"] as? Bool else{return false}
        let boolKeys=["reducedMotion","hidePet","hideCosmetics","publicProfile"]
        guard boolKeys.allSatisfy({selected[$0] is Bool}) else{return false}
        for (field,control,known) in appearanceOptions(){
            guard let ids=available[field] as? [String],!ids.isEmpty,Set(ids).isSubset(of:Set(known)),
                Set(ids).count==ids.count,ids.contains(known[0]),let choice=selected[field] as? String,known.contains(choice) else{return false}
            let choices=known.filter{ids.contains($0)}
            control.removeAllItems();control.addItems(withTitles:choices)
            control.selectItem(withTitle:choices.contains(choice) ? choice:known[0])
        }
        reduced.state=(selected["reducedMotion"] as? Bool)==true ? .on:.off
        hide.state=(selected["hidePet"] as? Bool)==true ? .on:.off
        hideCosmetics.state=(selected["hideCosmetics"] as? Bool)==true ? .on:.off
        publicProfile.state=(selected["publicProfile"] as? Bool)==true ? .on:.off
        achievementPublic.state=display ? .on:.off;canShareAchievements=display || !rows.isEmpty
        achievementDetails.stringValue=achievementSummary(rows,own:true)
        guard renderCosmeticPreview(c,view:companionPreview,details:companionDetails) else{return false}
        if let held=c["held"] as? [String],!held.isEmpty{companionDetails.stringValue += "\nSome saved selections are held; only available options are shown. Nothing was changed."}
        recognitionLoaded=true;return true
    }
    private func renderLivingCompanion(_ r:[String:Any]){
        clearLivingCompanion()
        guard let data=r["data"] as? [String:Any] else{return}
        if let c=data["cosmetics"] as? [String:Any]{
            if !renderCosmeticPreview(c,view:livingCompanionPreview,details:livingCompanionDetails){clearLivingCompanion()}
        }
        if let rows=data["achievements"] as? [[String:Any]],!rows.isEmpty{
            livingAchievementDetails.stringValue=achievementSummary(rows,own:false);livingAchievementDetails.isHidden=false
        }
    }
    private func livingColor(_ value:String)->NSColor?{
        guard value.count==7,value.first=="#",value==value.uppercased(),value.dropFirst().allSatisfy({$0.isHexDigit}),let n=Int(value.dropFirst(),radix:16) else{return nil}
        return NSColor(srgbRed:CGFloat((n>>16)&255)/255,green:CGFloat((n>>8)&255)/255,blue:CGFloat(n&255)/255,alpha:1)
    }
    private func colorLiteral(_ color:NSColor)->String?{
        guard let rgb=color.usingColorSpace(.sRGB) else{return nil}
        let red=Int((rgb.redComponent*255).rounded()),green=Int((rgb.greenComponent*255).rounded()),blue=Int((rgb.blueComponent*255).rounded())
        guard [red,green,blue].allSatisfy({(0...255).contains($0)}) else{return nil}
        return String(format:"#%02X%02X%02X",red,green,blue)
    }
    private func strokeCount(){livingStrokeCount.stringValue="\(livingStrokes.count) / 16 strokes"}
    private func defaultLivingEditor(){
        livingTitle.stringValue="My Paradise";livingSignature.stringValue=""
        livingAccent.color=livingColor("#8C1D2C")!;livingBackground.color=livingColor("#FAF2F2")!
        livingStrokeColor.color=livingAccent.color;livingLayout.selectItem(withTitle:"classic")
        livingLicense.selectItem(withTitle:"CC-BY-4.0");livingReduced.state = .on
        livingWidth.stringValue="4";livingPoints.stringValue="";livingStrokes=[];strokeCount()
    }
    private func clearLivingState(){
        clearLivingCompanion()
        livingPrevious=nil;livingOrigin=nil;livingPublic=nil;livingAttachedLicense=nil;livingLoaded=false
        defaultLivingEditor();livingTitle.stringValue="";livingOtherActor.stringValue=""
        livingPreview.clear();livingIdentity.stringValue="No local profile selected."
    }
    private func loadLivingEditor(_ design:[String:Any])->Bool{
        guard Set(design.keys)==Set(["title","signature","accent","background","layout","strokes","reducedMotion"]),
            let title=design["title"] as? String,!title.isEmpty,title.utf8.count<=80,
            let signature=design["signature"] as? String,signature.utf8.count<=160,
            let accent=design["accent"] as? String,let a=livingColor(accent),
            let background=design["background"] as? String,let b=livingColor(background),
            let layout=design["layout"] as? String,["classic","studio","compact"].contains(layout),
            let strokes=design["strokes"] as? [[String:Any]],strokes.count<=16,
            let reduced=design["reducedMotion"] as? Bool else{return false}
        var total=0
        for stroke in strokes{
            guard Set(stroke.keys)==Set(["color","width","points"]),
                let color=stroke["color"] as? String,livingColor(color) != nil,
                let width=stroke["width"] as? Int,(1...24).contains(width),
                let points=stroke["points"] as? [[String:Any]],(1...64).contains(points.count) else{return false}
            total+=points.count;guard total<=256 else{return false}
            for point in points{
                guard Set(point.keys)==Set(["x","y"]),let x=point["x"] as? Int,let y=point["y"] as? Int,
                    (0...1000).contains(x),(0...1000).contains(y) else{return false}
            }
        }
        livingTitle.stringValue=title;livingSignature.stringValue=signature;livingAccent.color=a;livingBackground.color=b
        livingStrokeColor.color=a;livingLayout.selectItem(withTitle:layout);livingReduced.state=reduced ? .on:.off
        livingStrokes=strokes;strokeCount();return true
    }
    private func livingDesign()->[String:Any]?{
        let title=livingTitle.stringValue,signature=livingSignature.stringValue
        guard title.utf8.allSatisfy({(32...126).contains($0)}),signature.utf8.allSatisfy({(32...126).contains($0)}),!title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,title.utf8.count<=80,
            signature.utf8.count<=160,let accent=colorLiteral(livingAccent.color),let background=colorLiteral(livingBackground.color),
            let layout=livingLayout.titleOfSelectedItem else{status.stringValue="Enter a title, short signature and two opaque colors.";return nil}
        return ["title":title,"signature":signature,"accent":accent,"background":background,"layout":layout,"strokes":livingStrokes,"reducedMotion":livingReduced.state == .on]
    }
    private func profileRecord(_ r:[String:Any])->[String:Any]?{
        guard let data=r["data"] as? [String:Any] else{return nil}
        if data.keys.contains("profile"){return data["profile"] as? [String:Any]}
        return data
    }
    private func showLivingAvailability(_ r:[String:Any]){
        let data=r["data"] as? [String:Any]
        let availability=(data?["availability"] as? [String:Any]) ?? (r["availability"] as? [String:Any])
        if let n=availability?["localRetentions"] as? Int{output.string="Verified local copies: \(n). No live peer count or availability guarantee."}
    }
    private func readLiving(){
        guard let owner=selectedActor else{return}
        call(["command":"living-profile"]){r in
            guard r["ok"] as? Bool == true,self.selectedActor==owner else{self.show(r);return}
            self.livingPublic=nil;self.livingPrevious=nil;self.livingOrigin=nil;self.livingAttachedLicense=nil;self.livingLoaded=false
            self.livingPreview.clear();self.clearLivingCompanion();self.defaultLivingEditor()
            if let record=self.profileRecord(r){
                guard record["actor"] as? String==owner,let id=record["id"] as? String,
                    let design=record["design"] as? [String:Any],self.loadLivingEditor(design),
                    self.livingPreview.setDesign(design) else{self.clearLivingState();self.status.stringValue="Invalid stored profile; editor held.";return}
                self.livingPrevious=id;self.livingOrigin=record["origin"] as? [String:Any]
                if let license=record["license"] as? String,license != "private"{self.livingAttachedLicense=license;self.livingLicense.selectItem(withTitle:license)}
                let visibility=record["visibility"] as? String ?? "private"
                self.livingIdentity.stringValue="Your local key: \(owner) · Saved \(visibility) design"
                if visibility=="public"{self.livingPublic=record;self.showLivingAvailability(r)}
                self.renderLivingCompanion(r)
                self.status.stringValue="Saved design loaded."
            }else{
                guard r["data"] is NSNull || (r["data"] as? [String:Any])?["profile"] is NSNull else{self.clearLivingState();self.status.stringValue="Profile response unavailable; editor held.";return}
                self.livingIdentity.stringValue="Your local key: \(owner) · No saved design"
                self.status.stringValue="Start with a private design; nothing is published."
            }
            self.livingLoaded=true;self.refreshButtons()
        }
    }
    @objc func reloadLiving(){guard confirm("Reload saved living profile?","Unsaved editor changes will be discarded; the saved profile is unchanged.") else{return};readLiving()}
    @objc func replayLiving(){livingPreview.replay()}
    private func appendStroke(_ points:[[String:Int]]){
        let total=livingStrokes.reduce(0){sum,item in sum+((item["points"] as? [[String:Any]])?.count ?? 0)}
        guard livingStrokes.count<16,(1...64).contains(points.count),total+points.count<=256,
            let width=Int(livingWidth.stringValue),(1...24).contains(width),
            let color=colorLiteral(livingStrokeColor.color) else{status.stringValue="Stroke limits: 16 strokes, 256 points total, width 1–24.";return}
        livingStrokes.append(["color":color,"width":width,"points":points]);strokeCount();status.stringValue="Stroke added to private editor. Preview to review it."
    }
    @objc func addLivingStroke(){
        var points:[[String:Int]]=[]
        for part in livingPoints.stringValue.split(separator:";"){
            let pair=part.split(separator:",")
            guard pair.count==2,let x=Int(String(pair[0]).trimmingCharacters(in:.whitespaces)),
                let y=Int(String(pair[1]).trimmingCharacters(in:.whitespaces)),(0...1000).contains(x),(0...1000).contains(y) else{status.stringValue="Use x,y pairs between 0 and 1000, separated by semicolons.";return}
            points.append(["x":x,"y":y])
            if points.count>64{status.stringValue="A stroke supports at most 64 points.";return}
        }
        appendStroke(points)
    }
    @objc func addLivingFlourish(){appendStroke([["x":90,"y":670],["x":230,"y":280],["x":390,"y":580],["x":560,"y":360],["x":740,"y":570],["x":910,"y":260]])}
    @objc func undoLivingStroke(){if !livingStrokes.isEmpty{livingStrokes.removeLast();strokeCount();status.stringValue="Last private editor stroke removed."}}
    @objc func importLivingDraft(){
        guard livingLoaded,let draft=readPublicJSON("Select a declarative design-only JSON draft"),loadLivingEditor(draft) else{status.stringValue="Draft refused: expected bounded design-only JSON. No identity or commands accepted.";return}
        livingPreview.clear();clearLivingCompanion();livingIdentity.stringValue="Imported editable design · Not saved or published"
        livingPublic=nil;refreshButtons();status.stringValue="Draft loaded into editor. Preview or explicitly save after review."
    }
    private func cancelLiving(_ text:String){call(["command":"cancel"]){_ in self.status.stringValue=text}}
    private func confirmLiving(_ title:String,_ exact:String)->Bool{
        let a=NSAlert();a.messageText=title;a.informativeText="Review the exact declarative design, visibility, license and digest. No executable code or permissions are included."
        let pane=NSScrollView(frame:NSRect(x:0,y:0,width:480,height:220))
        let details=NSTextView(frame:pane.bounds);details.isEditable=false;details.isSelectable=true
        details.isVerticallyResizable=true;details.autoresizingMask=[.width];details.textContainer?.widthTracksTextView=true
        details.font = .monospacedSystemFont(ofSize:11,weight:.regular);details.string=exact
        pane.hasVerticalScroller=true;pane.documentView=details;a.accessoryView=pane
        a.addButton(withTitle:"Approve exact design");a.addButton(withTitle:"Cancel")
        return a.runModal() == .alertFirstButtonReturn
    }
    private func prepareLiving(visibility:String,commit:Bool){
        guard livingLoaded,let owner=selectedActor,let design=livingDesign() else{return}
        let publicLicense=livingLicense.titleOfSelectedItem ?? "CC-BY-4.0"
        // A remix's source license remains selected. The backend enforces origin
        // and version continuity; the editor never invents a source actor.
        let license=livingAttachedLicense ?? (visibility=="private" ? "private":publicLicense)
        let previous:Any=livingPrevious.map{$0 as Any} ?? NSNull()
        let origin:Any=livingOrigin.map{$0 as Any} ?? NSNull()
        let action:[String:Any]=["command":"living-profile-save","previous":previous,"visibility":visibility,"design":design,"origin":origin,"license":license]
        call(["command":"prepare","action":action]){r in
            guard r["ok"] as? Bool == true,let token=r["token"] as? String,let digest=r["digest"] as? String,
                let data=r["data"] as? [String:Any],let validated=data["design"] as? [String:Any],
                self.selectedActor==owner,self.livingPreview.setDesign(validated),
                let bytes=try? JSONSerialization.data(withJSONObject:data,options:[.prettyPrinted,.sortedKeys]),
                bytes.count<=32768,let exact=String(data:bytes,encoding:.utf8) else{
                self.show(r)
                if r["token"] is String{self.cancelLiving("Invalid reviewed design; no changes applied.")}
                return
            }
            self.livingPublic=nil;self.clearLivingCompanion();self.livingIdentity.stringValue="Your local key: \(owner) · Exact \(visibility) preview"
            self.output.string=exact
            if !commit{self.cancelLiving("Preview ready. Nothing saved or published.");return}
            let heading=visibility=="public" ? "Publish this public profile?" : "Save this private profile?"
            guard self.confirmLiving(heading,exact+"\nDigest: "+digest) else{self.cancelLiving("Cancelled; no changes applied.");return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true]){result in
                guard result["ok"] as? Bool == true else{self.show(result);return}
                self.readLiving()
            }
        }
    }
    @objc func previewLiving(){prepareLiving(visibility:"private",commit:false)}
    @objc func saveLivingPrivate(){prepareLiving(visibility:"private",commit:true)}
    @objc func publishLivingPublic(){prepareLiving(visibility:"public",commit:true)}
    @objc func viewLivingPublic(){
        let target=livingOtherActor.stringValue
        guard target.count==64,target.allSatisfy({$0.isHexDigit}),target==target.lowercased() else{status.stringValue="Enter the exact 64-character public key fingerprint.";return}
        call(["command":"living-profile","actor":target]){r in
            self.livingPublic=nil;self.livingPreview.clear();self.clearLivingCompanion()
            guard r["ok"] as? Bool == true else{self.show(r);return}
            guard let record=self.profileRecord(r),record["actor"] as? String==target,
                record["visibility"] as? String=="public",let design=record["design"] as? [String:Any],
                self.livingPreview.setDesign(design) else{self.status.stringValue="No visible public profile for that key.";self.refreshButtons();return}
            self.livingPublic=record;self.livingIdentity.stringValue="Public local profile · Key: \(target)"
            self.status.stringValue="Public design viewed. Your editor is unchanged.";self.output.string="Public design · "+(record["license"] as? String ?? "License unavailable")
            self.showLivingAvailability(r);self.renderLivingCompanion(r);self.refreshButtons()
        }
    }
    @objc func remixLiving(){
        guard livingLoaded,livingPrevious==nil,let record=livingPublic,let owner=selectedActor,
            let actor=record["actor"] as? String,actor != owner,let id=record["id"] as? String,
            let license=record["license"] as? String,["CC0-1.0","CC-BY-4.0"].contains(license),
            let design=record["design"] as? [String:Any],
            confirm("Start an attributed remix?","Source key: \(actor)\nExact version: \(id)\nLicense: \(license). Nothing is saved by starting this editor.") else{return}
        guard loadLivingEditor(design) else{status.stringValue="Source design cannot be edited.";return}
        livingOrigin=["actor":actor,"id":id];livingAttachedLicense=license;livingLicense.selectItem(withTitle:license)
        livingPublic=nil;livingPreview.clear();clearLivingCompanion();livingIdentity.stringValue="Private remix editor · Source \(actor)"
        refreshButtons();status.stringValue="Remix staged, with attribution. Review before publishing."
    }
    @objc func seedLiving(){
        guard let r=livingPublic,let actor=r["actor"] as? String,let id=r["id"] as? String,
            confirm("Keep this public design locally?","Retain the exact version for one hour. Confirm your retention rights. This is not peer-wide seeding.") else{return}
        mutate(["command":"living-profile-seed","actor":actor,"releaseId":id,"rightsConfirmed":true,"expiresAt":Int(Date().timeIntervalSince1970*1000)+3600000])
    }
    @objc func unseedLiving(){
        guard let r=livingPublic,let actor=r["actor"] as? String,let id=r["id"] as? String else{return}
        mutate(["command":"living-profile-unseed","actor":actor,"releaseId":id])
    }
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
    @objc func recover(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=false;guard p.runModal() == .OK,let url=p.url,let file=try? FileHandle(forReadingFrom:url) else{return};defer{try? file.close()};guard let bytes=try? file.read(upToCount:256*1024+1),bytes.count<=256*1024,let old=secretPrompt("Recovery package passphrase"),let next=secretPrompt("New local vault passphrase"),confirm("Restore only into empty vault?","Existing vaults are never replaced. Workspace files must be restored independently.") else{return};call(["command":"recover","recovery":bytes.base64EncodedString(),"passphrase":old,"newPassphrase":next,"approved":true]){r in self.show(r);if r["unlocked"] as? Bool == true{self.accountStatus()}}}
    func windowWillClose(_ notification:Notification){bridge.close();NSApp.terminate(nil)}
}
private func nativeLivingSmoke(_ args:[String])->Bool{
    // Only called by package QA with a new synthetic owner-only root.
    guard (3...4).contains(args.count),
        let first=try? LocalSocialBridge(node:args[0],script:args[1],root:args[2],appStoreRoot:args.count==4 ? args[3]:nil) else{return false}
    let secret="synthetic-living-profile-smoke-only"
    func ask(_ bridge:LocalSocialBridge,_ request:[String:Any])->[String:Any]?{
        var result:[String:Any]?
        bridge.send(request){result=$0}
        let end=Date().addingTimeInterval(12)
        while result==nil && Date()<end{_ = RunLoop.current.run(mode:.default,before:Date().addingTimeInterval(0.02))}
        return result
    }
    func apply(_ bridge:LocalSocialBridge,_ action:[String:Any])->[String:Any]?{
        guard let review=ask(bridge,["command":"prepare","action":action]),review["ok"] as? Bool==true,
            let token=review["token"] as? String,let digest=review["digest"] as? String else{return nil}
        return ask(bridge,["command":"confirm","token":token,"digest":digest,"approved":true])
    }
    defer{first.close()}
    guard ask(first,["command":"unlock","passphrase":secret,"create":true,"approved":true])?["ok"] as? Bool==true,
        let registration=apply(first,["command":"register","type":"paradise-human"]),registration["ok"] as? Bool==true,
        let identity=registration["data"] as? [String:Any],let actor=identity["selected"] as? String else{return false}
    // Verify only free choices appear before any earned evidence, then save
    // a deliberate synthetic appearance preference without changing identity.
    guard let recognition=ask(first,["command":"recognition"]),recognition["ok"] as? Bool==true,
        let rd=recognition["data"] as? [String:Any],let cosmetics=rd["cosmetics"] as? [String:Any],
        let available=cosmetics["available"] as? [String:Any],let badges=available["badge"] as? [String],
        badges==["none"],(rd["achievements"] as? [[String:Any]])?.isEmpty==true else{return false}
    let freeChoices:[String:Any]=["palette":"paper","banner":"ribbon","badge":"none","petColor":"rose","accessory":"bow","animation":"still","reducedMotion":true,"hidePet":false,"hideCosmetics":false,"publicProfile":true]
    guard apply(first,["command":"cosmetics-select","choices":freeChoices])?["ok"] as? Bool==true else{return false}
    func companionAppearance(_ bridge:LocalSocialBridge)->Bool{
        guard let response=ask(bridge,["command":"living-profile"]),response["ok"] as? Bool==true,
            let data=response["data"] as? [String:Any],let cosmetics=data["cosmetics"] as? [String:Any],
            cosmetics["scope"] as? String=="cosmetic-only",let assets=cosmetics["assets"] as? [String:Any],
            (assets["petColor"] as? [String:Any])?["fill"] as? String=="#C75B79",
            (assets["accessory"] as? [String:Any])?["shape"] as? String=="bow" else{return false}
        return true
    }
    let design:[String:Any]=["title":"Synthetic living profile","signature":"Approved local smoke","accent":"#8C1D2C","background":"#FAF2F2","layout":"studio","strokes":[["color":"#8C1D2C","width":4,"points":[["x":100,"y":200],["x":900,"y":800]]]],"reducedMotion":true]
    let preview=LivingProfileView(frame:NSRect(x:0,y:0,width:420,height:190))
    let window=NSWindow(contentRect:preview.frame,styleMask:[.titled,.closable],backing:.buffered,defer:false)
    window.title="Synthetic living profile smoke";window.isReleasedWhenClosed=false;window.contentView=preview
    window.center();window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)
    defer{preview.clear();window.orderOut(nil)}
    guard window.isVisible,preview.setDesign(design),LivingProfileView.selfTest() else{return false}
    _=RunLoop.current.run(mode:.default,before:Date().addingTimeInterval(0.1))
    func current(_ bridge:LocalSocialBridge)->[String:Any]?{
        guard let r=ask(bridge,["command":"living-profile"]),r["ok"] as? Bool==true,let data=r["data"] as? [String:Any] else{return nil}
        return data.keys.contains("profile") ? data["profile"] as? [String:Any]:data
    }
    let privateAction:[String:Any]=["command":"living-profile-save","previous":NSNull(),"visibility":"private","license":"private","origin":NSNull(),"design":design]
    guard apply(first,privateAction)?["ok"] as? Bool==true,
        let privateProfile=current(first),privateProfile["visibility"] as? String=="private",let prior=privateProfile["id"] as? String else{return false}
    let publicAction:[String:Any]=["command":"living-profile-save","previous":prior,"visibility":"public","license":"CC-BY-4.0","origin":NSNull(),"design":design]
    guard apply(first,publicAction)?["ok"] as? Bool==true,let published=current(first),published["visibility"] as? String=="public",
        let publishedID=published["id"] as? String,publishedID != prior,companionAppearance(first),
        ask(first,["command":"lock"])?["ok"] as? Bool==true,
        let second=try? LocalSocialBridge(node:args[0],script:args[1],root:args[2],appStoreRoot:args.count==4 ? args[3]:nil) else{return false}
    defer{second.close()}
    guard ask(second,["command":"unlock","passphrase":secret,"create":false,"approved":true])?["ok"] as? Bool==true,
        ask(second,["command":"select","actor":actor,"approved":true])?["ok"] as? Bool==true,
        let restored=current(second),restored["id"] as? String==publishedID,
        let restoredDesign=restored["design"] as? [String:Any],preview.setDesign(restoredDesign),companionAppearance(second),
        ask(second,["command":"lock"])?["ok"] as? Bool==true else{return false}
    preview.clear()
    print("PASS: native profile renderer and real signed private/save/publish/reopened vault bridge.")
    return true
}
@main struct LocalSocialEntry {
    static func main(){
        let a=Array(CommandLine.arguments.dropFirst())
        let app=NSApplication.shared
        if a==["--living-profile-self-test"]{guard LivingProfileView.selfTest() else{exit(3)};print("PASS: bounded living profile renderer self-test");exit(0)}
        if a.first=="--living-profile-smoke"{app.setActivationPolicy(.regular);guard nativeLivingSmoke(Array(a.dropFirst())) else{exit(4)};exit(0)}
        guard (3...5).contains(a.count) else{exit(2)}
        let route=a.count>=4 ? a[3]:"feed"
        guard LocalSocialPanel.routes.contains(route),let bridge=try? LocalSocialBridge(node:a[0],script:a[1],root:a[2],appStoreRoot:a.count==5 ? a[4]:nil) else{exit(2)}
        app.setActivationPolicy(.regular)
        let panel=LocalSocialPanel(bridge:bridge,route:route)
        panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true);app.run()
    }
}
