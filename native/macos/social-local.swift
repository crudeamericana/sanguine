import AppKit
import AVFoundation
import CryptoKit
import Foundation
import Darwin

// Trusted local native panel. The fixed child is not a web server or a fixture.
// Passphrases travel only in the private stdin pipe, never argv, env, output or logs.
final class LocalSocialBridge {
    let rootPath:String
    private let process=Process(), input=Pipe(), output=Pipe()
    var child:Process{process}
    var isRunning:Bool{process.isRunning}
    private let lifecycleLock=NSLock()
    private var stopping=false
    private var stopRequested:Bool{lifecycleLock.lock();defer{lifecycleLock.unlock()};return stopping}
    @discardableResult private func markStopping()->Bool{
        lifecycleLock.lock();defer{lifecycleLock.unlock()}
        guard !stopping else{return false};stopping=true;return true
    }
    private func stopProcess(){
        markStopping()
        if process.isRunning{process.terminate()}
    }
    private let worker=DispatchQueue(label:"paradise.local.social.pipe")
    private var buffer=Data()
    private var closed=false
    private static let frameLimit=512*1024
    private let timeoutSeconds:UInt64
    init(node:String,script:String,root:String,appStoreRoot:String?=nil,timeoutSeconds:UInt64=45)throws{
        self.timeoutSeconds=max(1,min(120,timeoutSeconds))
        self.rootPath=root
        process.executableURL=URL(fileURLWithPath:node)
        process.arguments=[script,root]+(appStoreRoot.map{[$0]} ?? []);process.currentDirectoryURL=URL(fileURLWithPath:root)
        process.environment=["PATH":"/usr/bin:/bin","HOME":root,"BLOOD_OFFLINE":"1","BLOOD_TOOLCHAIN_AUTO":"0"]
        process.standardInput=input;process.standardOutput=output;process.standardError=FileHandle.nullDevice
        try process.run()
        let writeFD=input.fileHandleForWriting.fileDescriptor,readFD=output.fileHandleForReading.fileDescriptor
        guard fcntl(writeFD,F_SETFL,O_NONBLOCK) != -1,fcntl(readFD,F_SETFL,O_NONBLOCK) != -1,
            fcntl(writeFD,F_SETNOSIGPIPE,1) != -1 else{if process.isRunning{process.terminate()};throw NSError(domain:"Paradise",code:6)}
    }
    private func ready(_ fd:Int32,_ events:Int16,deadline:UInt64)throws{
        while true{
            let now=DispatchTime.now().uptimeNanoseconds
            guard now<deadline else{throw NSError(domain:"Paradise",code:7)}
            let millis=Int32(min(1000,(deadline-now+999_999)/1_000_000))
            var p=pollfd(fd:fd,events:events,revents:0)
            let n=Darwin.poll(&p,1,millis)
            if n == 0 || (n<0 && errno==EINTR){continue}
            guard n>0,(p.revents & events) != 0 else{throw NSError(domain:"Paradise",code:8)}
            return
        }
    }
    private func failClosed(){
        guard !closed else{return}
        closed=true;buffer.removeAll();try? input.fileHandleForWriting.close()
        try? output.fileHandleForReading.close()
        stopProcess()
    }
    func send(_ request:[String:Any],completion:@escaping ([String:Any])->Void){
        worker.async{
            var reply:[String:Any]=["ok":false,"unlocked":false,"text":"Local service unavailable."]
            do{
                guard !self.closed,!self.stopRequested,self.process.isRunning else{throw NSError(domain:"Paradise",code:1)}
                var bytes=try JSONSerialization.data(withJSONObject:request)
                defer{bytes.resetBytes(in:0..<bytes.count)}
                guard bytes.count<=Self.frameLimit else{throw NSError(domain:"Paradise",code:2)}
                let deadline=DispatchTime.now().uptimeNanoseconds+self.timeoutSeconds*1_000_000_000
                let writeFD=self.input.fileHandleForWriting.fileDescriptor,readFD=self.output.fileHandleForReading.fileDescriptor
                bytes.append(10)
                var offset=0
                while offset<bytes.count{
                    try self.ready(writeFD,Int16(POLLOUT),deadline:deadline)
                    let n=bytes.withUnsafeBytes{raw in Darwin.write(writeFD,raw.baseAddress!.advanced(by:offset),raw.count-offset)}
                    if n<0 && (errno==EINTR || errno==EAGAIN){continue}
                    guard n>0 else{throw NSError(domain:"Paradise",code:3)}
                    offset+=n
                }
                while !self.buffer.contains(10){
                    try self.ready(readFD,Int16(POLLIN),deadline:deadline)
                    var chunk=[UInt8](repeating:0,count:16384)
                    let n=chunk.withUnsafeMutableBytes{raw in Darwin.read(readFD,raw.baseAddress!,raw.count)}
                    if n<0 && (errno==EINTR || errno==EAGAIN){continue}
                    guard n>0,self.buffer.count+n<=Self.frameLimit+1 else{throw NSError(domain:"Paradise",code:3)}
                    self.buffer.append(contentsOf:chunk.prefix(n))
                }
                guard let i=self.buffer.firstIndex(of:10),i-self.buffer.startIndex<=Self.frameLimit else{throw NSError(domain:"Paradise",code:4)}
                let line=Data(self.buffer[..<i]);self.buffer.removeSubrange(...i)
                guard self.buffer.isEmpty else{throw NSError(domain:"Paradise",code:9)}
                guard let obj=try JSONSerialization.jsonObject(with:line) as? [String:Any] else{throw NSError(domain:"Paradise",code:5)}
                reply=obj
            }catch{self.failClosed()}
            DispatchQueue.main.async{completion(reply)}
        }
    }
    // Normal close is serialized after the one bounded in-flight response.
    // EOF is the graceful vault/state lease-release path; never SIGTERM first.
    // If this worker stalls, the launcher may send the child its graceful
    // SIGTERM after a bounded wait (the real bridge also drains on signal).
    func close(){
        guard markStopping() else{return}
        worker.async{
            guard !self.closed else{return}
            self.closed=true;self.buffer.removeAll()
            try? self.input.fileHandleForWriting.close()
            try? self.output.fileHandleForReading.close()
        }
    }
}
// Selected input can be a FIFO, link or special file. Open nonblocking,
// require a regular file and read only the exact bounded size.
private func readSelectedRegular(_ path:String,limit:Int)->Data?{
    guard limit>0 else{return nil}
    let fd=open(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
    guard fd>=0 else{return nil}
    let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? handle.close()}
    var before=stat(),after=stat()
    guard fstat(fd,&before)==0,(before.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG),
        before.st_size>0,before.st_size<=Int64(limit),
        let data=try? handle.read(upToCount:Int(before.st_size)+1),data.count==Int(before.st_size),
        fstat(fd,&after)==0,after.st_size==before.st_size else{return nil}
    return data
}
// Bounded trusted-host raster only. Never use NSImage(data:) or a PNG decoder.
private func communityRaster(_ value:[String:Any])->NSImage?{
    guard let width=value["width"] as? Int,let height=value["height"] as? Int,
        (1...128).contains(width),(1...128).contains(height),
        let encoded=value["rgbaBase64"] as? String else{return nil}
    let count=width*height*4
    guard encoded.utf8.count==((count+2)/3)*4,
        let pixels=Data(base64Encoded:encoded),pixels.count==count,
        pixels.base64EncodedString()==encoded else{return nil}
    guard let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width,pixelsHigh:height,
        bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,
        bitmapFormat:.alphaNonpremultiplied,bytesPerRow:width*4,bitsPerPixel:32),
        let dest=rep.bitmapData else{return nil}
    pixels.copyBytes(to:dest,count:count)
    let image=NSImage(size:NSSize(width:width,height:height))
    image.addRepresentation(rep)
    return image
}
private func validProfilePCM(_ bytes:Data)->Bool{
    guard bytes.count>44,bytes.count<=4*1024*1024 else{return false}
    func word(_ i:Int)->Int{Int(bytes[i]) | (Int(bytes[i+1]) << 8)}
    func dword(_ i:Int)->Int{word(i) | (word(i+2) << 16)}
    func tag(_ i:Int,_ text:String)->Bool{bytes.subdata(in:i..<(i+4))==Data(text.utf8)}
    guard tag(0,"RIFF"),dword(4)==bytes.count-8,tag(8,"WAVE"),tag(12,"fmt "),dword(16)==16,word(20)==1,
        tag(36,"data"),dword(40)==bytes.count-44,word(34)==16 else{return false}
    let channels=word(22),rate=dword(24),align=word(32),length=dword(40)
    return (channels==1 || channels==2) && [22050,44100,48000].contains(rate) &&
        align==channels*2 && dword(28)==rate*align && length>0 && length%align==0 && length<=rate*align*30
}
private func profilePCMSelfTest()->Bool{
    let silence=Data([82,73,70,70,38,0,0,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,68,172,0,0,136,88,1,0,2,0,16,0,100,97,116,97,2,0,0,0,0,0])
    var broken=silence;broken[20]=3
    return validProfilePCM(silence) && !validProfilePCM(broken) && !validProfilePCM(Data(silence.dropLast()))
}
private func communityRasterSelfTest()->Bool{
    let pixel=Data([255,0,0,255]).base64EncodedString()
    let valid:[String:Any]=["width":1,"height":1,"rgbaBase64":pixel]
    guard let image=communityRaster(valid),image.size==NSSize(width:1,height:1),
        let rep=image.representations.first as? NSBitmapImageRep,let bytes=rep.bitmapData,
        bytes[0]==255,bytes[1]==0,bytes[3]==255 else{return false}
    return communityRaster(["width":129,"height":1,"rgbaBase64":pixel])==nil &&
        communityRaster(["width":1,"height":2,"rgbaBase64":pixel])==nil &&
        communityRaster(["width":1,"height":1,"rgbaBase64":"!!!!!!!!"])==nil
}
// Supervised by the launcher. No named socket, filesystem capability or credential transfer.
final class AppearancePipe {
    private var live:Bool
    private var sequence=0
    private let onRemix:(()->Bool)?
    private let onAppearance:(([String:Any]?)->Bool)?
    init(enabled:Bool,onRemix:(()->Bool)?=nil,onAppearance:(([String:Any]?)->Bool)?=nil){
        self.onRemix=onRemix;self.onAppearance=onAppearance
        var info=stat()
        live=enabled && fstat(STDOUT_FILENO,&info)==0 && (info.st_mode & mode_t(S_IFMT))==mode_t(S_IFIFO)
        if live{live=fcntl(STDOUT_FILENO,F_SETFL,O_NONBLOCK) != -1 && fcntl(STDOUT_FILENO,F_SETNOSIGPIPE,1) != -1}
    }
    func send(_ cosmetics:[String:Any]?)->Bool{emit(kind:cosmetics==nil ? "clear":"appearance",cosmetics:cosmetics)}
    func openRemix()->Bool{emit(kind:"remix",cosmetics:nil)}
    private func emit(kind:String,cosmetics:[String:Any]?)->Bool{
        // Same-process presentation callbacks carry only the existing vetted
        // cosmetic recipe or the fixed private-draft route, never a host request.
        if kind=="remix",let callback=onRemix{return callback()}
        if kind != "remix",let callback=onAppearance{return callback(cosmetics)}
        guard live,sequence<Int.max-1 else{return false}
        sequence+=1
        var frame:[String:Any]=["version":1,"kind":kind,"sequence":sequence]
        if let cosmetics=cosmetics{frame["cosmetics"]=cosmetics}
        guard var bytes=try? JSONSerialization.data(withJSONObject:frame,options:[.sortedKeys]),bytes.count<2048 else{return false}
        bytes.append(10)
        let count=bytes.withUnsafeBytes{Darwin.write(STDOUT_FILENO,$0.baseAddress,bytes.count)}
        if count != bytes.count{live=false;Darwin.close(STDOUT_FILENO);return false}
        return true
    }
    func clear(){_ = send(nil)}
}
// A local, inert layout sketch. Controls only select a validated literal widget.
final class CommunityBoardSketch:NSView {
    private var cards:[NSButton]=[]
    private var positions:[NSRect]=[]
    var onSelect:((Int)->Void)?
    override var isFlipped:Bool{true}
    func clear(){for card in cards{card.removeFromSuperview()};cards=[];positions=[];isHidden=true}
    func setWidgets(_ widgets:[[String:Any]]){
        clear()
        guard (1...4).contains(widgets.count) else{return}
        for (index,item) in widgets.enumerated(){
            let title=item["title"] as? String ?? "Widget"
            let card=NSButton(title:title,target:self,action:#selector(selectCard(_:)))
            card.tag=index;card.setAccessibilityLabel("Inspect widget "+String(index+1)+": "+title);card.lineBreakMode = .byTruncatingTail
            let fallback=NSRect(x:CGFloat(index%2)*0.5,y:CGFloat(index/2)*0.5,width:0.5,height:0.5)
            if let r=item["rect"] as? [String:Int],let x=r["x"],let y=r["y"],let w=r["w"],let h=r["h"]{positions.append(NSRect(x:CGFloat(x)/1000,y:CGFloat(y)/1000,width:CGFloat(w)/1000,height:CGFloat(h)/1000))}else{positions.append(fallback)}
            cards.append(card);addSubview(card)
        }
        isHidden=false;needsLayout=true
    }
    override func layout(){
        super.layout()
        for (index,card) in cards.enumerated(){
            let r=positions[index]
            card.frame=NSRect(x:r.minX*bounds.width+2,y:r.minY*bounds.height+2,width:max(1,r.width*bounds.width-4),height:max(1,r.height*bounds.height-4))
        }
    }
    @objc private func selectCard(_ sender:NSButton){guard cards.indices.contains(sender.tag),cards[sender.tag]===sender else{return};onSelect?(sender.tag)}
    static func selfTest()->Bool{
        let sketch=CommunityBoardSketch(frame:NSRect(x:0,y:0,width:420,height:160))
        sketch.setWidgets([["title":"One","rect":["x":0,"y":0,"w":500,"h":500]],["title":"Two","rect":["x":500,"y":500,"w":500,"h":500]]])
        sketch.layout()
        var selected:Int?;sketch.onSelect={selected=$0}
        guard sketch.cards.count==2,sketch.cards[0].frame.maxX<sketch.cards[1].frame.minX,sketch.cards[0].frame.maxY<sketch.cards[1].frame.minY else{return false}
        sketch.selectCard(sketch.cards[1]);guard selected==1 else{return false}
        sketch.clear();return sketch.cards.isEmpty && sketch.isHidden
    }
}
// Presentation-only card draws in its effective appearance; no network,
// file or mutation capabilities on the view.
private final class CommunityPostCard:NSStackView {
    var selected=false{didSet{needsDisplay=true}}
    override func draw(_ dirtyRect:NSRect){
        let rect=bounds.insetBy(dx:0.5,dy:0.5)
        if rect.width>0,rect.height>0{
            let path=NSBezierPath(roundedRect:rect,xRadius:ParadiseTheme.radius,yRadius:ParadiseTheme.radius)
            ParadiseTheme.surface.setFill();path.fill()
            (selected ? ParadiseTheme.accent:ParadiseTheme.border).setStroke()
            path.lineWidth=1;path.stroke()
        }
        super.draw(dirtyRect)
    }
    override func viewDidChangeEffectiveAppearance(){super.viewDidChangeEffectiveAppearance();needsDisplay=true}
}

// A new tab begins at its visible heading, not the bottom of the document.
// Feed selection/return scroll origins remain in the same local clip space.
private final class CommunityScrollDocument:NSView{override var isFlipped:Bool{true}}
// Measure the actual editable text, not its placeholder. Bound layout work to
// the review protocol's maximum notice size; this never truncates submitted text.
private final class CommunityReviewField:NSTextField{
    private var heightRule:NSLayoutConstraint?
    var onHeightChange:(()->Void)?
    func enableWrappedReview(){
        cell?.wraps=true;cell?.isScrollable=false
        let rule=heightAnchor.constraint(equalToConstant:60);rule.isActive=true;heightRule=rule
    }
    override func textDidChange(_ notification:Notification){
        super.textDidChange(notification);updateReviewHeight()
    }
    override func textDidEndEditing(_ notification:Notification){
        super.textDidEndEditing(notification);updateReviewHeight()
    }
    override func layout(){super.layout();updateReviewHeight()}
    private func updateReviewHeight(){
        guard let rule=heightRule,bounds.width>40 else{return}
        let exact=(currentEditor() as? NSTextView)?.string ?? stringValue
        let sample=String(exact.prefix(8192))
        let style=NSMutableParagraphStyle();style.lineBreakMode = .byWordWrapping
        let size=(sample as NSString).boundingRect(with:NSSize(width:max(24,bounds.width-20),height:16000),options:[.usesLineFragmentOrigin,.usesFontLeading],attributes:[.font:font ?? NSFont.systemFont(ofSize:ParadiseTheme.bodySize),.paragraphStyle:style]).height
        let next=max(60,min(16000,ceil(size)+24))
        guard abs(rule.constant-next)>0.5 else{return}
        rule.constant=next;onHeightChange?()
    }
    static func selfTest()->Bool{
        let field=CommunityReviewField(frame:NSRect(x:0,y:0,width:280,height:60))
        field.enableWrappedReview()
        let exact=String(repeating:"Exact notice without truncation LongUnbrokenIdentifier0123456789 ",count:18)
        field.stringValue=exact;field.updateReviewHeight()
        guard field.stringValue==exact,let tall=field.heightRule?.constant,tall>60,tall<16000 else{return false}
        field.setFrameSize(NSSize(width:720,height:60));field.updateReviewHeight()
        guard let wide=field.heightRule?.constant,wide<tall,field.stringValue==exact else{return false}
        field.stringValue="";field.updateReviewHeight()
        return field.heightRule?.constant==60
    }
}
final class LocalSocialPanel:NSObject,NSWindowDelegate,NSTabViewDelegate,AVAudioPlayerDelegate{
    static let routes=["account","feed","profile","repositories","rooms","appearance","review"]
    let tabs=NSTabView()
    private var hostedTabHeight:NSLayoutConstraint?
    private let feedList=NSStackView()
    private let repositoryList=NSStackView(),repositoryDetail=NSStackView(),repositoryRows=NSStackView()
    private let roomList=NSStackView(),roomDetail=NSStackView(),roomRows=NSStackView(),roomMessages=NSStackView()
    private let repositorySummary=NSTextField(wrappingLabelWithString:""),repositoryHistory=NSTextField(wrappingLabelWithString:"")
    private let roomSummary=NSTextField(wrappingLabelWithString:"")
    private let reviewContext=NSTextField(wrappingLabelWithString:"Select a repository before preparing a draft.")
    private let reviewDescription=CommunityReviewField()
    private let libraryExactPanel=NSStackView()
    private let libraryExactDisclosure=NSButton(title:"Reviewed releases & exact controls",target:nil,action:nil)
    private var repositoryContextName:String?
    private let repositoryBack=NSButton(title:"Back to repositories",target:nil,action:nil),roomBack=NSButton(title:"Back to rooms",target:nil,action:nil)
    private var repositoryKeys:[String]=[],roomKeys:[String]=[]
    private var repositorySelection:String?,roomSelection:String?
    private weak var repositoryOrigin:NSButton?,roomOrigin:NSButton?
    private var repositoryScroll:NSPoint?,roomScroll:NSPoint?
    private var libraryRowButtons:[NSButton]=[]

    private let vaultGate=NSStackView(),identityGate=NSStackView(),profileEditor=NSStackView(),recoveryPanel=NSStackView()
    private let recoveryDisclosure=NSButton(title:"Recovery & backup",target:nil,action:nil)
    private let detailsDisclosure=NSButton(title:"Technical details",target:nil,action:nil)
    private weak var detailsScroll:NSScrollView?
    private let communitySelectionBody=NSTextField(wrappingLabelWithString:"")
    private let communitySelectionMeta=NSTextField(wrappingLabelWithString:"")
    private var desiredRoute:String
    private var selectedActor:String?
    private var identityRoutePending=true
    private var tabTransition=false
    private var vaultButtons:[NSButton]=[],lockedButtons:[NSButton]=[]
    let window:NSWindow
    let contentSurface=NSView()
    private let hosted:Bool
    private var hostedVisible:Bool
    private var presentationGeneration:UInt64=0
    private var searchGeneration:UInt64=0
    private var searchPageActor:String?
    private var needsHostedRefresh=false
    private var needsHostedCancel=false
    private var hostedValidation=false
    private var reviewing=false
    private var hostStatusSeen=false
    private let onSearchInvalidated:(()->Void)?
    private var miniaturizeObserver:NSObjectProtocol?
    private var presentationActive:Bool{!hosted || (hostedVisible && contentSurface.window===window)}
    var canLeaveHostedRoute:Bool{!busy && !reviewing && !hostedValidation}
    private var presentationReady:Bool{presentationActive && !hostedValidation && !needsHostedRefresh}
    var hasHostedSurface:Bool{hosted && presentationReady && !closing && bridge.isRunning && hostStatusSeen}
    let bridge:LocalSocialBridge
    private let appearancePipe:AppearancePipe
    let status=NSTextField(wrappingLabelWithString:"Locked. Your workspace is private.")
    let accountTitle=NSTextField(labelWithString:"Unlock your workspace")
    let accountGuide=NSTextField(wrappingLabelWithString:"Create a vault on your first visit, or unlock your existing vault.")
    let profileName=NSTextField(),profileBio=NSTextField()
    let profileTitle=NSTextField(labelWithString:"Local profile")
    let profileGuide=NSTextField(wrappingLabelWithString:"Select an identity to set its display name and short bio.")
    let livingTitle=NSTextField(),livingSignature=NSTextField(),livingOtherActor=NSTextField()
    let livingAccent=NSColorWell(frame:.zero),livingBackground=NSColorWell(frame:.zero),livingStrokeColor=NSColorWell(frame:.zero)
    let livingLayout=NSPopUpButton(),livingLicense=NSPopUpButton(),livingWidth=NSTextField(),livingPoints=NSTextField()
    let livingAnimation=NSPopUpButton(),livingDuration=NSPopUpButton()
    private var livingAnimationExplicit=false
    let livingReduced=NSButton(checkboxWithTitle:"Reduce motion",target:nil,action:nil)
    let livingPreview=LivingProfileView(frame:.zero)
    private let livingDraftPreview=LivingProfileView(frame:.zero)
    private var drawingActor:String?
    let livingIdentity=NSTextField(wrappingLabelWithString:"No local profile selected.")
    let profileAvatar=NSImageView(),profileBanner=NSImageView(),communityRasterView=NSImageView()
    let profileMediaStatus=NSTextField(wrappingLabelWithString:"Load local avatar and banner explicitly. No remote image is fetched.")
    private var profileMediaActor:String?
    private var profileAudioID:String?,profileAudioPlayer:AVAudioPlayer?
    private var profileAudioPlay:NSButton?,profileAudioStop:NSButton?,profileAudioSet:NSButton?
    private let profileAudioTitle=NSTextField(wrappingLabelWithString:"No local profile audio selected.")
    private var profileClearButtons:[NSButton]=[],communityMediaButtons:[NSButton]=[]
    let livingStrokeCount=NSTextField(labelWithString:"0 strokes")
    private var livingLoaded=false
    private var livingPrevious:String?,livingOrigin:[String:Any]?,livingPublic:[String:Any]?,livingAttachedLicense:String?
    private var livingStrokes:[[String:Any]]=[]
    private var livingActions:[NSButton]=[]
    private var profileDisclosures:[(NSButton,NSStackView)]=[]
    private var displayedPreviewCaption:NSTextField?,draftPreviewCaption:NSTextField?
    private var livingRemix:NSButton?,livingSeed:NSButton?,livingUnseed:NSButton?
    let output=NSTextView()
    let pass=NSSecureTextField()
    let actor=NSComboBox()
    let message=NSTextField(),feedQuery=NSTextField(),postID=NSComboBox(),replyText=NSTextField()
    let feedMode=NSPopUpButton()
    let communityRows=NSStackView(),communityContext=NSStackView()
    private let communityContextClose=NSButton(title:"Back to feed",target:nil,action:nil)
    private weak var selectedCardButton:NSButton?
    private var feedScrollOrigin:NSPoint?
    private let communityCreationSection=NSStackView()
    private let communityLayoutPreviewCard=NSStackView()
    let communityLayoutPreview=NSTextField(wrappingLabelWithString:"")
    private let creationWidgetPicker=NSPopUpButton()
    private let creationBoardSketch=CommunityBoardSketch(frame:.zero)
    private let creationWidgetDetail=NSTextField(wrappingLabelWithString:"")
    private var creationPreviewWidgets:[[String:Any]]=[]
    private var creationPreviewID:String?
    let communitySelectionLabel=NSTextField(wrappingLabelWithString:"Select a post to see its creator and available actions.")
    let communityPortfolio=NSPopUpButton()
    private let communityNext=NSButton(title:"Next page",target:nil,action:nil)
    private var communityCards:[[String:Any]]=[],communityWorks:[[String:Any]]=[]
    private var communitySelected:[String:Any]?,communityCreation:[String:Any]?
    private var communityCursor:[String:Any]?,communityPageCursor:[String:Any]?,communityMode="",communityQuery=""
    private var communityPostActions:[NSButton]=[],communityCreatorActions:[NSButton]=[],communityCreationActions:[NSButton]=[]
    private var communityPortfolioOpen:NSButton?,communityUse:NSButton?,communityRemix:NSButton?,communityDownload:NSButton?,communityReveal:NSButton?,communityLike:NSButton?,communityPortfolioMore:NSButton?
    private var communityPortfolioCursor:[String:Any]?,communityPortfolioActor:String?
    private struct CreationLocalState {
        let id:String,digest:String,available:Bool,savedCopy:String,retainedUntil:Int?,retentionEligible:Bool,capsuleEligible:Bool
        init?(_ value:[String:Any]){
            guard let id=value["creationId"] as? String,let digest=value["digest"] as? String,
                [id,digest].allSatisfy({$0.count==64 && $0==$0.lowercased() && $0.allSatisfy{$0.isHexDigit}}),
                let available=value["available"] as? Bool,let saved=value["savedCopy"] as? String,["verified","none","unavailable"].contains(saved),
                let eligible=value["retentionEligible"] as? Bool,let capsule=value["capsuleEligible"] as? Bool,value["localOnly"] as? Bool==true else{return nil}
            self.id=id;self.digest=digest;self.available=available;self.savedCopy=saved;self.retainedUntil=value["retainedUntil"] as? Int;self.retentionEligible=eligible;self.capsuleEligible=capsule
        }
        var retained:Bool{retainedUntil.map{Double($0)>Date().timeIntervalSince1970*1000} ?? false}
        var summary:String{
            let bytes=available ? "Verified local creation bytes":"Local creation bytes unavailable"
            let copy=savedCopy=="verified" ? "Exact saved file verified":(savedCopy=="none" ? "No verified saved file":"Saved file check unavailable")
            let keep:String
            if let until=retainedUntil,retained{keep="Your temporary retention until "+Date(timeIntervalSince1970:Double(until)/1000).formatted(date:.abbreviated,time:.shortened)}
            else{keep="No active retention by this identity"}
            return [bytes,copy,keep].joined(separator:" · ")
        }
    }
    private var communityLocalState:CreationLocalState?
    private let communityLocalStatus=NSTextField(wrappingLabelWithString:"Check local availability to verify exact creation bytes.")
    private let communityLocalCheck=NSButton(title:"Check local availability",target:nil,action:nil)
    private let communityLocalReveal=NSButton(title:"Reveal verified saved file",target:nil,action:nil)
    private let communityCapsuleExport=NSButton(title:"Save signed transfer…",target:nil,action:nil)
    private let communityCapsuleReveal=NSButton(title:"Reveal signed transfer",target:nil,action:nil)
    private let communityCapsuleGuide=NSTextField(wrappingLabelWithString:"Send the saved file yourself. The recipient can verify the original key and review the inert tool in Canvas.")
    private var communityCapsulePath:String?,communityCapsuleID:String?
    private let communityLibraryGuide=NSTextField(wrappingLabelWithString:"")
    private let communityFeedHeading=NSTextField(labelWithString:"Your feed")
    private let communityFeedResults=NSTextField(labelWithString:"Posts")
    private let communityFeedComposer=NSStackView()
    private let communityLibraryPublish=NSButton(title:"Publish a creation…",target:nil,action:nil)
    private var communityPreviewButton:NSButton?,communitySeedButton:NSButton?,communityUnseedButton:NSButton?
    private var communityAvailable:Bool?,communityExportPath:String?,communityExportCreationID:String?,communityRemixSource:String?
    private var pendingCanvasExport:CanvasExportReceipt?,pendingCanvasActor:String?
    private let canvasPublishContext=NSStackView()
    private let canvasPublishCaption=NSTextField(wrappingLabelWithString:"")
    private let canvasPublishReview=NSButton(title:"Review Canvas publication…",target:nil,action:nil)
    private let canvasParentReview=NSButton(title:"Review signed parent…",target:nil,action:nil)
    private var canvasParentAdmitted=false
    private let canvasPublishCancel=NSButton(title:"Cancel draft",target:nil,action:nil)
    let repository=NSTextField(),descriptionField=NSTextField(),repositoryID=NSComboBox(),draftID=NSComboBox(),reviewID=NSTextField(),approvalDigest=NSTextField()
    let reviewerKey=NSTextField(),reviewLicense=NSTextField(),reviewDigest=NSTextField()
    private let reviewNotice=CommunityReviewField(),reviewAttribution=CommunityReviewField()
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
    private var busy=false,unlocked=false,closing=false
    private var mutators:[NSButton]=[]
    init(bridge:LocalSocialBridge,route:String="feed",appearancePipeEnabled:Bool=false,
         hostedIn:NSWindow?=nil,onRemix:(()->Bool)?=nil,onAppearance:(([String:Any]?)->Bool)?=nil,onSearchInvalidated:(()->Void)?=nil){
        hosted=hostedIn != nil;hostedVisible=hostedIn==nil
        window=hostedIn ?? NSWindow(contentRect:NSRect(x:0,y:0,width:880,height:640),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        appearancePipe=AppearancePipe(enabled:appearancePipeEnabled && hostedIn==nil,onRemix:hostedIn==nil ? nil:onRemix,onAppearance:hostedIn==nil ? nil:onAppearance)
        self.onSearchInvalidated=onSearchInvalidated
        self.bridge=bridge;self.desiredRoute=Self.routes.contains(route) ? route:"feed";super.init()
        NotificationCenter.default.addObserver(self,selector:#selector(applicationHidden(_:)),name:NSApplication.didHideNotification,object:nil)
        if !hosted{window.title="Paradise · Community";window.delegate=self;window.minSize=NSSize(width:740,height:580);window.backgroundColor=ParadiseTheme.background}
        else{miniaturizeObserver=NotificationCenter.default.addObserver(forName:NSWindow.didMiniaturizeNotification,object:window,queue:.main){[weak self] _ in self?.stopProfileAudio()}}
        let heading=NSTextField(labelWithString:"Community");heading.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);heading.textColor=ParadiseTheme.heading;heading.setAccessibilityLabel("Community")
        let notice=NSTextField(wrappingLabelWithString:"Find people and creations on this device. Your work stays private until you share it. A local key identifies an account, not a verified person.");notice.font = .systemFont(ofSize:ParadiseTheme.bodySize);notice.textColor=ParadiseTheme.secondary
        pass.placeholderString="Local passphrase (16+ UTF-8 bytes)";actor.placeholderString="Choose or paste your local identity ID";actor.completes=false;actor.setAccessibilityLabel("Local identity");pass.setAccessibilityLabel("Vault passphrase");profileName.placeholderString="Display name (80 UTF-8 bytes maximum)";profileBio.placeholderString="Short bio (256 UTF-8 bytes maximum)";message.placeholderString="What's on your mind?"
        reviewerKey.placeholderString="Independently verified reviewer key fingerprint";reviewLicense.placeholderString="License identifier";reviewNotice.placeholderString="Exact license notice";reviewAttribution.placeholderString="Author attribution";reviewDigest.placeholderString="Exact reviewed composer digest";repository.placeholderString="Repository name";descriptionField.placeholderString="Description";repositoryID.placeholderString="Repository ID";draftID.placeholderString="Reviewed draft ID";reviewID.placeholderString="Independent review ID";approvalDigest.placeholderString="Exact review digest"
        roomName.placeholderString="Room name";roomID.placeholderString="Room ID";roomText.placeholderString="Private room message";releaseID.placeholderString="Exact release ID";widgetID.placeholderString="Local tool ID (lowercase)";widgetTitle.placeholderString="Tool title";widgetText.placeholderString="Literal text for your tool"
        for combo in [repositoryID,draftID,roomID,releaseID,postID]{combo.completes=false}
        feedMode.addItems(withTitles:hosted ? ["All","Following","Discover","Offline creations"]:["All","Following","Discover"]);feedQuery.placeholderString="Search local posts";feedQuery.target=self;feedQuery.action=#selector(feed);feedMode.target=self;feedMode.action=#selector(feed);postID.placeholderString="Selected post ID";replyText.placeholderString="Write a reply"
        for preview in [companionPreview,livingCompanionPreview]{
            preview.widthAnchor.constraint(equalToConstant:148).isActive=true;preview.heightAnchor.constraint(equalToConstant:102).isActive=true
            preview.setAccessibilityLabel("Local cosmetic companion appearance preview");preview.isHidden=true
        }
        livingCompanionDetails.isHidden=true;livingAchievementDetails.isHidden=true
        communityRows.orientation = .vertical;communityRows.alignment = .leading;communityRows.spacing=ParadiseTheme.spaceMD
        communityContext.orientation = .vertical;communityContext.alignment = .leading;communityContext.spacing=ParadiseTheme.spaceMD
        communitySelectionLabel.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);communitySelectionLabel.textColor=ParadiseTheme.heading
        communityPortfolio.setAccessibilityLabel("Creator portfolio work")
        let likeButton=button("Like…",#selector(toggleCommunityLike)),repostButton=button("Repost…",#selector(repost)),repliesButton=button("Read replies",#selector(thread)),replyButton=button("Reply…",#selector(replyPost))
        communityPostActions=[likeButton,repostButton,repliesButton,replyButton];communityLike=likeButton
        let creatorButton=button("View creator",#selector(viewCommunityCreator))
        communityCreatorActions=[creatorButton]
        let openWork=button("Open work",#selector(openCommunityPortfolioWork));communityPortfolioOpen=openWork
        let moreWork=button("More work",#selector(nextCommunityPortfolioPage));communityPortfolioMore=moreWork
        let detailButton=button("Creation details",#selector(viewCommunityCreation))
        let previewButton=button("Preview",#selector(previewCommunityCreation))
        let useButton=button("Use locally…",#selector(useCommunityCreation))
        let remixButton=button("Remix in Canvas…",#selector(remixCommunityCreation))
        let downloadButton=button("Download…",#selector(downloadCommunityCreation))
        let seedButton=button(hosted ? "Keep for 1 hour…":"Keep local copy…",#selector(seedCommunityCreation))
        let unseedButton=button(hosted ? "Stop retention…":"Stop keeping copy…",#selector(unseedCommunityCreation))
        communityCreationActions=[detailButton,previewButton,useButton,remixButton,downloadButton,seedButton,unseedButton]
        communityUse=useButton;communityRemix=remixButton;communityDownload=downloadButton
        communityPreviewButton=previewButton;communitySeedButton=seedButton;communityUnseedButton=unseedButton
        communityLocalStatus.setAccessibilityLabel("Verified creation availability");communityLocalStatus.textColor=ParadiseTheme.secondary
        communityLocalCheck.target=self;communityLocalCheck.action=#selector(checkCreationLocalState)
        communityLocalReveal.target=self;communityLocalReveal.action=#selector(revealVerifiedCreationExport)
        communityCapsuleExport.target=self;communityCapsuleExport.action=#selector(exportSignedCreation)
        communityCapsuleReveal.target=self;communityCapsuleReveal.action=#selector(revealSignedCreation)
        communityCapsuleGuide.textColor=ParadiseTheme.secondary
        let revealButton=button(hosted ? "Reveal last saved file":"Reveal saved file",#selector(revealCommunityExport));communityReveal=revealButton
        configureRaster(communityRasterView,width:240,height:180,label:"Selected creation image preview")
        communityLayoutPreview.font = .systemFont(ofSize:ParadiseTheme.bodySize,weight:.medium)
        communityLayoutPreview.maximumNumberOfLines=0;communityLayoutPreview.isHidden=true
        communityLayoutPreview.setAccessibilityLabel("Literal layout preview")
        communityLayoutPreview.wantsLayer=false
        communityLayoutPreviewCard.orientation = .vertical;communityLayoutPreviewCard.alignment = .leading
        communityLayoutPreviewCard.edgeInsets=NSEdgeInsets(top:12,left:12,bottom:12,right:12)
        communityLayoutPreviewCard.wantsLayer=true;communityLayoutPreviewCard.layer?.cornerRadius=ParadiseTheme.radius
        communityLayoutPreviewCard.addArrangedSubview(communityLayoutPreview);communityLayoutPreviewCard.isHidden=true
        communityLayoutPreview.widthAnchor.constraint(lessThanOrEqualToConstant:580).isActive=true
        creationWidgetPicker.target=self;creationWidgetPicker.action=#selector(selectCreationPreviewWidget);creationWidgetPicker.isHidden=true
        creationWidgetPicker.setAccessibilityLabel("Inspect creation widget")
        creationBoardSketch.widthAnchor.constraint(equalToConstant:420).isActive=true;creationBoardSketch.heightAnchor.constraint(equalToConstant:160).isActive=true;creationBoardSketch.isHidden=true
        creationBoardSketch.onSelect={[weak self] index in guard let self=self,self.creationPreviewWidgets.indices.contains(index) else{return};self.creationWidgetPicker.selectItem(at:index);self.selectCreationPreviewWidget()}
        creationWidgetDetail.isHidden=true;creationWidgetDetail.maximumNumberOfLines=16;creationWidgetDetail.setAccessibilityLabel("Read-only widget content")
        let avatarButton=button("Use as avatar…",#selector(setProfileAvatar))
        let bannerButton=button("Use as banner…",#selector(setProfileBanner))
        communityMediaButtons=[avatarButton,bannerButton]
        let audioButton=button("Use as profile audio…",#selector(setProfileAudio));profileAudioSet=audioButton
        // The same protected actions remain reachable. Ordinary posts do not display
        // unrelated creation controls; an available saved-file location stays separate.
        communityCreationSection.orientation = .vertical;communityCreationSection.alignment = .leading;communityCreationSection.spacing=ParadiseTheme.spaceSM
        let creationViews:[NSView]=[section("Creation"),communityLocalStatus,rowButtons([communityLocalCheck,communityLocalReveal]),rowButtons([detailButton,previewButton]),rowButtons([useButton,remixButton,downloadButton]),rowButtons([communityCapsuleExport,communityCapsuleReveal]),communityCapsuleGuide,
            communityLayoutPreviewCard,creationBoardSketch,creationWidgetPicker,creationWidgetDetail,communityRasterView,rowButtons([avatarButton,bannerButton,audioButton]),
            rowButtons([seedButton,unseedButton]),label("Download saves an exact file. Temporary retention is separate, expires and does not start network seeding. Stopping retention does not delete saved files.")]
        for view in creationViews{communityCreationSection.addArrangedSubview(view);if let field=view as? NSTextField{field.widthAnchor.constraint(lessThanOrEqualToConstant:650).isActive=true}}
        communityCreationSection.isHidden=true
        communityContextClose.target=self;communityContextClose.action=#selector(dismissCommunityContext);communityContextClose.setAccessibilityLabel("Close post details and return to feed")
        communitySelectionBody.font = .systemFont(ofSize:ParadiseTheme.bodySize);communitySelectionBody.textColor=ParadiseTheme.text
        communitySelectionBody.isSelectable=true;communitySelectionBody.setAccessibilityLabel("Selected post content")
        communitySelectionMeta.font = .systemFont(ofSize:ParadiseTheme.metadataSize);communitySelectionMeta.textColor=ParadiseTheme.secondary
        let contextViews:[NSView]=[communityContextClose,communitySelectionLabel,communitySelectionBody,communitySelectionMeta,communityCreationSection,rowButtons([creatorButton,repliesButton]),rowButtons([likeButton,repostButton]),replyText,replyButton,
            row("Creator's work",communityPortfolio),rowButtons([openWork,moreWork])]
        for view in contextViews{communityContext.addArrangedSubview(view);if let field=view as? NSTextField{field.widthAnchor.constraint(lessThanOrEqualTo:communityContext.widthAnchor).isActive=true}}
        for field in [communitySelectionLabel,communitySelectionBody,communitySelectionMeta]{field.widthAnchor.constraint(equalTo:communityContext.widthAnchor).isActive=true}
        communityNext.target=self;communityNext.action=#selector(nextCommunityPage);communityNext.setAccessibilityLabel("Next page of local community posts")
        let postButton=button("Post…",#selector(post)),publishButton=button("Publish a creation…",#selector(openPublishComposer)),admitButton=button("Admit signed parent…",#selector(admitSignedParent))
        if hosted{ParadiseTheme.styleButton(postButton,emphasized:true)}
        let home:NSView
        if hosted{
            feedMode.setAccessibilityLabel("Feed filter")
            feedQuery.widthAnchor.constraint(greaterThanOrEqualToConstant:220).isActive=true
            let refreshFeed=button("Refresh",#selector(feed))
            let filters=NSStackView(views:[feedMode,feedQuery,refreshFeed]);filters.orientation = .horizontal;filters.spacing=ParadiseTheme.spaceSM
            communityLibraryGuide.textColor=ParadiseTheme.secondary;communityLibraryGuide.isHidden=true;communityLibraryGuide.setAccessibilityLabel("Offline creations guide")
            for h in [communityFeedHeading,communityFeedResults]{h.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);h.textColor=ParadiseTheme.text}
            communityLibraryPublish.target=self;communityLibraryPublish.action=#selector(openPublishComposer);communityLibraryPublish.isHidden=true
            configureGroup(communityFeedComposer,[section("Share something"),message,rowButtons([postButton,publishButton]),admitButton,label("Publish an owned CC0 file or reviewed Canvas layout. Admit a received signed parent before publishing its private remix. Local preview and exact approval come first.")])
            configureGroup(feedList,[communityFeedHeading,filters,communityLibraryGuide,communityFeedComposer,communityLibraryPublish,communityFeedResults,communityRows,communityNext])
            communityFeedComposer.widthAnchor.constraint(equalTo:feedList.widthAnchor).isActive=true
            message.widthAnchor.constraint(equalTo:communityFeedComposer.widthAnchor).isActive=true
            communityRows.widthAnchor.constraint(equalTo:feedList.widthAnchor).isActive=true
            communityLibraryGuide.widthAnchor.constraint(equalTo:feedList.widthAnchor).isActive=true
            canvasPublishCaption.font = .systemFont(ofSize:ParadiseTheme.bodySize);canvasPublishCaption.textColor=ParadiseTheme.text
            canvasPublishCaption.setAccessibilityLabel("Reviewed Canvas publication draft")
            canvasPublishReview.target=self;canvasPublishReview.action=#selector(reviewCanvasPublication)
            canvasParentReview.target=self;canvasParentReview.action=#selector(reviewCanvasParent)
            canvasPublishCancel.target=self;canvasPublishCancel.action=#selector(cancelCanvasPublication)
            ParadiseTheme.styleButton(canvasPublishReview,emphasized:true)
            configureGroup(canvasPublishContext,[section("From Canvas"),canvasPublishCaption,rowButtons([canvasParentReview]),rowButtons([canvasPublishReview,canvasPublishCancel])])
            canvasPublishCaption.widthAnchor.constraint(equalTo:canvasPublishContext.widthAnchor).isActive=true;canvasPublishContext.isHidden=true
            home=stack([canvasPublishContext,feedList,communityContext,revealButton],immersive:true)
        }else{
            home=stack([section("Your feed"),row("View",feedMode),feedQuery,button("Refresh",#selector(feed)),section("Share something"),message,rowButtons([postButton,publishButton]),revealButton,communityContext,section("Posts"),communityRows,communityNext])
        }
        livingTitle.placeholderString="Profile canvas title"
        livingSignature.placeholderString="Short literal signature"
        livingOtherActor.placeholderString="Public profile key fingerprint"
        livingWidth.placeholderString="Stroke width 1–24";livingWidth.stringValue="4"
        livingPoints.placeholderString="Points: 100,500; 400,250; 850,650"
        livingLayout.addItems(withTitles:["classic","studio","compact"])
        livingAnimation.addItems(withTitles:["draw","wipe","still"]);livingDuration.addItems(withTitles:["400","800","1600"]);livingDuration.selectItem(withTitle:"1600")
        for control in [livingAnimation,livingDuration]{control.target=self;control.action=#selector(changeLivingAnimation)}
        livingLicense.addItems(withTitles:["CC-BY-4.0","CC0-1.0"])
        for control:NSControl in [livingTitle,livingSignature,livingAccent,livingBackground,livingLayout,livingReduced]{control.target=self;control.action=#selector(refreshLivingDraftAction)}
        livingAccent.color=NSColor(srgbRed:0.55,green:0.11,blue:0.17,alpha:1)
        livingBackground.color=NSColor(srgbRed:0.98,green:0.95,blue:0.95,alpha:1)
        livingStrokeColor.color=livingAccent.color;livingReduced.state = .on
        livingPreview.widthAnchor.constraint(equalToConstant:420).isActive=true
        livingPreview.heightAnchor.constraint(equalToConstant:190).isActive=true
        livingPreview.setAccessibilityLabel("Living profile preview");if hosted{livingPreview.isHidden=true}
        livingDraftPreview.widthAnchor.constraint(equalToConstant:420).isActive=true
        livingDraftPreview.heightAnchor.constraint(equalToConstant:190).isActive=true
        livingDraftPreview.setAccessibilityLabel("Private drawing surface")
        livingDraftPreview.isHidden=true
        livingDraftPreview.enableDrawing(brush:{[weak self] in
            guard let self=self,self.unlocked,self.livingLoaded,!self.busy,let owner=self.selectedActor,
                let width=Int(self.livingWidth.stringValue),(1...24).contains(width),
                let color=self.colorLiteral(self.livingStrokeColor.color),self.livingStrokes.count<16 else{return nil}
            let total=self.livingStrokes.reduce(0){$0+(($1["points"] as? [[String:Any]])?.count ?? 0)}
            guard total<256 else{return nil};self.drawingActor=owner
            return (color:color,width:width,pointLimit:min(64,256-total))
        },commit:{[weak self] points,brush in
            guard let self=self else{return};defer{self.drawingActor=nil}
            guard self.unlocked,self.livingLoaded,!self.busy,self.selectedActor != nil,self.selectedActor==self.drawingActor,
                self.colorLiteral(self.livingStrokeColor.color)==brush.color,Int(self.livingWidth.stringValue)==brush.width else{return}
            self.appendStroke(points)
        },undo:{[weak self] in
            guard let self=self,self.unlocked,self.livingLoaded,!self.busy,self.selectedActor != nil else{return}
            self.undoLivingStroke()
        })
        livingIdentity.cell?.lineBreakMode = .byCharWrapping;livingIdentity.font = .systemFont(ofSize:ParadiseTheme.metadataSize);livingIdentity.textColor=ParadiseTheme.secondary
        let previewDraft=button("Preview draft",#selector(previewLiving))
        let savePrivate=button("Save privately…",#selector(saveLivingPrivate))
        let publishPublic=button("Publish profile…",#selector(publishLivingPublic))
        let importDraft=button("Import agent design…",#selector(importLivingDraft))
        let addStroke=button("Add stroke",#selector(addLivingStroke))
        let flourish=button("Add flourish",#selector(addLivingFlourish))
        let undoStroke=button("Undo stroke",#selector(undoLivingStroke))
        livingActions=[previewDraft,savePrivate,publishPublic,importDraft,addStroke,flourish,undoStroke]
        let remix=button("Remix displayed design…",#selector(remixLiving))
        let seedProfile=button("Keep local copy…",#selector(seedLiving))
        let stopProfile=button("Stop local retention…",#selector(unseedLiving))
        livingRemix=remix;livingSeed=seedProfile;livingUnseed=stopProfile
        configureRaster(profileAvatar,width:80,height:80,label:"Local profile avatar")
        configureRaster(profileBanner,width:320,height:100,label:"Local profile banner")
        let clearAvatar=button("Remove my avatar…",#selector(clearProfileAvatar))
        let clearBanner=button("Remove my banner…",#selector(clearProfileBanner))
        let clearAudio=button("Remove my audio…",#selector(clearProfileAudio))
        let playAudio=button("Play audio…",#selector(playProfileAudio))
        let stopAudio=button("Stop",#selector(stopProfileAudio))
        profileAudioPlay=playAudio;profileAudioStop=stopAudio
        profileClearButtons=[clearAvatar,clearBanner,clearAudio]
        let savedActions=rowButtons([button("Load my saved profile…",#selector(reloadLiving)),button("Replay preview",#selector(replayLiving))])
        let replayDraft=button("Replay draft",#selector(replayLivingDraft))
        let profile:NSView
        if hosted{
            let media=profileDisclosure("Saved design & local media",[savedActions,livingCompanionPreview,livingCompanionDetails,livingAchievementDetails,section("Local images and sound"),profileMediaStatus,profileBanner,profileAvatar,button("Show local profile media",#selector(loadProfileMedia)),rowButtons([clearAvatar,clearBanner,clearAudio]),profileAudioTitle,rowButtons([playAudio,stopAudio])])
            let explore=profileDisclosure("Explore and remix a public design",[fieldLabel("Public profile key fingerprint"),livingOtherActor,button("View public profile",#selector(viewLivingPublic)),rowButtons([remix,seedProfile,stopProfile])])
            ParadiseTheme.styleButton(savePrivate,emphasized:true)
            let displayed=fieldLabel("Displayed design · saved, public or exact review"),editable=fieldLabel("Your editable private draft");displayedPreviewCaption=displayed;draftPreviewCaption=editable;displayed.isHidden=true
            profile=stack([section("Design your profile"),label("Your editable artwork stays private until you explicitly publish. Profile styles never change app chrome, identity or permissions."),livingIdentity,displayed,livingPreview,editable,livingDraftPreview,livingStrokeCount,fieldLabel("Title"),livingTitle,fieldLabel("Signature"),livingSignature,row("Accent",livingAccent),row("Background",livingBackground),row("Layout",livingLayout),row("Animation",livingAnimation),row("Duration (ms)",livingDuration),livingReduced,rowButtons([replayDraft,flourish,undoStroke]),section("Drawing tools"),row("Stroke color",livingStrokeColor),fieldLabel("Stroke width (1–24)"),livingWidth,fieldLabel("Coordinates (optional)"),livingPoints,label("Drag on the preview to draw. Undo removes one stroke. Coordinates range from 0 to 1000."),addStroke,section("Save and publish"),label("Saving privately does not publish. The public license and exact preview are reviewed before publication."),importDraft,previewDraft,row("Public license",livingLicense),rowButtons([savePrivate,publishPublic]),media,explore],immersive:true)
        }else{
            profile=stack([section("Living profile"),label("Make your profile your own. Drafts stay private until you publish; design never changes your identity or permissions."),livingIdentity,section("Profile images"),profileMediaStatus,profileBanner,profileAvatar,button("Show local profile media",#selector(loadProfileMedia)),rowButtons([clearAvatar,clearBanner,clearAudio]),profileAudioTitle,rowButtons([playAudio,stopAudio]),livingPreview,livingCompanionPreview,livingCompanionDetails,livingAchievementDetails,savedActions,section("Edit your design"),livingTitle,livingSignature,row("Accent",livingAccent),row("Background",livingBackground),row("Layout",livingLayout),row("Animation",livingAnimation),row("Duration (ms)",livingDuration),replayDraft,livingReduced,section("Draw a signature"),livingDraftPreview,livingStrokeCount,row("Stroke color",livingStrokeColor),livingWidth,livingPoints,label("Drag to draw. Undo removes one stroke. You can also add a flourish or type coordinates from 0–1000."),rowButtons([addStroke,flourish,undoStroke]),importDraft,previewDraft,row("Public license",livingLicense),rowButtons([savePrivate,publishPublic]),section("Explore a public design"),livingOtherActor,button("View public profile",#selector(viewLivingPublic)),rowButtons([remix,seedProfile,stopProfile])])
        }
        let work:NSView,review:NSView,rooms:NSView
        if hosted{
            let createRepo=button("Create repository…",#selector(repoCreate)),createRoom=button("Create room…",#selector(roomCreate)),sendRoom=button("Send private message…",#selector(roomSend))
            ParadiseTheme.styleButton(createRepo,emphasized:true);ParadiseTheme.styleButton(createRoom,emphasized:true);ParadiseTheme.styleButton(sendRoom,emphasized:true)
            configureGroup(repositoryRows,[]);configureGroup(roomRows,[]);configureGroup(roomMessages,[])
            configureGroup(repositoryList,[section("Your repositories"),label("Organize your creations locally. Publication always requires independent review."),repositoryRows,button("Refresh repositories",#selector(reposRead)),section("New repository"),repository,descriptionField,createRepo])
            configureGroup(roomList,[section("Your private rooms"),label("Only local authorized membership is shown. No external participants are automatically imported."),roomRows,button("Refresh rooms",#selector(roomsRead)),section("New room"),roomName,createRoom])
            repositoryBack.target=self;repositoryBack.action=#selector(backToRepositories);repositoryBack.setAccessibilityLabel("Back to repositories")
            roomBack.target=self;roomBack.action=#selector(backToRooms);roomBack.setAccessibilityLabel("Back to rooms")
            repositorySummary.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);repositorySummary.textColor=ParadiseTheme.heading
            repositoryHistory.font = .systemFont(ofSize:ParadiseTheme.bodySize);repositoryHistory.textColor=ParadiseTheme.text
            roomSummary.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);roomSummary.textColor=ParadiseTheme.heading
            let draftPanel=NSStackView(),publishPanel=NSStackView(),releasePanel=NSStackView()
            reviewDescription.placeholderString="Description for the reviewed creation";reviewDescription.setAccessibilityLabel("Description for the reviewed creation")
            for field in [reviewDescription,reviewNotice,reviewAttribution]{
                field.enableWrappedReview();field.onHeightChange={[weak self] in self?.refreshHostedTabHeight()}
            }
            configureGroup(draftPanel,[section("Create a private tool"),widgetID,widgetTitle,widgetText,button("Create private local tool…",#selector(createTool)),button("Continue to independent review",#selector(openLibraryReview))])
            configureGroup(publishPanel,[section("Publish a reviewed release"),draftID,reviewID,approvalDigest,button("Publish reviewed release…",#selector(publish))])
            configureGroup(releasePanel,[section("Inspect and use an exact release"),releaseID,rowButtons([button("Inspect release",#selector(inspectRelease)),button("Approve install…",#selector(installRelease))]),label("Retain approved bytes locally; no network seeding starts here."),rowButtons([button("Keep local copy for 1 hour…",#selector(seed)),button("Stop retention…",#selector(unseed))])])
            libraryExactDisclosure.setButtonType(.toggle);libraryExactDisclosure.target=self;libraryExactDisclosure.action=#selector(toggleLibraryExact);libraryExactDisclosure.setAccessibilityLabel("Reviewed releases and exact controls")
            configureGroup(libraryExactPanel,[publishPanel,releasePanel]);libraryExactPanel.isHidden=true
            configureGroup(repositoryDetail,[repositoryBack,repositorySummary,repositoryHistory,draftPanel,libraryExactDisclosure,libraryExactPanel])
            configureGroup(roomDetail,[roomBack,roomSummary,roomMessages,section("Message"),roomText,sendRoom])
            for group in [repositoryList,roomList,repositoryDetail,roomDetail,draftPanel,publishPanel,releasePanel,libraryExactPanel]{
                for view in group.arrangedSubviews where view is NSTextField || view is NSStackView{
                    view.widthAnchor.constraint(equalTo:group.widthAnchor).isActive=true
                    if let field=view as? NSTextField,let hint=field.placeholderString,!hint.isEmpty{field.setAccessibilityLabel(hint)}
                }
            }
            repositoryDetail.isHidden=true;roomDetail.isHidden=true
            work=stack([repositoryList,repositoryDetail],immersive:true)
            rooms=stack([roomList,roomDetail],immersive:true)
            review=stack([section("Independent review"),label("The reviewed draft remains private until its author explicitly publishes. A separately controlled vault is required; a key is not proof of a person."),
                section("1. Verify the independent reviewer"),fieldLabel("Reviewer key fingerprint"),reviewerKey,rowButtons([button("Export signed contact…",#selector(exportContact)),button("Import pinned contact…",#selector(importContact))]),
                section("2. Prepare the exact draft"),reviewContext,label("Choose a repository and create the tool in Repositories. Check the original rights and actual license before signing."),fieldLabel("Description"),reviewDescription,fieldLabel("License identifier"),reviewLicense,fieldLabel("Exact license notice"),reviewNotice,fieldLabel("Author attribution"),reviewAttribution,rowButtons([button("Sign exact review draft…",#selector(stageReviewDraft)),button("Prepare review request…",#selector(prepareReviewRequest))]),
                section("3. Exchange encrypted packets"),label("Create or select the short-lived receive session with the intended independent key."),button("Create receive session file…",#selector(createReviewSession)),button("Seal outgoing packet to session…",#selector(sealReviewPacket)),rowButtons([button("Save encrypted packet…",#selector(saveReviewPacket)),button("Open selected encrypted packet…",#selector(openReviewPacket))]),
                section("4. Inspect and approve"),button("Inspect received review request",#selector(inspectReviewRequest)),fieldLabel("Exact reviewed composer digest"),reviewDigest,rowButtons([button("Approve exact review…",#selector(approveReviewRequest)),button("Import received approval…",#selector(importReviewResponse))]),button("Clear temporary review session",#selector(clearReviewSession))],immersive:true)
        }else{
        work=stack([label("Repository work stays local until deliberate, independently reviewed Publish."),repository,descriptionField,button("Create repository…",#selector(repoCreate)),button("List repositories",#selector(reposRead)),widgetID,widgetTitle,widgetText,button("Create private local tool…",#selector(createTool)),repositoryID,button("Inspect repository",#selector(repoView)),draftID,reviewID,approvalDigest,button("Publish reviewed release…",#selector(publish)),releaseID,button("Inspect release",#selector(inspectRelease)),button("Approve install…",#selector(installRelease)),label("Retain approved bytes locally; no network seeding starts here."),rowButtons([button("Keep local copy for 1 hour…",#selector(seed)),button("Stop retention…",#selector(unseed))])])
        review=stack([label("Independent local review. Exchange signed public contacts and short-lived encrypted files with a separately controlled vault. No proof of unique humans."),reviewerKey,rowButtons([button("Export signed contact…",#selector(exportContact)),button("Import pinned contact…",#selector(importContact))]),label("Use Repositories for the selected repository, tool ID, title and literal text."),reviewLicense,reviewNotice,reviewAttribution,button("Sign exact review draft…",#selector(stageReviewDraft)),button("Prepare review request…",#selector(prepareReviewRequest)),button("Create receive session file…",#selector(createReviewSession)),button("Seal outgoing packet to session…",#selector(sealReviewPacket)),button("Save encrypted packet…",#selector(saveReviewPacket)),button("Open selected encrypted packet…",#selector(openReviewPacket)),button("Inspect received review request",#selector(inspectReviewRequest)),reviewDigest,button("Approve exact review…",#selector(approveReviewRequest)),button("Import received approval…",#selector(importReviewResponse)),button("Clear temporary review session",#selector(clearReviewSession))])
        rooms=stack([label("Private local room. No external participants are automatically imported."),roomName,button("Create room…",#selector(roomCreate)),button("List rooms",#selector(roomsRead)),roomID,button("Open room",#selector(roomView)),roomText,button("Send private message…",#selector(roomSend))])
        }
        for (control,values) in [(palette,["sanguine","paper","ink"]),(banner,["plain","ribbon","release-star"]),(badge,["none","maker","builder","remixer","keeper","collaborator"]),(pet,["sanguine","rose","ink","leaf"]),(accessory,["none","bow","cap","glasses","scarf","friend-pin"]),(animation,["still","blink","celebrate"])]{control.addItems(withTitles:values)}
        reduced.state = .on
        let saveCosmetics=button("Save cosmetic preferences…",#selector(saveAppearance)),saveEvidence=button("Save achievement visibility…",#selector(saveAchievementVisibility))
        appearanceSave=saveCosmetics;achievementSave=saveEvidence
        let companion=stack([section("Companion appearance"),label("Your choices are optional and cosmetic. They do not change identity, AI access or permissions."),companionPreview,companionDetails,rowButtons([button("Refresh appearance",#selector(recognition)),button("Preview earned appearance",#selector(previewEarnedAppearance)),button("Wear in Agent",#selector(wearEarnedAppearance))]),row("Palette",palette),row("Banner",banner),row("Badge",badge),row("Pet color",pet),row("Accessory",accessory),row("Animation",animation),reduced,hide,hideCosmetics,publicProfile,saveCosmetics,section("Contribution evidence"),achievementDetails,achievementPublic,saveEvidence,label("No points, streaks or required activity. Evidence scope is labeled; badges do not establish human identity or trust.")],immersive:hosted)
        let create=button("Create vault…",#selector(createVault),false),open=button("Unlock…",#selector(unlock),false),close=button("Lock",#selector(lock),false),restore=button("Restore empty vault…",#selector(recover),false)
        let createIdentity=button("Create local identity…",#selector(register),false),registerKey=button("Register existing local key…",#selector(registerExisting),false),select=button("Select identity…",#selector(selectActor),false),recoverKey=button("Export encrypted recovery…",#selector(backup),false)
        lockedButtons=[create,open,restore];vaultButtons=[close,createIdentity,registerKey,select,recoverKey]
        accountTitle.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);accountTitle.textColor=ParadiseTheme.text
        profileTitle.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);profileTitle.textColor=ParadiseTheme.text
        accountGuide.textColor=ParadiseTheme.secondary;profileGuide.textColor=ParadiseTheme.secondary
        let account:NSView
        if hosted{
            ParadiseTheme.styleButton(open,emphasized:true);ParadiseTheme.styleButton(createIdentity,emphasized:true)
            configureGroup(vaultGate,[label("Vault passphrase"),pass,rowButtons([create,open])])
            pass.widthAnchor.constraint(equalTo:vaultGate.widthAnchor).isActive=true
            configureGroup(identityGate,[section("Your local identity"),createIdentity,button("Refresh identities",#selector(accountStatus),false),label("Choose an active local key"),actor,rowButtons([select,registerKey]),close])
            actor.widthAnchor.constraint(equalTo:identityGate.widthAnchor).isActive=true
            configureGroup(profileEditor,[profileTitle,profileGuide,label("Display name"),profileName,label("Bio"),profileBio,button("Save local profile…",#selector(saveProfile))])
            profileName.widthAnchor.constraint(equalTo:profileEditor.widthAnchor).isActive=true;profileBio.widthAnchor.constraint(equalTo:profileEditor.widthAnchor).isActive=true
            configureGroup(recoveryPanel,[label("Export encrypted identity recovery separately from workspace data."),recoverKey,restore])
            recoveryDisclosure.target=self;recoveryDisclosure.action=#selector(toggleRecovery)
            recoveryDisclosure.setButtonType(.toggle);recoveryDisclosure.setAccessibilityLabel("Recovery and backup")
            recoveryPanel.isHidden=true
            account=stack([accountTitle,accountGuide,vaultGate,identityGate,profileEditor,recoveryDisclosure,recoveryPanel],immersive:true)
        }else{
            account=stack([accountTitle,accountGuide,label("Vault passphrase"),pass,rowButtons([create,open,close]),section("Identity"),button("Refresh identities",#selector(accountStatus),false),createIdentity,label("Choose an active local key"),actor,rowButtons([select,registerKey]),profileTitle,profileGuide,label("Display name"),profileName,label("Bio"),profileBio,button("Save local profile…",#selector(saveProfile)),section("Recovery"),label("Export encrypted identity recovery separately from workspace data."),recoverKey,restore])
        }
        for (route,name,content) in [("account","Account",account),("feed","Feed",home),("profile","Profile",profile),("repositories","Repositories",work),("rooms","Rooms",rooms),("appearance","Appearance",companion),("review","Review",review)]{let tab=NSTabViewItem(identifier:route);tab.label=name;tab.view=content;tabs.addTabViewItem(tab)}
        tabs.delegate=self
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:"account");tabTransition=false
        if hosted{let height=tabs.heightAnchor.constraint(equalToConstant:320);height.isActive=true;hostedTabHeight=height}
        else{tabs.heightAnchor.constraint(greaterThanOrEqualToConstant:250).isActive=true}
        output.isEditable=false;output.isSelectable=true;output.isHorizontallyResizable=false;output.isVerticallyResizable=true;output.autoresizingMask=[.width];output.textContainer?.widthTracksTextView=true;output.font = .systemFont(ofSize:ParadiseTheme.bodySize);output.textColor=ParadiseTheme.text;output.backgroundColor=ParadiseTheme.surface;output.textContainerInset=NSSize(width:ParadiseTheme.spaceMD,height:ParadiseTheme.spaceSM);output.setAccessibilityLabel("Workspace details");status.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium);status.textColor=ParadiseTheme.text;status.setAccessibilityLabel("Community status")
        let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.documentView=output;scroll.borderType = .bezelBorder;scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:160).isActive=true
        detailsScroll=scroll
        detailsDisclosure.target=self;detailsDisclosure.action=#selector(toggleTechnicalDetails);detailsDisclosure.setButtonType(.toggle)
        detailsDisclosure.setAccessibilityLabel("Show technical details")
        detailsDisclosure.isHidden = !hosted;scroll.isHidden=hosted
        let all=NSStackView(views:[heading,notice,tabs,status,detailsDisclosure,scroll]);all.orientation = .vertical;all.alignment = .leading;all.spacing=ParadiseTheme.spaceMD;all.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG);all.translatesAutoresizingMaskIntoConstraints=false
        let container=contentSurface;container.addSubview(all);NSLayoutConstraint.activate([all.leadingAnchor.constraint(equalTo:container.leadingAnchor),all.trailingAnchor.constraint(equalTo:container.trailingAnchor),all.topAnchor.constraint(equalTo:container.topAnchor),all.bottomAnchor.constraint(equalTo:container.bottomAnchor),tabs.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-2*ParadiseTheme.spaceLG),scroll.widthAnchor.constraint(equalTo:all.widthAnchor,constant:-2*ParadiseTheme.spaceLG),notice.widthAnchor.constraint(equalTo:tabs.widthAnchor),status.widthAnchor.constraint(equalTo:tabs.widthAnchor)])
        if !hosted{window.contentView=container;window.center()}
        clearRecognitionState();clearLivingCompanion();refreshButtons();output.string="Create a vault if this is your first visit, or unlock your existing vault. Nothing is loaded while locked."
        bridge.child.terminationHandler={[weak self] _ in DispatchQueue.main.async{self?.transportEnded()}}
        if !bridge.isRunning{transportEnded()}
    }
    private func transportEnded(){
        guard !closing else{return}
        hostStatusSeen=false;presentationGeneration &+= 1;needsHostedRefresh=false;needsHostedCancel=false;hostedValidation=false
        unlocked=false;busy=false;clearPrivateViews();refreshButtons()
        status.stringValue="Local community host closed. Reopen Paradise to recover."
    }
    private func invalidateHostedSearch(){
        searchGeneration &+= 1
        if hosted{onSearchInvalidated?()}
    }
    func hostedSearchScope()->(actor:String,revision:String)?{
        guard hosted,presentationActive,presentationReady,!closing,bridge.isRunning,!busy,!reviewing,unlocked,let actor=selectedActor,
              routeName()=="feed",!communityCards.isEmpty,searchPageActor==actor,hostStatusSeen else{return nil}
        return (actor,String(searchGeneration))
    }
    private func searchExcerpt(_ raw:String,limit:Int,fallback:String)->String{
        var result="",count=0,pendingSpace=false
        for scalar in raw.unicodeScalars.prefix(1024){
            switch scalar.properties.generalCategory{
            case .control,.format,.surrogate,.lineSeparator,.paragraphSeparator:
                pendingSpace = !result.isEmpty;continue
            default:break
            }
            if CharacterSet.whitespacesAndNewlines.contains(scalar){pendingSpace = !result.isEmpty;continue}
            let bytes=String(scalar).utf8.count
            guard count+bytes+(pendingSpace ? 1:0)<=limit else{break}
            if pendingSpace{result.append(" ");count+=1;pendingSpace=false}
            result.unicodeScalars.append(scalar);count+=bytes
        }
        return result.isEmpty ? fallback:result
    }
    func hostedSearchEntries()->[(id:String,kind:String,title:String,subtitle:String)]{
        guard hostedSearchScope() != nil else{return []}
        // These are the already-rendered cards, not a second graph query.
        // A creator name is visible card context, not a new profile or room index.
        let rows:[(id:String,kind:String,title:String,subtitle:String)]=communityCards.prefix(25).compactMap{item in
            guard let id=item["id"] as? String,!id.isEmpty,id.utf8.count<=128,
                id.utf8.allSatisfy({(48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || [45,46,58,95].contains($0)}) else{return nil}
            let creation=cardCreation(item)
            let kind=creation==nil ? "post":"creation"
            let title=creation?["title"] as? String ?? item["text"] as? String ?? "Post"
            let author=(item["profile"] as? [String:Any])?["name"] as? String ?? String((item["author"] as? String ?? "").prefix(12))
            let context=searchExcerpt(author,limit:160,fallback:"Local signed key")+" · "+(creation==nil ? "Community post":"Community creation")
            return (id,kind,searchExcerpt(title,limit:256,fallback:"Post"),context)
        }
        // Ambiguous visible IDs are not navigable even if ranking is bypassed.
        var counts:[String:Int]=[:]
        for row in rows{counts[row.id,default:0]+=1}
        return rows.filter{counts[$0.id]==1}
    }
    func selectHostedSearchEntry(_ id:String,actor expectedActor:String?=nil,revision expectedRevision:String?=nil)->Bool{
        guard hostedSearchScope() != nil,let index=communityCards.firstIndex(where:{$0["id"] as? String==id}) else{return false}
        guard let scope=hostedSearchScope(),
            expectedActor==scope.actor && expectedRevision==scope.revision,
            hostedSearchEntries().contains(where:{$0.id==id}) else{return false}
        return selectCommunityIndex(index)
    }
    func selectHostedRoute(_ route:String)->Bool{
        guard hosted,!closing,canLeaveHostedRoute,Self.routes.contains(route) else{return false}
        if route==desiredRoute && routeName()==route{return true}
        if route != "feed"{clearCanvasPublication()}
        if route != "profile"{stopProfileAudio()}
        invalidateHostedSearch()
        desiredRoute=route
        if route != "account" && (!unlocked || selectedActor==nil){
            identityRoutePending=true
            tabTransition=true;tabs.selectTabViewItem(withIdentifier:"account");tabTransition=false
            status.stringValue=unlocked ? "Choose your local identity first." : "Unlock your own vault first."
            return true
        }
        identityRoutePending=false
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:route);tabTransition=false
        setTechnicalDetails(false);refreshHostedTabHeight()
        if presentationActive{
            output.string=""
            if route=="account"{accountStatus()}else{refreshRoute(route)}
        }else{needsHostedRefresh=true}
        return true
    }
    func setHostedVisible(_ visible:Bool){
        guard hosted,!closing,visible != hostedVisible else{return}
        hostedVisible=visible;searchPageActor=nil;presentationGeneration &+= 1;invalidateHostedSearch()
        if !visible{
            clearCanvasPublication();pass.stringValue="";communityLocalState=nil;communityCapsulePath=nil;communityCapsuleID=nil
            stopProfileAudio();livingPreview.suspendPresentation();livingDraftPreview.suspendPresentation()
            drawingActor=nil
            // Launcher prevents ordinary route departure while requests or
            // approval dialogs are outstanding. Forced hides still suppress
            // stale responses and all follow-up confirmation UI.
            needsHostedRefresh=true
            if busy || reviewing{needsHostedCancel=true}
        }else if !busy{
            if needsHostedRefresh{refreshHostedState()}
            else if !hostStatusSeen{accountStatus()}
        }
        refreshButtons()
    }
    private func refreshHostedState(){
        guard hosted,presentationActive,!closing,bridge.isRunning,!busy,!reviewing else{return}
        needsHostedRefresh=false;hostedValidation=true;output.string=""
        let cancel=needsHostedCancel;needsHostedCancel=false
        let priorActor=selectedActor,priorRoute=routeName()
        let restoredSelection=communitySelected?["id"] as? String
        let restoredScroll=communityViewport()?.contentView.bounds.origin
        let restoredReturnScroll=feedScrollOrigin
        let mode=communityFeedMode()
        let page=mode==communityMode && feedQuery.stringValue==communityQuery ? communityPageCursor:nil
        // Every return revalidates local identity and refreshes visible feed
        // before old private actions/search become available. Cancel a stale
        // prepared token only if departure interrupted a request or review.
        let readStatus={
            self.call(["command":"status"]){r in
                guard r["ok"] as? Bool==true,r["unlocked"] as? Bool==true,
                      let statusData=r["data"] as? [String:Any],statusData["identities"] is [[String:Any]] else{
                    let preserve=r["ok"] as? Bool==true && r["unlocked"] as? Bool==false && !self.unlocked && self.selectedActor==nil && self.pendingCanvasActor==nil
                    self.hostedValidation=false;self.unlocked=false;self.clearPrivateViews(preserveInitialExport:preserve);self.refreshButtons()
                    self.status.stringValue="Current identity unavailable. Refresh identities or reopen Paradise.";return
                }
                self.show(r)
                // A changed identity may have already opened its desired
                // route. The nested feed request releases the hold on reply.
                if self.busy{
                    if self.routeName() != "feed"{self.hostedValidation=false}
                    return
                }
                guard self.unlocked,self.selectedActor != nil else{self.hostedValidation=false;self.refreshButtons();return}
                let route=self.routeName()
                if route=="feed"{
                    if priorRoute=="feed",priorActor==self.selectedActor{
                        self.requestCommunityFeed(cursor:page,restoreActor:priorActor,restoreSelection:restoredSelection,restoreScroll:restoredScroll,restoreReturnScroll:restoredReturnScroll)
                    }else{self.requestCommunityFeed()}
                }else{self.hostedValidation=false;self.refreshButtons();self.refreshRoute(route)}
            }
        }
        if cancel && unlocked{call(["command":"cancel"]){_ in readStatus()}}
        else{readStatus()}
    }
    private func fieldLabel(_ title:String)->NSTextField{
        let field=NSTextField(wrappingLabelWithString:title);field.font = .systemFont(ofSize:ParadiseTheme.metadataSize,weight:.medium);field.textColor=ParadiseTheme.secondary;return field
    }
    private func profileDisclosure(_ title:String,_ views:[NSView])->NSStackView{
        let control=NSButton(title:title,target:self,action:#selector(toggleProfileDisclosure(_:)))
        control.setButtonType(.toggle);control.setAccessibilityLabel(title)
        let group=NSStackView();configureGroup(group,views);group.isHidden=true
        for view in views where view is NSTextField || view is NSStackView{
            view.widthAnchor.constraint(equalTo:group.widthAnchor).isActive=true
            if let field=view as? NSTextField,let hint=field.placeholderString,!hint.isEmpty{field.setAccessibilityLabel(hint)}
        }
        let stack=NSStackView();configureGroup(stack,[control,group]);group.widthAnchor.constraint(equalTo:stack.widthAnchor).isActive=true
        profileDisclosures.append((control,group));return stack
    }
    @objc private func toggleProfileDisclosure(_ sender:NSButton){
        guard presentationReady,unlocked,selectedActor != nil,routeName()=="profile",!busy,
            let (_,panel)=profileDisclosures.first(where:{$0.0===sender}) else{sender.state = .off;return}
        panel.isHidden=sender.state != .on
        if panel.isHidden{stopProfileAudio()}
        refreshHostedTabHeight();window.recalculateKeyViewLoop()
    }
    func label(_ s:String)->NSTextField{let field=NSTextField(wrappingLabelWithString:s);field.font = .systemFont(ofSize:ParadiseTheme.bodySize);field.textColor=ParadiseTheme.text;return field}
    func section(_ s:String)->NSTextField{let f=NSTextField(labelWithString:s);f.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);f.textColor=ParadiseTheme.text;return f}
    func button(_ title:String,_ sel:Selector,_ protected:Bool=true)->NSButton{let b=NSButton(title:title,target:self,action:sel);b.setAccessibilityLabel(title);if protected{mutators.append(b)};return b}
    func row(_ title:String,_ control:NSView)->NSStackView{let s=NSStackView(views:[NSTextField(labelWithString:title),control]);s.orientation = .horizontal;s.spacing=10;control.setAccessibilityLabel(title);return s}
    func rowButtons(_ buttons:[NSButton])->NSStackView{let s=NSStackView(views:buttons);s.orientation = .horizontal;return s}
    private func configureGroup(_ group:NSStackView,_ views:[NSView]){
        group.orientation = .vertical;group.alignment = .leading;group.spacing=ParadiseTheme.spaceMD
        for view in views{group.addArrangedSubview(view)}
    }
    func stack(_ views:[NSView],immersive:Bool=false)->NSView{
        let s=NSStackView(views:views);s.orientation = .vertical;s.alignment = .leading;s.spacing=ParadiseTheme.spaceMD
        s.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
        if hosted && immersive{
            for view in views{
                if view is NSStackView || view is NSTextField{view.widthAnchor.constraint(equalTo:s.widthAnchor,constant:-2*ParadiseTheme.spaceLG).isActive=true}
                if let field=view as? NSTextField,let hint=field.placeholderString,!hint.isEmpty{field.setAccessibilityLabel(hint)}
            }
            return s
        }
        let sc=NSScrollView();sc.hasVerticalScroller=true;sc.drawsBackground=false
        let content=CommunityScrollDocument();s.translatesAutoresizingMaskIntoConstraints=false;content.addSubview(s)
        NSLayoutConstraint.activate([s.leadingAnchor.constraint(equalTo:content.leadingAnchor),s.trailingAnchor.constraint(equalTo:content.trailingAnchor),s.topAnchor.constraint(equalTo:content.topAnchor),s.bottomAnchor.constraint(equalTo:content.bottomAnchor)])
        sc.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false
        content.widthAnchor.constraint(equalTo:sc.contentView.widthAnchor).isActive=true
        for view in views where view is NSTextField && !(view as! NSTextField).isBordered{view.widthAnchor.constraint(lessThanOrEqualTo:content.widthAnchor,constant:-32).isActive=true}
        for view in views{
            if let field=view as? NSTextField,field.isBordered{field.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-32).isActive=true;if let name=field.placeholderString,!name.isEmpty{field.setAccessibilityLabel(name)}}
            if view===communityRows || view===communityContext{view.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-32).isActive=true}
        }
        return sc
    }
    private func refreshHostedTabHeight(){
        guard hosted,let height=hostedTabHeight else{return}
        displayedPreviewCaption?.isHidden=livingPreview.isHidden;draftPreviewCaption?.isHidden=livingDraftPreview.isHidden
        if let selected=tabs.selectedTabViewItem?.view as? NSStackView{
            let contentHeight=selected.fittingSize.height
            guard contentHeight.isFinite,contentHeight>=0,contentHeight<=60000 else{return}
            let chrome=max(tabs.tabViewType == .noTabsNoBorder ? 0:32,tabs.bounds.height-tabs.contentRect.height)
            let next=max(180,ceil(contentHeight+chrome))
            if abs(height.constant-next)>0.5{height.constant=next}
        }else if height.constant != 320{height.constant=320}
    }
    @objc private func toggleRecovery(){
        recoveryPanel.isHidden = recoveryDisclosure.state != .on
        refreshHostedTabHeight();window.recalculateKeyViewLoop()
    }
    private func setTechnicalDetails(_ visible:Bool){
        guard hosted else{return}
        detailsDisclosure.state=visible ? .on:.off;detailsScroll?.isHidden = !visible
    }
    @objc private func toggleTechnicalDetails(){
        setTechnicalDetails(detailsDisclosure.state == .on)
        if detailsDisclosure.state == .on,let detailsScroll=detailsScroll{contentSurface.layoutSubtreeIfNeeded();detailsScroll.scrollToVisible(detailsScroll.bounds)}
        window.recalculateKeyViewLoop()
    }
    private func communityViewport()->NSScrollView?{
        (communitySelected == nil ? nil:communityContext.enclosingScrollView) ?? communityRows.enclosingScrollView
    }
    func refreshButtons(){
        // No cached feed, account details or interactive forms are displayed
        // while the hosted private snapshot is being revalidated.
        tabs.isHidden=hosted && (needsHostedRefresh || hostedValidation)
        for b in mutators{b.isEnabled=presentationReady && unlocked && selectedActor != nil && !busy}
        for (button,_) in profileDisclosures{button.isEnabled=presentationReady && unlocked && selectedActor != nil && !busy}
        for b in libraryRowButtons{b.isEnabled=presentationReady && unlocked && selectedActor != nil && !busy}
        for b in vaultButtons{b.isEnabled=presentationReady && unlocked && !busy}
        for b in lockedButtons{b.isEnabled = presentationReady && !unlocked && !busy}
        pass.isEnabled = presentationReady && !unlocked && !busy
        actor.isEnabled=presentationReady && !busy && unlocked
        let active=presentationReady && unlocked && selectedActor != nil
        if active,routeName()=="feed",pendingCanvasExport != nil,pendingCanvasActor==nil{pendingCanvasActor=selectedActor}
        if let bound=pendingCanvasActor,bound != selectedActor{clearCanvasPublication()}
        let publishReady=hosted && active && routeName()=="feed" && pendingCanvasExport != nil && pendingCanvasActor==selectedActor
        canvasPublishContext.isHidden = !publishReady
        canvasPublishReview.isEnabled=publishReady && !busy && !reviewing
        canvasParentReview.isHidden=pendingCanvasExport?.parentProofPath==nil || canvasParentAdmitted
        canvasParentReview.superview?.isHidden=canvasParentReview.isHidden
        ParadiseTheme.styleButton(canvasParentReview,emphasized:!canvasParentReview.isHidden)
        ParadiseTheme.styleButton(canvasPublishReview,emphasized:canvasParentReview.isHidden)
        canvasParentReview.isEnabled=publishReady && !busy && !reviewing && !canvasParentReview.isHidden
        canvasPublishCancel.isEnabled=publishReady && !busy && !reviewing
        profileName.isEnabled=active && !busy;profileBio.isEnabled=active && !busy
        refreshCommunityControls(active:active && !busy)
        let appearanceReady=active && recognitionLoaded && !busy
        let appearanceControls:[NSControl]=[palette,banner,badge,pet,accessory,animation,reduced,hide,hideCosmetics,publicProfile]
        for control in appearanceControls{control.isEnabled=appearanceReady}
        appearanceSave?.isEnabled=appearanceReady;achievementPublic.isEnabled=appearanceReady && canShareAchievements;achievementSave?.isEnabled=appearanceReady && canShareAchievements
        for b in profileClearButtons{b.isEnabled=active && !busy && profileMediaActor==selectedActor}
        profileAudioPlay?.isEnabled=active && !busy && profileAudioID != nil && profileAudioPlayer==nil
        profileAudioStop?.isEnabled=profileAudioPlayer != nil
        let canEdit=active && livingLoaded && !busy
        if !canEdit{livingDraftPreview.cancelDrawing();drawingActor=nil}
        for b in livingActions{b.isEnabled=canEdit}
        let editor:[NSControl]=[livingTitle,livingSignature,livingAccent,livingBackground,livingStrokeColor,livingLayout,livingLicense,livingWidth,livingPoints,livingReduced,livingAnimation,livingDuration]
        for control in editor{control.isEnabled=canEdit}
        livingLicense.isEnabled=canEdit && livingAttachedLicense==nil
        livingOtherActor.isEnabled=active && !busy
        livingRemix?.isEnabled=canEdit && livingPrevious==nil && livingPublic != nil
        livingSeed?.isEnabled=active && !busy && livingPublic != nil
        livingUnseed?.isEnabled=active && !busy && livingPublic != nil
        if hosted{
            vaultGate.isHidden=unlocked
            identityGate.isHidden = !unlocked
            profileEditor.isHidden = selectedActor==nil || !unlocked
            let type:NSTabView.TabType=unlocked && selectedActor != nil ? .topTabsBezelBorder:.noTabsNoBorder
            if tabs.tabViewType != type{tabs.tabViewType=type}
        }
        if !unlocked{
            accountTitle.stringValue="Unlock your workspace"
            accountGuide.stringValue="New here? Create a private vault. Otherwise, unlock with your passphrase. No online account needed."
            profileGuide.stringValue="Unlock and select a local identity first."
        }else if !active{
            accountTitle.stringValue="Choose your local identity"
            accountGuide.stringValue="Create your local identity or choose one you already have. No online account needed."
            profileGuide.stringValue="Select an active identity to edit its local display name."
        }else{
            accountTitle.stringValue="Your workspace is ready"
            accountGuide.stringValue="You're ready. Explore the feed, edit your profile, or lock your vault here."
            profileGuide.stringValue="Save your display name and bio. This signs a local profile update; it doesn't verify who you are."
        }
        refreshHostedTabHeight()
    }
    private func routeName()->String{(tabs.selectedTabViewItem?.identifier as? String) ?? "account"}
    func tabView(_ tabView:NSTabView,shouldSelect tabViewItem:NSTabViewItem?)->Bool{
        guard let route=tabViewItem?.identifier as? String else{return false}
        if tabTransition{return true}
        guard presentationReady,!reviewing else{return false}
        if route=="account"{return !busy}
        guard unlocked,selectedActor != nil,!busy else{
            if !busy{desiredRoute=route;identityRoutePending=true;status.stringValue=unlocked ? "Choose your local identity first." : "Unlock your own vault first."}
            return false
        }
        return true
    }
    func tabView(_ tabView:NSTabView,didSelect tabViewItem:NSTabViewItem?){
        guard !tabTransition,presentationActive,let route=tabViewItem?.identifier as? String else{return}
        if route != "feed"{clearCanvasPublication()}
        invalidateHostedSearch()
        if route != "profile"{stopProfileAudio()}
        output.string=""
        setTechnicalDetails(false)
        refreshHostedTabHeight()
        if route=="account"{accountStatus();return}
        desiredRoute=route
        refreshRoute(route)
    }
    private func refreshRoute(_ route:String){
        guard unlocked,selectedActor != nil,!busy else{return}
        switch route {
        case "feed":feed()
        case "profile":if !livingLoaded{readLiving()}else{status.stringValue="Your editable local design is ready."}
        case "repositories":if hosted{resetRepositoryPresentation()};reposRead()
        case "rooms":if hosted{resetRoomPresentation()};roomsRead()
        case "appearance":recognition()
        case "review":if hosted{reviewContext.stringValue=repositoryContextName.map{"Repository: "+$0+(widgetTitle.stringValue.isEmpty ? " · No tool title entered":" · "+widgetTitle.stringValue)} ?? "Select a repository before preparing a draft."};output.string="Exchange signed contacts before starting a private review. The reviewed draft stays private until you explicitly Publish."
        default:break
        }
    }
    private func enterDesiredRoute(){
        guard identityRoutePending,unlocked,selectedActor != nil,!busy else{return}
        identityRoutePending=false
        let route=desiredRoute
        tabTransition=true;tabs.selectTabViewItem(withIdentifier:route);tabTransition=false
        setTechnicalDetails(false);refreshHostedTabHeight()
        output.string=""
        if route=="account"{accountStatus()}else{refreshRoute(route)}
    }
    private func clearPrivateViews(preserveInitialExport:Bool=false){
        if !preserveInitialExport{clearCanvasPublication()}
        appearancePipe.clear()
        invalidateHostedSearch()
        output.string="";pass.stringValue="";actor.stringValue="";actor.removeAllItems();selectedActor=nil;setTechnicalDetails(false)
        if hosted{recoveryDisclosure.state = .off;recoveryPanel.isHidden=true;for (button,panel) in profileDisclosures{button.state = .off;panel.isHidden=true}}
        clearCommunity();clearLibraryViews()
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
    func confirm(_ title:String,_ body:String,summary:String?=nil,approveTitle:String="Approve")->Bool{
        guard !closing,presentationReady,!reviewing,body.utf8.count<=32768 else{status.stringValue="Exact review too large or unavailable. Nothing approved.";return false}
        let a=NSAlert();a.messageText=title
        if body.utf8.count<=512 && summary==nil{
            a.informativeText=body
            a.addButton(withTitle:"Approve");a.addButton(withTitle:"Cancel")
        }else{
            a.informativeText=summary ?? "Review the complete local action below."
            let pane=ParadiseExactReviewPane(text:body,width:510)
            a.addButton(withTitle:approveTitle);let cancel=a.addButton(withTitle:"Cancel")
            ParadiseExactReviewPane.configure(a,pane:pane,cancel:cancel)
            return runHostedModal{ParadiseExactReviewPane.runModal(a,cancel:cancel)} == .alertFirstButtonReturn
        }
        return runHostedModal{a.runModal()} == .alertFirstButtonReturn
    }
    private func runHostedModal(_ modal:()->NSApplication.ModalResponse)->NSApplication.ModalResponse{
        guard !closing,presentationReady,!reviewing,!busy else{return .abort}
        reviewing=true;invalidateHostedSearch()
        let generation=presentationGeneration
        defer{
            reviewing=false
            if needsHostedRefresh,presentationActive,!busy{refreshHostedState()}
        }
        let result=modal()
        return !closing && presentationActive && generation==presentationGeneration ? result:.abort
    }
    func show(_ r:[String:Any]){
        status.stringValue=(r["text"] as? String) ?? "Local response"
        if let u=r["unlocked"] as? Bool{
            let preserve=r["ok"] as? Bool==true && !unlocked && selectedActor==nil && pendingCanvasActor==nil
            unlocked=u;if !u{clearPrivateViews(preserveInitialExport:preserve);output.string="Workspace locked. Private views cleared.";refreshButtons();return}
        }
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
        guard !closing,presentationActive,!busy else{return}
        // A confirmed mutation may revoke a previously displayed row. Only
        // a subsequently authorized feed response makes those rows searchable.
        if let command=q["command"] as? String,["confirm","select","unlock","lock","recover"].contains(command){searchPageActor=nil}
        busy=true;invalidateHostedSearch();refreshButtons();status.stringValue="Working locally…"
        let generation=presentationGeneration
        bridge.send(q){r in
            guard !self.closing else{return}
            self.busy=false
            guard self.presentationActive,self.presentationGeneration==generation else{
                self.needsHostedRefresh=true;self.hostedValidation=false
                if r["unlocked"] as? Bool==false{self.unlocked=false;self.clearPrivateViews()}
                if self.presentationActive{self.refreshHostedState()}
                self.refreshButtons();return
            }
            if q["command"] as? String=="status",r["ok"] as? Bool==true,r["unlocked"] is Bool{self.hostStatusSeen=true}
            // A dead or locked transport invalidates all visible private data,
            // regardless of whether this request has a custom completion.
            if r["unlocked"] as? Bool==false{self.hostedValidation=false}
            if r["unlocked"] as? Bool==false{self.show(r);return}
            if self.hosted {
                let command=q["command"] as? String ?? ""
                if r["ok"] as? Bool != true || !["feed","creation-library","creation-local-state","creation-local-export","status","unlock","lock","select","prepare","cancel","living-profile","recognition","community-profile-media","board-publication-selection"].contains(command){self.setTechnicalDetails(true)}
            }
            if let then=then{then(r)}else{self.show(r)};self.refreshButtons()
        }
    }
    func mutate(_ action:[String:Any]){
        let command=action["command"] as? String ?? ""
        if ["creation-download","creation-use","creation-remix"].contains(command){communityExportPath=nil;communityExportCreationID=nil}
        call(["command":"prepare","action":action]){r in
            guard r["ok"] as? Bool == true,let token=r["token"] as? String,let digest=r["digest"] as? String else{self.show(r);return}
            guard let data=r["data"],JSONSerialization.isValidJSONObject(data),
                let bytes=try? JSONSerialization.data(withJSONObject:data,options:[.prettyPrinted,.sortedKeys]),
                bytes.count<=((action["kind"] as? String=="board" || command=="creation-capsule-export" || command=="creation-board-admit") ? 28000:12000),let preview=String(data:bytes,encoding:.utf8) else{
                self.call(["command":"cancel"]){_ in self.status.stringValue="Exact review unavailable or too large. Nothing approved."};return
            }
            let dataMap=data as? [String:Any]
            let descriptor=dataMap?["descriptor"] as? [String:Any]
            let title=descriptor?["title"] as? String ?? "Creation"
            let ancestry=dataMap?["verifiedAncestry"] as? [String:Any]
            let count=ancestry?["ancestorCount"] as? Int ?? dataMap?["ancestorCount"] as? Int ?? 0
            let signedBoard=descriptor?["kind"] as? String=="board"
            let admission=command=="creation-admit",boardAdmission=command=="creation-board-admit",publication=command=="creation-publish"
            let heading=boardAdmission ? "Review prior signed arrangement" : admission ? "Review signed parent" : publication ? "Review creation publication" : "Review local action"
            let summary:String? = boardAdmission ? "Admit the exact prior arrangement for your selected local key. Original publisher and tool proofs stay intact. No feed item or imported identity." : admission ? "“"+title+"” · CC0 · "+String(count+1)+" signed creation proof(s). A signed key does not prove personhood. Admit only for the selected local key. No feed item, identity import or publication." : publication ? (signedBoard ? "“"+title+"” · CC0 · Your selected key signs the arrangement only. Original tool creators retain their signed attribution. Local feed only." : "“"+title+"” · CC0 · "+String(count)+" verified ancestor(s). This signs a post in your local feed only, not a network upload.") : nil
            guard self.confirm(heading,preview+"\nExact review digest: "+digest,summary:summary,approveTitle:boardAdmission ? "Admit exact arrangement" : admission ? "Admit exact parent" : publication ? "Publish locally" : "Approve") else{self.call(["command":"cancel"]);return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true]){result in
                self.show(result)
                guard result["ok"] as? Bool == true else{return}
                let data=result["data"] as? [String:Any]
                switch action["command"] as? String {
                case "post":self.message.stringValue="";self.feed()
                case "creation-board-admit":self.status.stringValue="Prior signed arrangement admitted privately. Choose Publish a creation and select your same remix for separate publication review.";self.setTechnicalDetails(false)
                case "creation-admit":
                    self.setTechnicalDetails(false);self.status.stringValue="Signed parent admitted for this local key only. No creator identity or feed item imported; publication is a separate review."
                    if action["canvasExport"] != nil,self.pendingCanvasActor==self.selectedActor,
                       data?["creationId"] as? String==self.pendingCanvasExport?.previous{
                        self.canvasParentAdmitted=true
                        self.canvasPublishCaption.stringValue="Signed ancestry admitted · "+(self.pendingCanvasExport?.title ?? "Saved creation")+" · Publication remains a separate review."
                        self.refreshButtons();self.refreshHostedTabHeight();_=self.window.makeFirstResponder(self.canvasPublishReview)
                    }
                case "creation-publish":
                    self.communityRemixSource=nil
                    self.feedMode.selectItem(at:0);self.feedQuery.stringValue=""
                    self.requestCommunityFeed(revealPublishedCreation:data?["creationId"] as? String)
                case "publish":self.status.stringValue="Reviewed release published to the local feed."
                case "creation-capsule-export":
                    if let path=data?["exportPath"] as? String,let id=data?["creationId"] as? String,id==action["creationId"] as? String,self.allowedCommunityExport(path),URL(fileURLWithPath:path).lastPathComponent.hasSuffix("-creation-"+id+".paradise.json"){
                        self.communityCapsulePath=path;self.communityCapsuleID=id;self.setTechnicalDetails(false)
                        let ancestors=data?["ancestorCount"] as? Int ?? 0
                        self.status.stringValue=ancestors>0 ? "Signed transfer saved with \(ancestors) verified ancestor"+(ancestors==1 ? "":"s")+". Share explicitly; no upload or installation.":"Signed transfer file saved. Share it explicitly; no network upload, installation or retention."
                    }
                case "creation-download","creation-use","creation-remix":
                    let path=(data?["exportPath"] as? String) ?? (result["exportPath"] as? String)
                    if let path=path,self.allowedCommunityExport(path){self.communityExportPath=path;self.communityExportCreationID=data?["creationId"] as? String}
                    if command=="creation-remix"{self.communityRemixSource=action["creationId"] as? String;let ready=(data?["handoff"] as? [String:Any])?["ready"] as? Bool == true;if ready{let routed=self.appearancePipe.openRemix();self.status.stringValue=routed ? "Private remix ready. Opening Canvas to review; nothing installed or published." : "Private remix ready. In Canvas Tools choose Open shared draft. Nothing installed or published."}else{self.status.stringValue="Recipe saved locally. Another draft may be waiting; open the saved file in Canvas if needed."}}
                    else if command=="creation-use"{
                        let installed=data?["installed"] as? Bool==true
                        if data?["signedTransferRequired"] as? Bool==true{self.status.stringValue="Remix saved as a local file. Use Save signed transfer, then open the signed file in Canvas to retain every creator proof.";self.queueCreationLocalState(completionStatus:self.status.stringValue,hideTechnical:true);return}
                        let held=data?["installationHeld"] as? Bool==true
                        self.status.stringValue=installed ? "Reviewed tool installed locally. Add it in Canvas Arrange; no automatic placement or retention." : (held ? "Layout saved locally; tool installation held. No automatic placement." : "Reviewed layout saved for Canvas editor. No automatic placement or retention.")
                    }
                    else{self.status.stringValue="Exact file downloaded locally. No ongoing retention started."}
                    if command != "creation-remix"{self.queueCreationLocalState(completionStatus:self.status.stringValue,hideTechnical:true)}
                case "creation-seed","creation-unseed":if self.hosted{self.readCreationLocalState(completionStatus:command=="creation-seed" ? "Temporary local retention started. No network seeding.":"Retention stopped. Saved files remain.",hideTechnical:true)}else{self.communityCreationQuery(previewOnly:false)}
                case "profile-media-set":
                    self.clearProfileMedia()
                    self.status.stringValue="Profile media updated. Open Profile and explicitly show local media."
                case "profile-audio-play":
                    self.startProfileAudio(result:result,actor:action["actor"] as? String)
                case "like","repost":self.feed()
                case "reply":self.replyText.stringValue="";self.thread()
                case "repo-create":
                    if let id=data?["id"] as? String{self.repositoryID.stringValue=id}
                    if self.hosted{self.repositoryContextName=nil;self.draftID.stringValue="";self.releaseID.stringValue="";self.reviewID.stringValue="";self.approvalDigest.stringValue="";self.reviewDescription.stringValue=""}
                    self.repository.stringValue="";self.reposRead()
                case "room-create":
                    if let id=data?["id"] as? String{self.roomID.stringValue=id}
                    self.roomName.stringValue="";self.roomsRead()
                case "room-message":self.roomText.stringValue="";self.roomView()
                case "cosmetics-select","recognition-display":self.appearancePipe.clear();self.recognition()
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
    @objc func lock(){clearCanvasPublication();appearancePipe.clear();call(["command":"lock"])}
    @objc func accountStatus(){call(["command":"status"])}
    @objc func register(){mutate(["command":"register","type":"paradise-human"])}
    @objc func registerExisting(){mutate(["command":"register-existing","actor":actor.stringValue])}
    @objc func selectActor(){guard confirm("Select this local identity?",actor.stringValue) else{return};appearancePipe.clear();call(["command":"select","actor":actor.stringValue,"approved":true])}
    private func refreshCommunityControls(active:Bool){
        let hasPost=active && communitySelected != nil
        let hasCreation=active && communityCreation != nil
        communityContext.isHidden = communitySelected == nil
        if hosted{feedList.isHidden=communitySelected != nil}
        communityCreationSection.isHidden = communityCreation == nil
        // Preserve previously saved-file access even when another ordinary post is selected.
        communityReveal?.isHidden = communityExportPath == nil
        for b in communityPostActions{b.isEnabled=hasPost}
        communityLike?.title=(communitySelected?["liked"] as? Bool)==true ? "Unlike…":"Like…"
        communityLike?.setAccessibilityLabel(communityLike?.title ?? "Like")
        for b in communityCreatorActions{b.isEnabled=hasPost}
        for b in communityCreationActions{b.isEnabled=hasCreation}
        let kind=communityCreation?["kind"] as? String ?? ""
        let state=communityLocalState
        let exact=state?.id==communityCreation?["id"] as? String && state?.digest==communityCreation?["digest"] as? String && state != nil
        let bytesReady=hosted && kind != "reviewed-tool" ? exact && state?.available==true:communityAvailable != false
        communityLocalStatus.isHidden = !hosted || kind=="reviewed-tool" || communityCreation==nil
        communityLocalCheck.isHidden=communityLocalStatus.isHidden;communityLocalCheck.isEnabled=hasCreation && !communityLocalCheck.isHidden
        communityLocalReveal.isHidden=communityLocalStatus.isHidden || !exact || state?.savedCopy != "verified"
        communityLocalReveal.isEnabled=hasCreation && !communityLocalReveal.isHidden
        communityCapsuleExport.isHidden = !hosted || !exact || state?.capsuleEligible != true
        communityCapsuleExport.isEnabled=hasCreation && !communityCapsuleExport.isHidden
        communityCapsuleReveal.isHidden = !hosted || communityCapsulePath==nil || communityCapsuleID != communityCreation?["id"] as? String
        communityCapsuleReveal.isEnabled=hasCreation && !communityCapsuleReveal.isHidden
        communityCapsuleGuide.isHidden=communityCapsuleExport.isHidden && communityCapsuleReveal.isHidden
        communityCapsuleGuide.stringValue=kind=="board" ? "Save the signed board transfer to preserve the arrangement publisher and every original tool signature. The recipient can explicitly keep and place it in Canvas." : "Send the saved file yourself. The recipient can verify the original key and review the inert tool in Canvas."
        if hosted,!communityLocalReveal.isHidden,communityExportCreationID==state?.id{communityReveal?.isHidden=true}
        communityLocalStatus.stringValue=exact ? (state?.summary ?? ""):"Exact local availability is not yet verified. Choose Check local availability."
        communityPreviewButton?.isEnabled=hasCreation && (kind=="reviewed-tool" || bytesReady)
        if hosted && kind != "reviewed-tool"{
            communitySeedButton?.isEnabled=hasCreation && exact && state?.retentionEligible==true && state?.retained==false
            communityUnseedButton?.isEnabled=hasCreation && exact && state?.retained==true
        }
        let ownImage=kind=="image" && communityCreation?["actor"] as? String==selectedActor
        for b in communityMediaButtons{b.isHidden=hosted && !ownImage;b.isEnabled=hasCreation && bytesReady && ownImage}
        let ownAudio=kind=="audio" && communityCreation?["actor"] as? String==selectedActor
        profileAudioSet?.isHidden=hosted && !ownAudio;profileAudioSet?.isEnabled=hasCreation && bytesReady && ownAudio
        communityUse?.isEnabled=hasCreation && bytesReady && (kind=="layout" || kind=="reviewed-tool")
        communityRemix?.isEnabled=hasCreation && bytesReady && kind=="layout"
        communityDownload?.isEnabled=hasCreation && bytesReady && kind != "reviewed-tool" && kind != "board"
        communityReveal?.isEnabled=active && communityExportPath != nil
        replyText.isEnabled=hasPost
        communityPortfolio.isEnabled=active && !communityWorks.isEmpty
        communityPortfolioOpen?.isEnabled=communityPortfolio.isEnabled
        communityPortfolioMore?.isEnabled=active && communityPortfolioCursor != nil && communityPortfolioActor != nil
        communityNext.isEnabled=active && communityCursor != nil
        communityLibraryPublish.isEnabled=active && communityMode=="creations"
    }
    private func removeCommunityRows(){
        for view in communityRows.arrangedSubviews{communityRows.removeArrangedSubview(view);view.removeFromSuperview()}
    }
    private func clearCommunity(){
        searchPageActor=nil;invalidateHostedSearch();clearCommunityRaster()
        selectedCardButton=nil;feedScrollOrigin=nil
        removeCommunityRows();communityCards=[];communityWorks=[];communitySelected=nil;communityCreation=nil
        communityCursor=nil;communityPageCursor=nil;communityMode="";communityQuery="";communityPortfolio.removeAllItems()
        communityAvailable=nil;communityLocalState=nil;updateCommunityFeedPresentation(mode:"all");communityExportPath=nil;communityExportCreationID=nil;communityCapsulePath=nil;communityCapsuleID=nil;communityRemixSource=nil;communityPortfolioCursor=nil;communityPortfolioActor=nil
        communitySelectionLabel.stringValue="Select a post to see its creator and available actions."
        communitySelectionBody.stringValue="";communitySelectionMeta.stringValue=""
    }
    private func cardCreation(_ item:[String:Any])->[String:Any]?{
        if let creation=item["creation"] as? [String:Any],creation["id"] is String{return creation}
        if var release=item["release"] as? [String:Any],release["id"] is String{release["kind"]="reviewed-tool";return release}
        if let kind=item["kind"] as? String,["layout","file","image","video","audio"].contains(kind),item["id"] is String{return item}
        return nil
    }
    private func createCard(_ item:[String:Any],index:Int)->NSView{
        let profile=item["profile"] as? [String:Any]
        let key=item["author"] as? String ?? ""
        let name=profile?["name"] as? String ?? String(key.prefix(12))
        let type=item["type"] as? String ?? "text"
        let kinds:[String:String]=["publish":"Publish","photo":"Photo","video":"Video","repost":"Repost","comment":"Reply","text":"Post","post":"Post"]
        let kind=kinds[type] ?? "Post"
        let creation=cardCreation(item)
        let title=creation?["title"] as? String
        let text=item["text"] as? String ?? title ?? "Shared reference"
        let likes=item["likes"] as? Int ?? 0
        let heading=NSTextField(wrappingLabelWithString:"\(name) · \(kind)")
        heading.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);heading.textColor=ParadiseTheme.text
        let body=NSTextField(wrappingLabelWithString:String(text.prefix(1024)));body.font = .systemFont(ofSize:ParadiseTheme.bodySize);body.textColor=ParadiseTheme.text
        let activity=NSTextField(wrappingLabelWithString:"\(max(0,likes)) likes · Local signed key");activity.font = .systemFont(ofSize:ParadiseTheme.metadataSize)
        activity.textColor=ParadiseTheme.secondary
        let select=NSButton(title:"Open post",target:self,action:#selector(selectCommunityCard(_:)))
        select.tag=index;select.setAccessibilityLabel("Open \(kind) by \(name)")
        var metadata=[String]()
        if let creation=creation{
            if let k=creation["kind"] as? String{metadata.append(k=="reviewed-tool" ? "Reviewed tool":k.capitalized)}
            if let v=creation["version"] as? String{metadata.append("v"+String(v.prefix(24)))}
            if let license=creation["license"] as? String{metadata.append(String(license.prefix(40)))}
        }
        let creationTitle=NSTextField(wrappingLabelWithString:String((title ?? "").prefix(128)))
        creationTitle.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);creationTitle.textColor=ParadiseTheme.heading
        creationTitle.isHidden=title==nil || title==text
        let detail=NSTextField(wrappingLabelWithString:metadata.joined(separator:" · "))
        detail.font = .systemFont(ofSize:ParadiseTheme.metadataSize);detail.textColor=ParadiseTheme.secondary;detail.isHidden=metadata.isEmpty
        select.title=creation==nil ? "Read post":"View creation"
        var cardViews:[NSView]=[heading,creationTitle,body,detail,activity]
        if let data=item["localState"] as? [String:Any],let state=CreationLocalState(data),state.id==creation?["id"] as? String,state.digest==creation?["digest"] as? String{
            let availability=NSTextField(wrappingLabelWithString:state.summary);availability.textColor=ParadiseTheme.secondary;availability.font = .systemFont(ofSize:ParadiseTheme.metadataSize)
            availability.setAccessibilityLabel("Local creation state");cardViews.append(availability)
        }
        cardViews.append(select)
        let card=CommunityPostCard(views:cardViews)
        card.orientation = .vertical;card.alignment = .leading;card.spacing=ParadiseTheme.spaceSM
        card.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceMD,left:ParadiseTheme.spaceMD,bottom:ParadiseTheme.spaceMD,right:ParadiseTheme.spaceMD)
        for field in cardViews.compactMap({$0 as? NSTextField}){field.widthAnchor.constraint(equalTo:card.widthAnchor,constant:-2*ParadiseTheme.spaceMD).isActive=true}
        return card
    }
    private func renderCommunityCards(_ items:[[String:Any]]){
        invalidateHostedSearch();clearCommunityRaster()
        selectedCardButton=nil;feedScrollOrigin=nil
        removeCommunityRows()
        communityCards=Array(items.prefix(25));searchPageActor=selectedActor;communitySelected=nil;communityCreation=nil;communityAvailable=nil;communityLocalState=nil;communityWorks=[];communityPortfolio.removeAllItems();communityPortfolioCursor=nil;communityPortfolioActor=nil
        postID.stringValue=""
        communitySelectionLabel.stringValue="Select a post to see its creator and available actions."
        communitySelectionBody.stringValue="";communitySelectionMeta.stringValue=""
        if communityCards.isEmpty{
            let message=communityMode=="creations" ? (communityQuery.isEmpty && communityPageCursor==nil ? "No signed creations yet. Publish a reviewed creation to get started.":"No creations match this page or search. Clear the search or refresh.") : (communityQuery.isEmpty && communityMode=="all" && communityPageCursor==nil ? "Nothing in your local feed yet. Write a post or publish a reviewed creation." : "No posts on this page match the current filter or search. Try All or clear your search.")
            communityRows.addArrangedSubview(label(message))
        }
        for (index,item) in communityCards.enumerated(){
            let card=createCard(item,index:index)
            communityRows.addArrangedSubview(card);card.widthAnchor.constraint(equalTo:communityRows.widthAnchor).isActive=true
            let separator=NSBox();separator.boxType = .separator
            communityRows.addArrangedSubview(separator);separator.widthAnchor.constraint(equalTo:communityRows.widthAnchor).isActive=true
        }
        refreshButtons()
    }
    fileprivate func smokeCommunityCards(_ items:[[String:Any]],actor:String)->Bool{
        // Package QA only: the caller obtained this identity and feed from the real unlocked bridge.
        guard !items.isEmpty,items.count<=25 else{return false}
        unlocked=true;selectedActor=actor;tabTransition=true
        tabs.selectTabViewItem(withIdentifier:"feed");tabTransition=false
        renderCommunityCards(items)
        window.makeKeyAndOrderFront(nil)
        _=RunLoop.current.run(mode:.default,before:Date().addingTimeInterval(0.05))
        let rendered=window.isVisible && routeName()=="feed" && communityRows.arrangedSubviews.count==items.count*2
        let cards=communityRows.arrangedSubviews.compactMap{$0 as? NSStackView}
        guard rendered,cards.count==items.count,communityContext.isHidden,communityCreationSection.isHidden else{return false}
        for (index,card) in cards.enumerated(){
            guard let button=card.arrangedSubviews.last as? NSButton,button.isEnabled else{return false}
            button.performClick(nil)
            guard let expected=items[index]["id"] as? String,postID.stringValue==expected,
                communitySelected?["id"] as? String==expected,!communityContext.isHidden,
                communityCreationSection.isHidden==(cardCreation(items[index])==nil) else{return false}
        }
        window.orderOut(nil);clearPrivateViews();unlocked=false;refreshButtons()
        return communityRows.arrangedSubviews.isEmpty && communitySelected==nil &&
            communityCreation==nil && postID.stringValue.isEmpty && profileAudioPlayer==nil &&
            routeName()=="account" && !communityNext.isEnabled && communityContext.isHidden && communityCreationSection.isHidden
    }
    @objc func selectCommunityCard(_ sender:NSButton){
        _ = selectCommunityIndex(sender.tag)
    }
    @discardableResult private func selectCommunityIndex(_ index:Int,reveal:Bool=true)->Bool{
        guard presentationReady,unlocked,selectedActor != nil,!busy,communityCards.indices.contains(index) else{return false}
        let item=communityCards[index]
        guard let id=item["id"] as? String else{return false}
        let cards=communityRows.arrangedSubviews.compactMap{$0 as? CommunityPostCard}
        if communitySelected==nil{feedScrollOrigin=communityRows.enclosingScrollView?.contentView.bounds.origin}
        for (i,card) in cards.enumerated(){card.selected=i==index}
        selectedCardButton=cards.indices.contains(index) ? cards[index].arrangedSubviews.last as? NSButton:nil
        clearCommunityRaster();communitySelected=item;communityCreation=cardCreation(item);communityAvailable=nil;communityLocalState=nil;communityWorks=[];communityPortfolio.removeAllItems();communityPortfolioCursor=nil;communityPortfolioActor=nil
        postID.stringValue=id
        let name=(item["profile"] as? [String:Any])?["name"] as? String ?? String((item["author"] as? String ?? "").prefix(12))
        let title=communityCreation?["title"] as? String ?? "Post"
        communitySelectionLabel.stringValue="\(name) · \(title)"
        communitySelectionBody.stringValue=String((item["text"] as? String ?? communityCreation?["title"] as? String ?? "Shared reference").prefix(1024))
        communitySelectionMeta.stringValue="\(max(0,item["likes"] as? Int ?? 0)) likes · Local signed key"
        if hosted{setTechnicalDetails(false)}
        status.stringValue="Context actions are ready. Nothing changes until you approve."
        refreshButtons()
        queueCreationLocalState()
        contentSurface.layoutSubtreeIfNeeded()
        if reveal{
            refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
            communityContextClose.scrollToVisible(communityContextClose.bounds);window.makeFirstResponder(communityContextClose)
        }
        return true
    }
    @objc private func dismissCommunityContext(){
        guard presentationActive,!busy else{return}
        let button=selectedCardButton,origin=feedScrollOrigin
        let libraryPost=communityMode=="creations" ? communitySelected?["id"] as? String:nil
        selectedCardButton=nil;feedScrollOrigin=nil
        clearCommunityRaster()
        communitySelected=nil;communityCreation=nil;communityAvailable=nil;communityLocalState=nil;communityWorks=[];communityPortfolio.removeAllItems();communityPortfolioCursor=nil;communityPortfolioActor=nil
        postID.stringValue="";replyText.stringValue="";communitySelectionBody.stringValue="";communitySelectionMeta.stringValue="";setTechnicalDetails(false)
        for card in communityRows.arrangedSubviews.compactMap({$0 as? CommunityPostCard}){card.selected=false}
        refreshButtons();window.contentView?.layoutSubtreeIfNeeded()
        if let scroll=communityRows.enclosingScrollView,let origin=origin{
            scroll.contentView.scroll(to:origin);scroll.reflectScrolledClipView(scroll.contentView)
        }
        if let post=libraryPost{requestCommunityFeed(cursor:communityPageCursor,restoreActor:selectedActor,restoreScroll:origin,focusPostId:post);return}
        if let button=button{window.makeFirstResponder(button)}
        status.stringValue="Back to your feed."
    }
    private func updateCommunityFeedPresentation(mode:String){
        guard hosted else{return}
        let library=mode=="creations"
        communityLibraryGuide.isHidden = !library;communityLibraryGuide.stringValue=library ? "Signed creations visible to this identity. Verified bytes, saved files and temporary retention are separate. Refresh to recheck; no peer download starts here.":""
        communityFeedHeading.stringValue=library ? "Offline creations":"Your feed"
        communityFeedResults.stringValue=library ? "Creations":"Posts"
        communityFeedComposer.isHidden=library;communityLibraryPublish.isHidden = !library
        feedQuery.placeholderString=library ? "Search local creations":"Search local posts"
    }
    private func communityFeedMode()->String{["all","following","discover","creations"][max(0,min(hosted ? 3:2,feedMode.indexOfSelectedItem))]}
    private func requestCommunityFeed(cursor:[String:Any]?=nil,restoreActor:String?=nil,restoreSelection:String?=nil,
                                      restoreScroll:NSPoint?=nil,restoreReturnScroll:NSPoint?=nil,revealPublishedCreation:String?=nil,focusPostId:String?=nil){
        let mode=communityFeedMode()
        let query=feedQuery.stringValue
        var request:[String:Any]=mode=="creations" ? ["command":"creation-library","query":query,"limit":8]:["command":"feed","mode":mode,"query":query,"limit":25]
        if let cursor=cursor{request["cursor"]=cursor}
        let revalidation=hostedValidation
        call(request){r in
            self.show(r)
            guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]] else{
                self.clearCommunity();self.updateCommunityFeedPresentation(mode:mode);self.communityRows.addArrangedSubview(self.label("Unable to verify this local page. Refresh to try again."))
                if revalidation{self.hostedValidation=false}
                self.refreshButtons();return
            }
            self.communityCursor=data["nextCursor"] as? [String:Any];self.communityPageCursor=cursor;self.communityMode=mode;self.communityQuery=query
            self.updateCommunityFeedPresentation(mode:mode)
            self.IDs(self.postID,items)
            self.renderCommunityCards(items);self.setTechnicalDetails(false)
            if revalidation{self.hostedValidation=false;self.refreshButtons()}
            if let id=revealPublishedCreation,self.routeName()=="feed",self.selectedActor != nil,
               let index=self.communityCards.firstIndex(where:{self.cardCreation($0)?["id"] as? String==id && ($0["author"] as? String)==self.selectedActor}){
                if self.selectCommunityIndex(index){self.status.stringValue="Published to your local feed. Preview, use or remix after explicit review."}
            }
            // Never restore a selection or viewport across actor changes.
            // Only restore a post that is still in this fresh authorized page.
            if let owner=restoreActor,owner==self.selectedActor{
                if let selected=restoreSelection,let index=self.communityCards.firstIndex(where:{$0["id"] as? String==selected}){
                    if self.selectCommunityIndex(index,reveal:false){self.feedScrollOrigin=restoreReturnScroll}
                }
                if let id=focusPostId,let i=self.communityCards.firstIndex(where:{$0["id"] as? String==id}){
                    let cards=self.communityRows.arrangedSubviews.compactMap{$0 as? CommunityPostCard}
                    if cards.indices.contains(i),let b=cards[i].arrangedSubviews.last as? NSButton{_=self.window.makeFirstResponder(b)}
                }
                if let scroll=self.communityViewport(),let origin=restoreScroll{
                    self.contentSurface.layoutSubtreeIfNeeded()
                    scroll.contentView.scroll(to:origin);scroll.reflectScrolledClipView(scroll.contentView)
                }
            }
        }
    }
    @objc func feed(){requestCommunityFeed()}
    @objc func nextCommunityPage(){
        let mode=communityFeedMode()
        guard mode==communityMode,feedQuery.stringValue==communityQuery,let cursor=communityCursor else{feed();return}
        requestCommunityFeed(cursor:cursor)
    }
    // In-memory selection is not a prepared host token. Initial locked
    // entry may show the normal identity gate; lock, identity switch, route
    // hide, cancel and close always discard an existing bound selection.
    func offerCanvasExport(_ receipt:CanvasExportReceipt)->Bool{
        guard hosted,presentationActive,!closing,!reviewing,desiredRoute=="feed",receipt.valid,pendingCanvasExport==nil else{return false}
        pendingCanvasExport=receipt;pendingCanvasActor=unlocked ? selectedActor:nil;canvasParentAdmitted=false
        canvasPublishCaption.stringValue=receipt.title+" · "+String(receipt.digest.prefix(12))+(receipt.parentProofPath != nil ? " · Saved privately. Review the retained signed parent, then review publication separately.":" · Saved locally. Review before publishing.")
        refreshButtons();refreshHostedTabHeight()
        if !busy,presentationReady,unlocked,selectedActor != nil,routeName()=="feed"{
            contentSurface.layoutSubtreeIfNeeded();_=canvasPublishContext.scrollToVisible(canvasPublishContext.bounds);_=window.makeFirstResponder(receipt.parentProofPath != nil ? canvasParentReview : canvasPublishReview)
        }
        return true
    }
    private func clearCanvasPublication(){pendingCanvasExport=nil;pendingCanvasActor=nil;canvasParentAdmitted=false;canvasPublishCaption.stringValue="";canvasPublishContext.isHidden=true}
    @objc private func cancelCanvasPublication(){clearCanvasPublication();refreshButtons();refreshHostedTabHeight();status.stringValue="Publication draft canceled. Saved Canvas export unchanged."}
    @objc private func admitSignedParent(){
        guard hosted,presentationReady,unlocked,!busy,!reviewing,routeName()=="feed",let owner=selectedActor else{return}
        let panel=NSOpenPanel();panel.title="Choose the original signed parent capsule";panel.message="Admit its exact verified proofs for this selected local key. No external identity, feed item, installation or publication is imported.";panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        guard runHostedModal({panel.runModal()}) == .OK,let url=panel.url,presentationReady,unlocked,selectedActor==owner else{return}
        mutate(["command":"creation-admit","path":url.path,"licenseReviewed":true])
    }
    @objc private func reviewCanvasParent(){
        guard hosted,presentationReady,unlocked,!busy,!reviewing,routeName()=="feed",
              let owner=selectedActor,owner==pendingCanvasActor,let receipt=pendingCanvasExport,receipt.valid,
              let path=receipt.parentProofPath,!canvasParentAdmitted else{return}
        mutate(["command":"creation-admit","path":path,"licenseReviewed":true,"canvasExport":receipt.wire])
    }
    @objc private func reviewCanvasPublication(){
        guard hosted,presentationReady,unlocked,!busy,!reviewing,routeName()=="feed",
              let owner=selectedActor,owner==pendingCanvasActor,let receipt=pendingCanvasExport,receipt.valid else{return}
        // Consume the presentation selection before presenting the form. Cancel
        // never signs, and a new explicit Canvas selection is needed to retry.
        clearCanvasPublication();refreshButtons();refreshHostedTabHeight()
        presentPublishComposer(URL(fileURLWithPath:receipt.path),canvasExport:receipt,actor:owner)
    }
    @objc func openPublishComposer(){
        guard unlocked,let owner=selectedActor,!busy else{return}
        let chooser=NSOpenPanel();chooser.canChooseDirectories=false;chooser.allowsMultipleSelection=false
        chooser.title="Choose your own CC0 creation";chooser.message="Select a reviewed layout export or an owned file. Nothing leaves this Mac.";chooser.prompt="Select creation"
        guard runHostedModal({chooser.runModal()}) == .OK,let url=chooser.url else{return}
        call(["command":"board-publication-selection","path":url.path]){r in
            guard self.presentationReady,self.unlocked,self.selectedActor==owner else{return}
            let data=r["data"] as? [String:Any]
            let board=(r["ok"] as? Bool==true && data?["verifiedBoard"] as? Bool==true && data?["selectedActor"] as? String==owner) ? data:nil
            if let board=board,let source=board["sourceCreationId"] as? String,board["sourceAdmitted"] as? Bool==false,let digest=board["digest"] as? String{
                guard self.confirm("Admit prior signed arrangement first?","The selected private remix refers to original creation "+source+". Review and retain its signed source for your selected local key. This does not publish anything.") else{return}
                self.mutate(["command":"creation-board-admit","path":url.path,"selectedBoardDigest":digest,"licenseReviewed":true]);return
            }
            self.presentPublishComposer(url,canvasExport:nil,actor:owner,boardSelection:board)
        }
    }
    private func presentPublishComposer(_ url:URL,canvasExport:CanvasExportReceipt?,actor owner:String,boardSelection:[String:Any]?=nil){
        guard presentationReady,unlocked,selectedActor==owner,!busy,!reviewing else{return}
        let popup=NSPopUpButton();popup.setAccessibilityLabel("Creation post type");popup.addItems(withTitles:["Publish layout","Publish general file","Photo post","Video post","Publish original PCM WAV audio","Publish verified board"])
        let title=NSTextField(string:canvasExport?.title ?? (boardSelection?["title"] as? String) ?? String(url.deletingPathExtension().lastPathComponent.prefix(128)))
        let description=NSTextField(string:canvasExport?.description ?? (boardSelection?["description"] as? String) ?? "");description.placeholderString="Short introduction to your creation"
        let version=NSTextField(string:"1.0.0")
        let previous=NSTextField(string:canvasExport == nil ? (communityRemixSource ?? ""):(canvasExport?.previous ?? ""));previous.placeholderString="Previous creation ID, only for an attributed remix/version"
        if canvasExport != nil{popup.selectItem(at:0);popup.isEnabled=false;previous.isEditable=false;previous.isSelectable=true}
        if boardSelection != nil{popup.selectItem(at:5);popup.isEnabled=false;title.isEditable=false;description.isEditable=false;previous.stringValue=(boardSelection?["sourceCreationId"] as? String) ?? "";previous.isEditable=false}
        let form=NSStackView();form.orientation = .vertical;form.alignment = .leading;form.spacing=8
        let fields:[NSView]=[label("Posting as your selected local key · "+(selectedActor ?? "")),row("Post type",popup),label("File: "+url.lastPathComponent),label("Title"),title,label("Description"),description,label("Version"),version,label(canvasExport?.previous != nil || boardSelection?["sourceCreationId"] != nil ? "Verified parent creation (fixed)" : "Previous exact creation (optional)"),previous]
        form.frame=NSRect(x:0,y:0,width:560,height:380)
        for view in fields{form.addArrangedSubview(view);if let field=view as? NSTextField{field.widthAnchor.constraint(lessThanOrEqualToConstant:560).isActive=true}}
        for (field,name) in [(title,"Creation title"),(description,"Creation description"),(version,"Creation version"),(previous,"Previous exact creation ID")]{
            field.setAccessibilityLabel(name);field.widthAnchor.constraint(equalToConstant:540).isActive=true
            field.heightAnchor.constraint(greaterThanOrEqualToConstant:24).isActive=true
        }
        form.layoutSubtreeIfNeeded()
        form.setFrameSize(NSSize(width:560,height:max(380,form.fittingSize.height)))
        let a=NSAlert();a.messageText="Prepare a creation post"
        a.informativeText=boardSelection != nil ? "Your local key signs the arrangement, not the original tools. Review every original creator proof and exact layout. CC0 rights claim, local feed only." : "Only select files you own and can release under CC0. Audio must be your original or authorized CC0 PCM WAV, not a commercial song or recording. This prepares an exact review, not a public network upload."
        a.accessoryView=form;a.addButton(withTitle:"Review exact CC0 creation");let cancel=a.addButton(withTitle:"Cancel");a.buttons[0].keyEquivalent="";cancel.keyEquivalent="\r"
        guard runHostedModal({a.runModal()}) == .alertFirstButtonReturn,presentationReady,unlocked,selectedActor==owner else{return}
        let index=popup.indexOfSelectedItem
        guard (0...5).contains(index),!title.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
            title.stringValue.utf8.count<=128,description.stringValue.utf8.count<=512,
            version.stringValue.range(of:"^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})$",options:.regularExpression) != nil else{status.stringValue="Enter a title, short description and version like 1.0.0.";return}
        let prior=previous.stringValue
        guard prior.isEmpty || (prior.count==64 && prior.allSatisfy({$0.isHexDigit}) && prior==prior.lowercased()) else{status.stringValue="Previous creation must be its exact 64-character ID.";return}
        let kinds=["layout","file","image","video","audio","board"],types=["publish","publish","photo","video","publish","publish"]
        let priorValue:Any
        if prior.isEmpty{priorValue=NSNull()}else{priorValue=prior}
        var action:[String:Any]=["command":"creation-publish","path":url.path,"title":title.stringValue,"description":description.stringValue,
            "filename":url.lastPathComponent,"version":version.stringValue,"kind":kinds[index],"postType":types[index],"previous":priorValue,"license":"CC0-1.0","rightsConfirmed":true]
        if let board=boardSelection{guard index==5,let digest=board["digest"] as? String else{return};action["selectedBoardDigest"]=digest}
        if let receipt=canvasExport{
            guard index==0,url.path==receipt.path,prior==(receipt.previous ?? "") else{return}
            action["canvasExport"]=receipt.wire
        }
        mutate(action)
    }
    @objc func viewCommunityCreator(){
        guard let item=communitySelected,let actor=item["author"] as? String else{return}
        requestCommunityCreator(actor:actor)
    }
    @objc func nextCommunityPortfolioPage(){
        guard let actor=communityPortfolioActor,let cursor=communityPortfolioCursor else{return}
        requestCommunityCreator(actor:actor,cursor:cursor)
    }
    private func requestCommunityCreator(actor:String,cursor:[String:Any]?=nil){
        var request:[String:Any]=["command":"community-creator","actor":actor,"limit":25]
        if let cursor=cursor{request["cursor"]=cursor}
        call(request){r in
            self.show(r)
            self.communityWorks=[];self.communityPortfolio.removeAllItems();self.communityPortfolioCursor=nil;self.communityPortfolioActor=nil
            guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],
                let portfolio=data["portfolio"] as? [String:Any],let items=portfolio["items"] as? [[String:Any]] else{self.refreshButtons();return}
            self.communityPortfolioCursor=portfolio["nextCursor"] as? [String:Any];self.communityPortfolioActor=actor
            let profile=data["profile"] as? [String:Any]
            let name=profile?["name"] as? String ?? String(actor.prefix(12))
            let bio=profile?["bio"] as? String ?? ""
            var lines:[String]=[name,bio,"Local key: "+actor,"","Published work"]
            for item in items.prefix(25){
                guard let descriptor=self.cardCreation(item),descriptor["id"] is String else{continue}
                self.communityWorks.append(descriptor)
                let title=descriptor["title"] as? String ?? "Published creation"
                self.communityPortfolio.addItem(withTitle:title+" · "+String((descriptor["id"] as? String ?? "").prefix(10)))
                lines.append(title)
            }
            if self.communityWorks.isEmpty{lines.append("No visible published work.")}
            self.output.string=lines.joined(separator:"\n")
            self.status.stringValue="Creator portfolio · signed local key, not proof of personhood."
            self.refreshButtons()
        }
    }
    @objc func openCommunityPortfolioWork(){
        let index=communityPortfolio.indexOfSelectedItem
        guard communityWorks.indices.contains(index) else{return}
        clearCommunityRaster();communityCreation=communityWorks[index];communityAvailable=nil;communityLocalState=nil
        communitySelectionLabel.stringValue="Selected portfolio work · "+(communityCreation?["title"] as? String ?? "Creation")
        communitySelectionBody.stringValue="";communitySelectionMeta.stringValue="Published work · Local signed key"
        refreshButtons();viewCommunityCreation()
    }
    private func queueCreationLocalState(completionStatus:String?=nil,hideTechnical:Bool=false){
        guard hosted,let owner=selectedActor,let id=communityCreation?["id"] as? String,communityCreation?["kind"] as? String != "reviewed-tool" else{return}
        let generation=presentationGeneration
        DispatchQueue.main.async{[weak self] in
            guard let self=self,self.selectedActor==owner,self.presentationGeneration==generation,self.presentationReady,self.routeName()=="feed",self.communityCreation?["id"] as? String==id,!self.busy else{return}
            self.readCreationLocalState(completionStatus:completionStatus,hideTechnical:hideTechnical)
        }
    }
    @objc private func checkCreationLocalState(){readCreationLocalState()}
    private func readCreationLocalState(completionStatus:String?=nil,hideTechnical:Bool=false){
        guard hosted,presentationReady,routeName()=="feed",unlocked,!busy,let owner=selectedActor,
              let creation=communityCreation,let id=creation["id"] as? String,let digest=creation["digest"] as? String,creation["kind"] as? String != "reviewed-tool" else{return}
        communityLocalState=nil;refreshButtons()
        call(["command":"creation-local-state","creationId":id]){r in
            guard self.unlocked,self.selectedActor==owner,self.communityCreation?["id"] as? String==id,self.communityCreation?["digest"] as? String==digest else{return}
            guard r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],let state=CreationLocalState(data),state.id==id,state.digest==digest else{
                self.communityLocalStatus.stringValue="Local state unavailable. Refresh the exact creation.";self.status.stringValue=(completionStatus.map{$0+" "} ?? "")+"Unable to verify current local state.";return
            }
            self.communityLocalState=state;self.communityAvailable=state.available
            if hideTechnical{self.setTechnicalDetails(false)}
            self.status.stringValue=completionStatus ?? "Exact local availability checked. No changes were made.";self.refreshButtons()
        }
    }
    @objc private func exportSignedCreation(){
        guard hosted,presentationReady,routeName()=="feed",unlocked,!busy,let state=communityLocalState,state.capsuleEligible,
            state.id==communityCreation?["id"] as? String,state.digest==communityCreation?["digest"] as? String else{return}
        mutate(["command":"creation-capsule-export","creationId":state.id,"licenseReviewed":true])
    }
    @objc private func revealSignedCreation(){
        guard hosted,presentationReady,!busy,unlocked,let path=communityCapsulePath,let id=communityCapsuleID,id==communityCreation?["id"] as? String,
            allowedCommunityExport(path),URL(fileURLWithPath:path).lastPathComponent.hasSuffix("-creation-"+id+".paradise.json") else{return}
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])
    }
    @objc private func revealVerifiedCreationExport(){
        guard hosted,presentationReady,routeName()=="feed",!busy,let owner=selectedActor,let state=communityLocalState,state.savedCopy=="verified",communityCreation?["id"] as? String==state.id else{return}
        call(["command":"creation-local-export","creationId":state.id,"digest":state.digest]){r in
            guard self.unlocked,self.selectedActor==owner,self.communityCreation?["id"] as? String==state.id,
                r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],data["creationId"] as? String==state.id,data["digest"] as? String==state.digest,
                let p=data["exportPath"] as? String,self.allowedCommunityExport(p) else{self.communityLocalState=nil;self.status.stringValue="Saved file changed or unavailable. Check local availability.";self.refreshButtons();return}
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:p)])
            self.status.stringValue="Revealed exact saved local file. Nothing opened or executed."
        }
    }
    private func communityCreationQuery(previewOnly:Bool){
        guard let owner=selectedActor,let c=communityCreation,let id=c["id"] as? String else{return}
        clearCommunityRaster()
        let kind=c["kind"] as? String ?? ""
        if previewOnly && kind=="image"{loadCommunityRaster(id:id);return}
        if kind=="reviewed-tool"{
            call(["command":"artifact-inspect","releaseId":id]){r in self.show(r);self.status.stringValue="Reviewed repository tool · exact release details."}
            return
        }
        call(["command":"community-creation","creationId":id]){r in
            guard self.unlocked,self.selectedActor==owner,self.communityCreation?["id"] as? String==id else{return}
            self.show(r)
            guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any] else{return}
            self.communityAvailable=data["available"] as? Bool
            let descriptor=(data["descriptor"] as? [String:Any]) ?? (data["creation"] as? [String:Any]) ?? data
            let title=descriptor["title"] as? String ?? "Creation"
            let actualKind=descriptor["kind"] as? String ?? kind
            let version=descriptor["version"] as? String ?? ""
            let license=descriptor["license"] as? String ?? "License unavailable"
            var lines:[String]=[title,actualKind+" · "+version+" · "+license]
            if self.communityAvailable==false{lines.append("Exact local bytes are not available.")}
            if let preview=data["preview"] as? [String:Any]{
                if actualKind=="board",["verified-board","signed-board-remix"].contains(preview["kind"] as? String ?? ""){
                    lines.append("Signed arrangement publisher: "+String((preview["publisher"] as? String ?? "unverified local bytes")))
                    if self.communityAvailable==true,let widgets=preview["widgets"] as? [[String:Any]]{self.showCreationPreviewWidgets(widgets,id:id)}
                }else if actualKind=="layout",preview["kind"] as? String=="board-layout"{
                    lines.append("Board layout · inspect each widget locally")
                    if self.communityAvailable==true,let widgets=preview["widgets"] as? [[String:Any]]{self.showCreationPreviewWidgets(widgets,id:id)}
                }else if actualKind=="layout"{
                    let appearance=preview["theme"] as? String ?? "unknown"
                    let swapped=(preview["swapped"] as? Bool)==true
                    let expanded=(preview["expanded"] as? Bool)==true
                    lines.append("Layout preview · \(appearance), swapped: \(swapped), expanded: \(expanded)")
                    if let widget=preview["widgetTitle"] as? String{lines.append("Widget: "+widget)}
                    if let literal=preview["text"] as? String{lines.append(String(literal.prefix(1024)))}
                    if self.communityAvailable==true,self.unlocked,self.communityCreation?["id"] as? String==id{
                        let widget=preview["widgetTitle"] as? String ?? "Arrangement only"
                        let body=String((preview["text"] as? String ?? "").prefix(1024))
                        let layoutName=expanded ? "Expanded" : "Compact"
                        self.communityLayoutPreview.stringValue=widget+" · "+layoutName+(body.isEmpty ? "" : "\n\n"+body)
                        let light=appearance=="light"
                        self.communityLayoutPreview.textColor=ParadiseTheme.explicit(.text,light:light)
                        self.communityLayoutPreviewCard.layer?.backgroundColor=ParadiseTheme.explicit(.surface,light:light).cgColor
                        self.communityLayoutPreview.isHidden=false;self.communityLayoutPreviewCard.isHidden=false
                        // A single literal layout already has one exact readable card.
                        // Multi-widget board previews retain the sketch and selectable inspector.
                        self.creationBoardSketch.isHidden=true
                        self.creationWidgetPicker.isHidden=true;self.creationWidgetDetail.isHidden=true
                        self.refreshHostedTabHeight();self.contentSurface.layoutSubtreeIfNeeded()
                        _=self.communityLayoutPreview.scrollToVisible(self.communityLayoutPreview.bounds)
                    }
                }else{lines.append("Only safe structural metadata is shown. No media decoder or playback starts here.")}
            }
            if !previewOnly{
                if let previous=descriptor["previous"] as? String{lines.append("Previous version / remix: "+previous)}
                if let digest=descriptor["digest"] as? String{lines.append("Digest: "+digest)}
                if let size=descriptor["size"] as? Int{lines.append("\(size) bytes")}
                lines.append("Creation ID: "+id)
                if let availability=data["availability"] as? [String:Any],let n=availability["localRetentions"] as? Int{lines.append("Verified local copies: \(n)")}
            }
            self.output.string=lines.joined(separator:"\n")
            self.status.stringValue=previewOnly ? "Safe local preview; nothing installed or downloaded.":"Creation details; no automatic use or retention."
            self.refreshButtons()
            self.queueCreationLocalState(completionStatus:self.status.stringValue)
        }
    }
    private func configureRaster(_ view:NSImageView,width:CGFloat,height:CGFloat,label:String){
        view.imageScaling = .scaleProportionallyUpOrDown
        view.widthAnchor.constraint(equalToConstant:width).isActive=true
        view.heightAnchor.constraint(equalToConstant:height).isActive=true
        view.setAccessibilityLabel(label)
        view.isHidden=true
    }
    private func clearCommunityRaster(){communityRasterView.image=nil;communityRasterView.isHidden=true;communityLayoutPreview.stringValue="";communityLayoutPreview.isHidden=true;communityLayoutPreviewCard.isHidden=true;creationPreviewID=nil;creationPreviewWidgets=[];creationBoardSketch.clear();creationWidgetPicker.removeAllItems();creationWidgetPicker.isHidden=true;creationWidgetDetail.stringValue="";creationWidgetDetail.isHidden=true}
    private func showCreationPreviewWidgets(_ widgets:[[String:Any]],id:String){
        guard unlocked,communityCreation?["id"] as? String==id,(1...4).contains(widgets.count),widgets.allSatisfy({w in
            guard let title=w["title"] as? String,title.utf8.count<=128,let content=w["text"] as? String,content.utf8.count<=1024,let size=w["size"] as? String,["compact","expanded"].contains(size) else{return false}
            if let r=w["rect"] as? [String:Int]{guard Set(r.keys)==Set(["x","y","w","h"]),let x=r["x"],let y=r["y"],let width=r["w"],let height=r["h"],(0...1000).contains(x),(0...1000).contains(y),(100...1000).contains(width),(100...1000).contains(height),x+width<=1000,y+height<=1000 else{return false}}
            else if w["rect"] != nil{return false}
            return true
        }) else{return}
        creationPreviewID=id;creationPreviewWidgets=widgets;creationWidgetPicker.removeAllItems()
        for (index,widget) in widgets.enumerated(){creationWidgetPicker.addItem(withTitle:"\(index+1). "+(widget["title"] as? String ?? "Widget"))}
        creationWidgetPicker.selectItem(at:0);creationWidgetPicker.isHidden=false;creationBoardSketch.setWidgets(widgets);selectCreationPreviewWidget()
    }
    @objc private func selectCreationPreviewWidget(){
        guard unlocked,let id=creationPreviewID,communityCreation?["id"] as? String==id,creationPreviewWidgets.indices.contains(creationWidgetPicker.indexOfSelectedItem) else{return}
        let item=creationPreviewWidgets[creationWidgetPicker.indexOfSelectedItem]
        let title=item["title"] as? String ?? "",body=item["text"] as? String ?? "",size=item["size"] as? String ?? ""
        creationWidgetDetail.stringValue=title+" · "+size.capitalized+"\n"+body
        creationWidgetDetail.isHidden=false
    }
    private func loadCommunityRaster(id:String){
        guard let owner=selectedActor else{return}
        clearCommunityRaster()
        call(["command":"community-image-preview","creationId":id]){r in
            if r["unlocked"] as? Bool==false{self.show(r);return}
            guard self.unlocked,self.selectedActor==owner,self.communityCreation?["id"] as? String==id,
                r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],
                let image=communityRaster(data) else{self.clearCommunityRaster();self.status.stringValue="Safe local image preview unavailable.";return}
            self.communityRasterView.image=image;self.communityRasterView.isHidden=false
            self.output.string="Local preview of bounded RGBA pixels. Nothing downloaded, installed, or retained."
            self.status.stringValue="Image preview ready."
        }
    }
    private func clearProfileMedia(){
        stopProfileAudio()
        profileAudioID=nil;profileAudioTitle.stringValue="No local profile audio selected."
        profileMediaActor=nil
        for view in [profileAvatar,profileBanner]{view.image=nil;view.isHidden=true}
        profileMediaStatus.stringValue="Load local avatar and banner explicitly. No remote image is fetched."
    }
    @objc func loadProfileMedia(){
        guard let owner=selectedActor,unlocked,!busy else{return}
        let target=livingPublic?["actor"] as? String ?? owner
        clearProfileMedia()
        call(["command":"community-profile-media","actor":target]){r in
            if r["unlocked"] as? Bool==false{self.show(r);return}
            guard self.unlocked,self.selectedActor==owner,(self.livingPublic?["actor"] as? String ?? owner)==target,
                r["ok"] as? Bool==true,let data=r["data"] as? [String:Any] else{self.status.stringValue="Local profile images unavailable.";return}
            let slots:[(String,NSImageView)]=[("avatar",self.profileAvatar),("banner",self.profileBanner)]
            var visible=0
            for (slot,view) in slots{
                guard let value=data[slot] as? [String:Any],let id=value["creationId"] as? String,
                    id.count==64,id.allSatisfy({$0.isHexDigit}),id==id.lowercased(),let image=communityRaster(value) else{continue}
                view.image=image;view.isHidden=false;visible+=1
            }
            self.profileMediaActor=target
            if let audio=data["audio"] as? [String:Any],let id=audio["creationId"] as? String,
                id.count==64,id.allSatisfy({$0.isHexDigit}),id==id.lowercased(),let title=audio["title"] as? String{
                self.profileAudioID=id;self.profileAudioTitle.stringValue="Profile audio: "+String(title.prefix(128))+" · Click Play to listen."
            }
            self.profileMediaStatus.stringValue=visible==0 ? "No available local profile images.":"Local profile images · "+String(target.prefix(12))
            self.status.stringValue="Local profile image selection loaded. Identity and permissions are unchanged."
        }
    }
    private func setProfileMedia(slot:String,clear:Bool){
        guard let owner=selectedActor,unlocked,!busy else{return}
        let creation:Any
        if clear{
            guard profileMediaActor==owner else{return}
            creation=NSNull()
        }else{
            guard let c=communityCreation,c["actor"] as? String==owner,c["kind"] as? String==(slot=="audio" ? "audio":"image"),
                let id=c["id"] as? String else{return}
            creation=id
        }
        mutate(["command":"profile-media-set","slot":slot,"creationId":creation])
    }
    @objc func setProfileAvatar(){setProfileMedia(slot:"avatar",clear:false)}
    @objc func setProfileBanner(){setProfileMedia(slot:"banner",clear:false)}
    @objc func clearProfileAvatar(){setProfileMedia(slot:"avatar",clear:true)}
    @objc func clearProfileBanner(){setProfileMedia(slot:"banner",clear:true)}
    @objc func setProfileAudio(){setProfileMedia(slot:"audio",clear:false)}
    @objc func clearProfileAudio(){setProfileMedia(slot:"audio",clear:true)}
    @objc func playProfileAudio(){
        guard unlocked,!busy,routeName()=="profile",profileAudioID != nil,let target=profileMediaActor else{return}
        stopProfileAudio()
        mutate(["command":"profile-audio-play","actor":target])
    }
    @objc func stopProfileAudio(){
        profileAudioPlayer?.stop();profileAudioPlayer?.delegate=nil;profileAudioPlayer=nil
        refreshButtons()
    }
    @objc private func applicationHidden(_ notification:Notification){stopProfileAudio()}
    func windowDidMiniaturize(_ notification:Notification){stopProfileAudio()}
    func audioPlayerDidFinishPlaying(_ player:AVAudioPlayer,successfully flag:Bool){
        guard profileAudioPlayer===player else{return}
        stopProfileAudio();status.stringValue=flag ? "Audio finished.":"Audio playback stopped."
    }
    private func startProfileAudio(result:[String:Any],actor:String?){
        guard presentationActive,unlocked,routeName()=="profile",window.isVisible,!window.isMiniaturized,!NSApp.isHidden,
            let actor=actor,actor==profileMediaActor,profileAudioID != nil,
            let data=result["data"] as? [String:Any],let path=data["exportPath"] as? String,
            let digest=data["digest"] as? String,let size=data["size"] as? Int,
            let bytes=readProfilePCM(path:path,digest:digest,size:size) else{status.stringValue="Verified local audio unavailable. Nothing played.";return}
        do{
            let player=try AVAudioPlayer(data:bytes,fileTypeHint:AVFileType.wav.rawValue)
            player.delegate=self;player.numberOfLoops=0;player.volume=0.5
            guard player.play() else{status.stringValue="Unable to play local audio.";return}
            profileAudioPlayer=player;status.stringValue="Playing local profile audio · Stop anytime."
            refreshButtons()
        }catch{status.stringValue="Unable to play verified local audio."}
    }
    private func readProfilePCM(path:String,digest:String,size:Int)->Data?{
        guard size>44,size<=4*1024*1024,URL(fileURLWithPath:path).pathExtension.lowercased()=="wav",
            allowedCommunityExport(path),digest.count==64,digest==digest.lowercased() else{return nil}
        let fd=open(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        guard fd>=0 else{return nil}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? handle.close()}
        var info=stat()
        guard fstat(fd,&info)==0,(info.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG),
            info.st_uid==getuid(),(info.st_mode & 0o077)==0,info.st_size==Int64(size),
            let bytes=try? handle.read(upToCount:size+1),bytes.count==size else{return nil}
        let actual=SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()
        guard actual==digest,validProfilePCM(bytes) else{return nil}
        return bytes
    }
    @objc func viewCommunityCreation(){communityCreationQuery(previewOnly:false)}
    @objc func previewCommunityCreation(){communityCreationQuery(previewOnly:true)}
    @objc func useCommunityCreation(){
        guard let c=communityCreation,let id=c["id"] as? String else{return}
        let kind=c["kind"] as? String ?? ""
        if kind=="reviewed-tool"{mutate(["command":"artifact-install","releaseId":id,"licenseReviewed":true]);return}
        guard kind=="layout",!hosted || communityLocalState?.available==true else{return}
        mutate(["command":"creation-use","creationId":id,"licenseReviewed":true])
    }
    @objc func remixCommunityCreation(){
        guard let c=communityCreation,let id=c["id"] as? String,c["kind"] as? String=="layout",!hosted || communityLocalState?.available==true else{return}
        mutate(["command":"creation-remix","creationId":id,"licenseReviewed":true])
    }
    @objc func downloadCommunityCreation(){
        guard let c=communityCreation,let id=c["id"] as? String,c["kind"] as? String != "reviewed-tool",!hosted || communityLocalState?.available==true else{return}
        mutate(["command":"creation-download","creationId":id,"licenseReviewed":true])
    }
    @objc func seedCommunityCreation(){
        guard let c=communityCreation,let id=c["id"] as? String,
            (!hosted || c["kind"] as? String=="reviewed-tool" || communityLocalState?.retentionEligible==true && communityLocalState?.retained==false),
            confirm("Keep this exact creation locally?","Confirm your retention rights. Keep verified bytes for one hour. This is not a live network upload. Saved downloads remain separate.") else{return}
        let until=Int(Date().timeIntervalSince1970*1000)+3600000
        if c["kind"] as? String=="reviewed-tool"{mutate(["command":"seed","releaseId":id,"rightsConfirmed":true,"expiresAt":until])}
        else{mutate(["command":"creation-seed","creationId":id,"rightsConfirmed":true,"expiresAt":until])}
    }
    @objc func unseedCommunityCreation(){
        guard let c=communityCreation,let id=c["id"] as? String,!hosted || c["kind"] as? String=="reviewed-tool" || communityLocalState?.retained==true else{return}
        if c["kind"] as? String=="reviewed-tool"{mutate(["command":"unseed","releaseId":id])}
        else{mutate(["command":"creation-unseed","creationId":id])}
    }
    private func communityCanonical(_ path:String)->String?{
        guard let raw=realpath(path,nil) else{return nil};defer{free(raw)};return String(cString:raw)
    }
    private func allowedCommunityExport(_ path:String)->Bool{
        guard let base=communityCanonical(bridge.rootPath),communityCanonical(path)==path,path.hasPrefix(base+"/") else{return false}
        var st=stat()
        return lstat(path,&st)==0 && (st.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG) && st.st_uid==getuid() && (st.st_mode & 0o077)==0
    }
    @objc func revealCommunityExport(){
        guard let path=communityExportPath,allowedCommunityExport(path) else{communityExportPath=nil;status.stringValue="The saved local file is no longer available.";refreshButtons();return}
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])
    }
    @objc func toggleCommunityLike(){if (communitySelected?["liked"] as? Bool)==true{unlike()}else{like()}}
    @objc func like(){mutate(["command":"like","target":postID.stringValue,"enabled":true])}
    @objc func unlike(){mutate(["command":"like","target":postID.stringValue,"enabled":false])}
    @objc func repost(){mutate(["command":"repost","target":postID.stringValue])}
    @objc func replyPost(){mutate(["command":"reply","target":postID.stringValue,"text":replyText.stringValue])}
    @objc func thread(){call(["command":"thread","post":postID.stringValue]){r in
        self.show(r)
        if let data=r["data"] as? [String:Any],let items=data["items"] as? [[String:Any]],items.isEmpty{self.output.string="No replies yet."}
    }}
    @objc func post(){mutate(["command":"post","text":message.stringValue])}
    private func removeLibraryRows(_ group:NSStackView){
        let removed=group.arrangedSubviews
        libraryRowButtons.removeAll{button in removed.contains{button.isDescendant(of:$0)}}
        for view in removed{group.removeArrangedSubview(view);view.removeFromSuperview()}
    }
    private func resetRepositoryPresentation(){
        repositorySelection=nil;repositoryOrigin=nil;repositoryScroll=nil;repositoryKeys=[];libraryExactDisclosure.state = .off;libraryExactPanel.isHidden=true
        removeLibraryRows(repositoryRows);repositorySummary.stringValue="";repositoryHistory.stringValue=""
        repositoryDetail.isHidden=true;repositoryList.isHidden=false
    }
    private func resetRoomPresentation(){
        roomSelection=nil;roomOrigin=nil;roomScroll=nil;roomKeys=[]
        removeLibraryRows(roomRows);removeLibraryRows(roomMessages)
        roomSummary.stringValue="";roomText.stringValue="";roomID.stringValue=""
        roomDetail.isHidden=true;roomList.isHidden=false
    }
    private func clearLibraryViews(){
        resetRepositoryPresentation();resetRoomPresentation();repositoryContextName=nil;reviewContext.stringValue="Select a repository before preparing a draft.";reviewDescription.stringValue=""
    }
    private func appendLibraryLabel(_ group:NSStackView,_ text:String){
        let field=label(text);group.addArrangedSubview(field);field.widthAnchor.constraint(equalTo:group.widthAnchor).isActive=true
    }
    private func appendLibraryRow(_ group:NSStackView,title:String,summary:String,index:Int,action:Selector){
        let name=label(title),body=label(summary)
        name.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);body.textColor=ParadiseTheme.secondary
        let open=NSButton(title:"Open",target:self,action:action);open.tag=index;open.setAccessibilityLabel("Open "+title)
        let card=CommunityPostCard(views:[name,body,open]);card.orientation = .vertical;card.alignment = .leading;card.spacing=ParadiseTheme.spaceSM
        card.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceMD,left:ParadiseTheme.spaceMD,bottom:ParadiseTheme.spaceMD,right:ParadiseTheme.spaceMD)
        for field in [name,body]{field.widthAnchor.constraint(equalTo:card.widthAnchor,constant:-2*ParadiseTheme.spaceMD).isActive=true}
        group.addArrangedSubview(card);card.widthAnchor.constraint(equalTo:group.widthAnchor).isActive=true
        libraryRowButtons.append(open)
    }
    @objc private func selectRepositoryRow(_ sender:NSButton){
        guard presentationReady,unlocked,selectedActor != nil,!busy,routeName()=="repositories",repositoryKeys.indices.contains(sender.tag),libraryRowButtons.contains(where:{$0===sender}) else{return}
        let id=repositoryKeys[sender.tag]
        repositoryOrigin=sender;repositoryScroll=repositoryRows.enclosingScrollView?.contentView.bounds.origin
        if repositoryID.stringValue != id{repositoryContextName=nil;draftID.stringValue="";releaseID.stringValue="";reviewID.stringValue="";approvalDigest.stringValue="";reviewDescription.stringValue=""}
        repositoryID.stringValue=id;repoView()
    }
    @objc private func selectRoomRow(_ sender:NSButton){
        guard presentationReady,unlocked,selectedActor != nil,!busy,routeName()=="rooms",roomKeys.indices.contains(sender.tag),libraryRowButtons.contains(where:{$0===sender}) else{return}
        roomOrigin=sender;roomScroll=roomRows.enclosingScrollView?.contentView.bounds.origin
        roomID.stringValue=roomKeys[sender.tag];roomText.stringValue="";roomView()
    }
    private func restoreLibraryFocus(_ group:NSStackView,_ button:NSButton?,_ origin:NSPoint?){
        refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
        if let scroll=group.enclosingScrollView,let origin=origin{scroll.contentView.scroll(to:origin);scroll.reflectScrolledClipView(scroll.contentView)}
        if let button=button{window.makeFirstResponder(button)}
    }
    @objc private func toggleLibraryExact(){
        guard hosted,presentationReady,unlocked,selectedActor != nil,!busy,repositorySelection==repositoryID.stringValue else{return}
        libraryExactPanel.isHidden=libraryExactDisclosure.state != .on
        refreshHostedTabHeight();window.recalculateKeyViewLoop()
    }
    @objc private func backToRepositories(){
        guard presentationReady,!busy else{return}
        repositorySelection=nil;repositorySummary.stringValue="";repositoryHistory.stringValue=""
        repositoryDetail.isHidden=true;repositoryList.isHidden=false;setTechnicalDetails(false)
        restoreLibraryFocus(repositoryRows,repositoryOrigin,repositoryScroll)
    }
    @objc private func backToRooms(){
        guard presentationReady,!busy else{return}
        roomSelection=nil;roomID.stringValue="";roomText.stringValue="";roomSummary.stringValue="";removeLibraryRows(roomMessages)
        roomDetail.isHidden=true;roomList.isHidden=false;setTechnicalDetails(false)
        restoreLibraryFocus(roomRows,roomOrigin,roomScroll)
    }
    @objc private func openLibraryReview(){
        guard presentationReady,unlocked,selectedActor != nil,!busy,repositorySelection==repositoryID.stringValue else{return}
        _=selectHostedRoute("review")
    }
    @objc func repoCreate(){mutate(["command":"repo-create","title":repository.stringValue,"text":descriptionField.stringValue])}
    private func IDs(_ field:NSComboBox,_ rows:[[String:Any]]){
        let prior=field.stringValue;field.removeAllItems()
        field.addItems(withObjectValues:rows.compactMap{$0["id"] as? String})
        field.stringValue=prior
    }
    @objc func reposRead(){call(["command":"repositories"]){r in
        self.show(r)
        guard r["ok"] as? Bool == true,let rows=r["data"] as? [[String:Any]] else{if self.hosted{self.resetRepositoryPresentation()};return}
        self.IDs(self.repositoryID,rows)
        if self.hosted{
            self.resetRepositoryPresentation()
            for row in rows.prefix(128){
                guard let id=row["id"] as? String,!self.repositoryKeys.contains(id),let name=row["name"] as? String else{continue}
                let summary=row["description"] as? String ?? ""
                let drafts=(row["drafts"] as? [[String:Any]])?.count ?? 0,releases=(row["releases"] as? [[String:Any]])?.count ?? 0
                self.appendLibraryRow(self.repositoryRows,title:name,summary:String(summary.prefix(180))+" · \(drafts) drafts · \(releases) releases",index:self.repositoryKeys.count,action:#selector(self.selectRepositoryRow(_:)))
                self.repositoryKeys.append(id)
            }
            if !self.repositoryKeys.contains(self.repositoryID.stringValue){self.repositoryContextName=nil;self.repositoryID.stringValue="";self.draftID.stringValue="";self.releaseID.stringValue="";self.reviewID.stringValue="";self.approvalDigest.stringValue="";self.reviewDescription.stringValue=""}
            if self.repositoryKeys.isEmpty{self.appendLibraryLabel(self.repositoryRows,"No repositories yet. Create one to organize your work.")}

            self.setTechnicalDetails(false)
        }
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
        let id=repositoryID.stringValue,owner=selectedActor
        let request: [String:Any] = ["command":"repository","repo":id]
        call(request) { response in
            guard self.selectedActor==owner,self.repositoryID.stringValue==id else{return}
            self.renderRepository(response)
        }
    }
    private func renderRepository(_ r:[String:Any]) {
        show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any] else{if hosted{repositoryContextName=nil;repositoryID.stringValue="";resetRepositoryPresentation();setTechnicalDetails(true)};return}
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
        if hosted,routeName()=="repositories",let id=data["id"] as? String,id==repositoryID.stringValue,repositoryKeys.contains(id){
            repositorySelection=id;repositoryContextName=name;repositorySummary.stringValue=name
            repositoryHistory.stringValue=[summary,"Drafts · "+String(drafts.count),drafts.map{($0["title"] as? String ?? "Draft")}.joined(separator:"\n"),"Releases · "+String(releases.count),releases.map{($0["title"] as? String ?? "Release")+" · "+($0["version"] as? String ?? "")}.joined(separator:"\n")].filter{!$0.isEmpty}.joined(separator:"\n")
            repositoryList.isHidden=true;repositoryDetail.isHidden=false;setTechnicalDetails(false)
            refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
            repositoryBack.scrollToVisible(repositoryBack.bounds);window.makeFirstResponder(repositoryBack)
        }
    }
    @objc func publish(){mutate(["command":"publish","repo":repositoryID.stringValue,"draft":draftID.stringValue,"review":reviewID.stringValue,"approvalDigest":approvalDigest.stringValue,"visibility":"public","share":true])}
    @objc func roomCreate(){mutate(["command":"room-create","title":roomName.stringValue])}
    @objc func roomsRead(){call(["command":"rooms"]){r in
        self.show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let rows=data["rooms"] as? [[String:Any]] else{if self.hosted{self.resetRoomPresentation()};return}
        self.IDs(self.roomID,rows)
        if self.hosted{
            self.resetRoomPresentation()
            for row in rows.prefix(64){
                guard let id=row["id"] as? String,!self.roomKeys.contains(id),let title=row["title"] as? String else{continue}
                let count=(row["members"] as? [String])?.count ?? 0
                self.appendLibraryRow(self.roomRows,title:title,summary:"Private room · \(count) local member"+(count==1 ? "":"s"),index:self.roomKeys.count,action:#selector(self.selectRoomRow(_:)))
                self.roomKeys.append(id)
            }
            if self.roomKeys.isEmpty{self.appendLibraryLabel(self.roomRows,"No private rooms yet. Create a room or stay on your personal workspace.")}

            self.setTechnicalDetails(false)
        }
        self.output.string=rows.isEmpty ? "No private rooms yet. Create a room or stay on your personal workspace." : rows.map{
            let title=$0["title"] as? String ?? "Room",id=$0["id"] as? String ?? ""
            return title+"\nID: "+id
        }.joined(separator:"\n\n")
    }}
    @objc func roomView(){
        let id=roomID.stringValue,owner=selectedActor
        call(["command":"room","room":id]){r in
        guard self.selectedActor==owner,self.roomID.stringValue==id else{return}
        self.show(r)
        guard r["ok"] as? Bool == true,let data=r["data"] as? [String:Any],let rows=data["messages"] as? [[String:Any]] else{if self.hosted{self.resetRoomPresentation();self.setTechnicalDetails(true)};return}
        let title=data["title"] as? String ?? "Private room"
        self.output.string=title+"\n\n"+(rows.isEmpty ? "No messages yet." : rows.map{row in
            let author=String((row["author"] as? String ?? "").prefix(12));let text=(row["redacted"] as? Bool)==true ? "[Removed]" : (row["text"] as? String ?? "")
            return author+"\n"+text
        }.joined(separator:"\n\n"))
        if self.hosted,self.routeName()=="rooms",data["id"] as? String==id,self.roomKeys.contains(id){
            let opening=self.roomSelection != id
            self.roomSelection=id;self.roomSummary.stringValue=title
            self.removeLibraryRows(self.roomMessages)
            if rows.isEmpty{self.appendLibraryLabel(self.roomMessages,"No messages yet.")}
            for row in rows.suffix(128){
                let author=row["author"] as? String ?? ""
                let text=(row["redacted"] as? Bool)==true ? "[Removed]" : (row["text"] as? String ?? "")
                let sender=self.label(author==owner ? "You":String(author.prefix(12))),body=self.label(text)
                sender.font = .systemFont(ofSize:ParadiseTheme.metadataSize,weight:.semibold);sender.textColor=ParadiseTheme.secondary
                let message=NSStackView(views:[sender,body]);message.orientation = .vertical;message.alignment = .leading;message.spacing=ParadiseTheme.spaceXS
                self.roomMessages.addArrangedSubview(message);message.widthAnchor.constraint(equalTo:self.roomMessages.widthAnchor).isActive=true
                body.widthAnchor.constraint(equalTo:message.widthAnchor).isActive=true
            }

            self.roomList.isHidden=true;self.roomDetail.isHidden=false;self.setTechnicalDetails(false)
            self.refreshHostedTabHeight();self.window.contentView?.layoutSubtreeIfNeeded()
            if opening{self.roomBack.scrollToVisible(self.roomBack.bounds);self.window.makeFirstResponder(self.roomBack)}
        }
    }}
    @objc func roomSend(){
        guard !hosted || (presentationReady && routeName()=="rooms" && roomSelection==roomID.stringValue) else{return}
        mutate(["command":"room-message","room":roomID.stringValue,"text":roomText.stringValue])}
    @objc func recognition(){
        guard let owner=selectedActor else{return}
        clearRecognitionState();refreshButtons()
        call(["command":"recognition"]){r in
            guard self.selectedActor==owner,r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],self.applyRecognition(data) else{
                self.appearancePipe.clear();self.clearRecognitionState();self.status.stringValue="Saved appearance unavailable; controls held.";self.output.string="No cosmetic or achievement evidence was loaded.";return
            }
            self.status.stringValue="Saved appearance and local contribution evidence loaded."
            self.output.string="Only currently available cosmetic choices are offered. Nothing changes until you explicitly save."
        }
    }
    @objc func previewEarnedAppearance(){
        guard unlocked,let owner=selectedActor else{return}
        call(["command":"recognition"]){r in
            guard self.unlocked,self.selectedActor==owner,r["ok"] as? Bool==true,let data=r["data"] as? [String:Any],self.applyRecognition(data),let c=data["cosmetics"] as? [String:Any],self.renderCosmeticPreview(c,view:self.companionPreview,details:self.companionDetails,animate:true) else{self.clearRecognitionState();return}
            self.status.stringValue="Your current earned appearance. This preview does not change the running agent."
        }
    }
    @objc func wearEarnedAppearance(){
        guard unlocked,let owner=selectedActor else{return}
        call(["command":"recognition"]){r in
            guard self.unlocked,self.selectedActor==owner,r["ok"] as? Bool==true,
                let data=r["data"] as? [String:Any],self.applyRecognition(data),let c=data["cosmetics"] as? [String:Any],
                c["format"] as? String=="paradise.cosmetics.v1",c["scope"] as? String=="cosmetic-only",
                let hidden=c["hidden"] as? Bool,let petHidden=c["petHidden"] as? Bool,
                let selected=c["selected"] as? [String:Any],let reduced=selected["reducedMotion"] as? Bool,
                let assets=c["assets"] as? [String:Any],let fill=(assets["petColor"] as? [String:Any])?["fill"] as? String,["#8C1D2C","#C75B79","#365F86","#398054"].contains(fill),
                let shape=(assets["accessory"] as? [String:Any])?["shape"] as? String,["none","bow","cap","glasses","scarf","link"].contains(shape),
                let motion=(assets["animation"] as? [String:Any])?["kind"] as? String,["still","blink","bounce"].contains(motion) else{self.appearancePipe.clear();self.status.stringValue="Appearance unavailable.";return}
            if hidden || petHidden{self.appearancePipe.clear();self.status.stringValue="Appearance hidden by your current preference.";return}
            let cosmetic:[String:Any]=["petColor":["fill":fill],"accessory":["shape":shape],"animation":["kind":reduced ? "still":motion]]
            self.status.stringValue=self.appearancePipe.send(cosmetic) ? "Appearance requested in the local Agent." : "Agent appearance connection unavailable. Your local preview remains available."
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
    private func renderCosmeticPreview(_ c:[String:Any],view:CompanionPetView,details:NSTextField,animate:Bool=false)->Bool{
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
            let selected=c["selected"] as? [String:Any]
            let mayAnimate=animate && selected?["reducedMotion"] as? Bool==false && !hidden
            guard view.setDecorativeAppearance(cosmetics:["petColor":["fill":fill],"accessory":["shape":shape],"animation":["kind":mayAnimate ? motion:"still"]],animate:mayAnimate) else{return false}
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
    @objc func refreshLivingDraftAction(){refreshLivingDraft()}
    @objc func changeLivingAnimation(){livingAnimationExplicit=true;refreshLivingDraft()}
    @objc func replayLivingDraft(){guard unlocked,livingLoaded else{return};refreshLivingDraft();livingDraftPreview.replay()}
    private func refreshLivingDraft(){
        guard unlocked,livingLoaded,selectedActor != nil,let design=livingDesign(),livingDraftPreview.setDesign(design,animate:false) else{livingDraftPreview.clear();livingDraftPreview.isHidden=true;return}
        livingDraftPreview.isHidden=false
    }
    private func strokeCount(){livingStrokeCount.stringValue="\(livingStrokes.count) / 16 strokes"}
    private func defaultLivingEditor(){
        livingTitle.stringValue="My Paradise";livingSignature.stringValue=""
        livingAccent.color=livingColor("#8C1D2C")!;livingBackground.color=livingColor("#FAF2F2")!
        livingStrokeColor.color=livingAccent.color;livingLayout.selectItem(withTitle:"classic")
        livingLicense.selectItem(withTitle:"CC-BY-4.0");livingReduced.state = .on;livingAnimationExplicit=false;livingAnimation.selectItem(withTitle:"draw");livingDuration.selectItem(withTitle:"1600")
        livingWidth.stringValue="4";livingPoints.stringValue="";livingStrokes=[];strokeCount()
    }
    private func clearLivingState(){
        clearProfileMedia()
        clearLivingCompanion()
        livingPrevious=nil;livingOrigin=nil;livingPublic=nil;livingAttachedLicense=nil;livingLoaded=false
        defaultLivingEditor();livingTitle.stringValue="";livingOtherActor.stringValue=""
        livingPreview.clear();if hosted{livingPreview.isHidden=true};livingDraftPreview.clear();livingDraftPreview.isHidden=true;drawingActor=nil;livingIdentity.stringValue="No local profile selected."
    }
    private func loadLivingEditor(_ design:[String:Any])->Bool{
        let legacy=Set(["title","signature","accent","background","layout","strokes","reducedMotion"])
        guard Set(design.keys)==legacy || Set(design.keys)==legacy.union(["animation"]),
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
        if let animation=design["animation"] as? [String:Any]{guard Set(animation.keys)==Set(["kind","durationMs"]),let kind=animation["kind"] as? String,["draw","wipe","still"].contains(kind),let duration=animation["durationMs"] as? Int,[400,800,1600].contains(duration) else{return false};livingAnimation.selectItem(withTitle:kind);livingDuration.selectItem(withTitle:String(duration));livingAnimationExplicit=true}else{livingAnimation.selectItem(withTitle:"draw");livingDuration.selectItem(withTitle:"1600");livingAnimationExplicit=false}
        livingStrokes=strokes;strokeCount();return true
    }
    private func livingDesign()->[String:Any]?{
        let title=livingTitle.stringValue,signature=livingSignature.stringValue
        guard title.utf8.allSatisfy({(32...126).contains($0)}),signature.utf8.allSatisfy({(32...126).contains($0)}),!title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,title.utf8.count<=80,
            signature.utf8.count<=160,let accent=colorLiteral(livingAccent.color),let background=colorLiteral(livingBackground.color),
            let layout=livingLayout.titleOfSelectedItem else{status.stringValue="Enter a title, short signature and two opaque colors.";return nil}
        var result:[String:Any]=["title":title,"signature":signature,"accent":accent,"background":background,"layout":layout,"strokes":livingStrokes,"reducedMotion":livingReduced.state == .on]
        if livingAnimationExplicit{guard let kind=livingAnimation.titleOfSelectedItem,let duration=Int(livingDuration.titleOfSelectedItem ?? ""),[400,800,1600].contains(duration) else{return nil};result["animation"]=["kind":kind,"durationMs":duration]}
        return result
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
        clearProfileMedia()
        guard let owner=selectedActor else{return}
        call(["command":"living-profile"]){r in
            guard r["ok"] as? Bool == true,self.selectedActor==owner else{self.show(r);return}
            self.livingPublic=nil;self.livingPrevious=nil;self.livingOrigin=nil;self.livingAttachedLicense=nil;self.livingLoaded=false
            self.livingPreview.clear();if self.hosted{self.livingPreview.isHidden=true};self.clearLivingCompanion();self.defaultLivingEditor()
            if let record=self.profileRecord(r){
                guard record["actor"] as? String==owner,let id=record["id"] as? String,
                    let design=record["design"] as? [String:Any],self.loadLivingEditor(design),
                    self.livingPreview.setDesign(design) else{self.clearLivingState();self.status.stringValue="Invalid stored profile; editor held.";return}
                self.livingPreview.isHidden=false;self.livingPrevious=id;self.livingOrigin=record["origin"] as? [String:Any]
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
            self.livingLoaded=true;self.refreshLivingDraft();self.refreshButtons()
        }
    }
    @objc func reloadLiving(){guard confirm("Reload saved living profile?","Unsaved editor changes will be discarded; the saved profile is unchanged.") else{return};readLiving()}
    @objc func replayLiving(){livingPreview.replay()}
    private func appendStroke(_ points:[[String:Int]]){
        let total=livingStrokes.reduce(0){sum,item in sum+((item["points"] as? [[String:Any]])?.count ?? 0)}
        guard livingStrokes.count<16,(1...64).contains(points.count),total+points.count<=256,
            let width=Int(livingWidth.stringValue),(1...24).contains(width),
            let color=colorLiteral(livingStrokeColor.color) else{status.stringValue="Stroke limits: 16 strokes, 256 points total, width 1–24.";return}
        livingStrokes.append(["color":color,"width":width,"points":points]);strokeCount();refreshLivingDraft();status.stringValue="Stroke added privately. Review before saving or publishing."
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
    @objc func undoLivingStroke(){if !livingStrokes.isEmpty{livingStrokes.removeLast();strokeCount();refreshLivingDraft();status.stringValue="Last private editor stroke removed."}}
    @objc func importLivingDraft(){
        guard livingLoaded,let draft=readPublicJSON("Select a declarative design-only JSON draft"),loadLivingEditor(draft) else{status.stringValue="Draft refused: expected bounded design-only JSON. No identity or commands accepted.";return}
        clearProfileMedia();livingPreview.clear();if hosted{livingPreview.isHidden=true};clearLivingCompanion();livingIdentity.stringValue="Imported editable design · Not saved or published"
        livingPublic=nil;refreshLivingDraft();refreshButtons();status.stringValue="Draft loaded into editor. Preview or explicitly save after review."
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
        return runHostedModal({a.runModal()}) == .alertFirstButtonReturn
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
            self.livingPreview.isHidden=false;self.clearProfileMedia();self.livingPublic=nil;self.clearLivingCompanion();self.livingIdentity.stringValue="Your local key: \(owner) · Exact \(visibility) preview"
            self.output.string=exact;self.setTechnicalDetails(true)
            if !commit{self.revealLivingPreview();self.cancelLiving("Preview ready. Nothing saved or published.");return}
            let heading=visibility=="public" ? "Publish this public profile?" : "Save this private profile?"
            guard self.confirmLiving(heading,exact+"\nDigest: "+digest) else{self.cancelLiving("Cancelled; no changes applied.");return}
            self.call(["command":"confirm","token":token,"digest":digest,"approved":true]){result in
                guard result["ok"] as? Bool == true else{self.show(result);return}
                self.readLiving()
            }
        }
    }
    private func revealLivingPreview(){
        guard hosted else{return}
        refreshHostedTabHeight();window.contentView?.layoutSubtreeIfNeeded()
        if let caption=displayedPreviewCaption{caption.scrollToVisible(caption.bounds)}else{livingPreview.scrollToVisible(livingPreview.bounds)}
    }
    @objc func previewLiving(){prepareLiving(visibility:"private",commit:false)}
    @objc func saveLivingPrivate(){prepareLiving(visibility:"private",commit:true)}
    @objc func publishLivingPublic(){prepareLiving(visibility:"public",commit:true)}
    @objc func viewLivingPublic(){
        clearProfileMedia()
        let target=livingOtherActor.stringValue
        guard target.count==64,target.allSatisfy({$0.isHexDigit}),target==target.lowercased() else{status.stringValue="Enter the exact 64-character public key fingerprint.";return}
        call(["command":"living-profile","actor":target]){r in
            self.livingPublic=nil;self.livingPreview.clear();if self.hosted{self.livingPreview.isHidden=true};self.clearLivingCompanion()
            guard r["ok"] as? Bool == true else{self.show(r);return}
            guard let record=self.profileRecord(r),record["actor"] as? String==target,
                record["visibility"] as? String=="public",let design=record["design"] as? [String:Any],
                self.livingPreview.setDesign(design) else{self.status.stringValue="No visible public profile for that key.";self.refreshButtons();return}
            self.livingPreview.isHidden=false;self.livingPublic=record;self.livingDraftPreview.cancelDrawing();self.drawingActor=nil;self.livingDraftPreview.clear();self.livingDraftPreview.isHidden=true;self.livingIdentity.stringValue="Public local profile · Key: \(target)"
            self.status.stringValue="Public design viewed. Your editor is unchanged.";self.output.string="Public design · "+(record["license"] as? String ?? "License unavailable")
            self.showLivingAvailability(r);self.renderLivingCompanion(r);self.setTechnicalDetails(true);self.refreshButtons();self.revealLivingPreview()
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
        clearProfileMedia();livingPublic=nil;livingPreview.clear();if hosted{livingPreview.isHidden=true};clearLivingCompanion();livingIdentity.stringValue="Private remix editor · Source \(actor)"
        refreshLivingDraft();refreshButtons();status.stringValue="Remix staged, with attribution. Review before publishing."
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
        guard runHostedModal({p.runModal()}) == .OK,let url=p.url else{return nil}
        guard let bytes=readSelectedRegular(url.path,limit:64*1024),let value=try? JSONSerialization.jsonObject(with:bytes) as? [String:Any] else{status.stringValue="Invalid selected regular public contact/session file.";return nil}
        return value
    }
    func savePublicJSON(_ value:Any,_ name:String){
        guard JSONSerialization.isValidJSONObject(value),let bytes=try? JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]),bytes.count<=64*1024 else{status.stringValue="Invalid public object.";return}
        let p=NSSavePanel();p.nameFieldStringValue=name
        if runHostedModal({p.runModal()}) == .OK,let url=p.url{do{try bytes.write(to:url,options:.withoutOverwriting);status.stringValue="Signed public contact/session saved."}catch{status.stringValue="File save refused; no overwrite."}}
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
    @objc func stageReviewDraft(){guard !hosted || repositoryContextName != nil else{status.stringValue="Choose a repository before preparing your draft.";return};guard confirm("Confirm own artifact rights","Review exact license notice and attribution; only your original rights-authorized literal content.") else{return};reviewed(["command":"repo-draft-local","repo":repositoryID.stringValue,"reviewer":reviewerKey.stringValue,"id":widgetID.stringValue,"version":"1.0.0","title":widgetTitle.stringValue,"text":widgetText.stringValue,"description":hosted ? reviewDescription.stringValue:descriptionField.stringValue,"license":reviewLicense.stringValue,"licenseText":reviewNotice.stringValue,"attribution":reviewAttribution.stringValue,"visibility":"public","share":true,"licenseReviewed":true]){r in self.show(r);if let d=r["data"] as? [String:Any],let id=d["id"] as? String{self.draftID.stringValue=id}}}
    @objc func prepareReviewRequest(){guard !hosted || repositoryContextName != nil else{status.stringValue="Choose your repository before preparing a review.";return};reviewed(["command":"review-request-export","repo":repositoryID.stringValue,"draft":draftID.stringValue,"reviewer":reviewerKey.stringValue,"expiresAt":Int(Date().timeIntervalSince1970*1000)+300000]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.outgoingReviewDigest=d["id"] as? String}}}
    @objc func createReviewSession(){guard confirm("Create short-lived receive session?",reviewerKey.stringValue) else{return};call(["command":"review-channel-session","peer":reviewerKey.stringValue,"expiresAt":Int(Date().timeIntervalSince1970*1000)+240000,"approved":true]){r in self.show(r);if let d=r["data"] as? [String:Any],let v=d["session"]{self.savePublicJSON(v,"Paradise-receive-session.json")}}}
    @objc func sealReviewPacket(){guard let digest=outgoingReviewDigest,let session=readPublicJSON("Select intended recipient's signed receive session"),confirm("Seal exact private review?",digest+"\nRecipient: "+reviewerKey.stringValue) else{return};call(["command":"review-channel-seal","peer":reviewerKey.stringValue,"session":session,"approvedDigest":digest,"approved":true]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.encryptedReviewDigest=d["digest"] as? String}}}
    @objc func saveReviewPacket(){guard let digest=encryptedReviewDigest else{return};let p=NSSavePanel();p.nameFieldStringValue="Paradise-review.json";guard runHostedModal({p.runModal()}) == .OK,let u=p.url,confirm("Write encrypted packet to selected owner-only folder?",digest) else{return};call(["command":"review-file-write","root":u.deletingLastPathComponent().resolvingSymlinksInPath().path,"filename":u.lastPathComponent,"approvedDigest":digest,"approved":true])}
    @objc func openReviewPacket(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=false;guard runHostedModal({p.runModal()}) == .OK,let u=p.url else{return};call(["command":"review-file-read","root":u.deletingLastPathComponent().resolvingSymlinksInPath().path,"filename":u.lastPathComponent,"approved":true]){r in self.show(r);guard let d=r["data"] as? [String:Any],let digest=d["digest"] as? String,self.confirm("Open exact encrypted review packet?",digest) else{return};self.call(["command":"review-channel-open","approvedDigest":digest,"approved":true])}}
    @objc func inspectReviewRequest(){call(["command":"review-request-inspect"]){r in self.show(r);if let d=r["data"] as? [String:Any],let c=d["composer"] as? [String:Any],let digest=c["approvalDigest"] as? String{self.reviewDigest.stringValue=digest}}}
    @objc func approveReviewRequest(){reviewed(["command":"review-request-approve","approvedDigest":reviewDigest.stringValue]){r in self.show(r);if let d=r["data"] as? [String:Any]{self.outgoingReviewDigest=d["id"] as? String}}}
    @objc func importReviewResponse(){reviewed(["command":"review-response-import"]){r in self.show(r);if let d=r["data"] as? [String:Any],let id=d["id"] as? String{self.reviewID.stringValue=id;if !self.reviewDigest.stringValue.isEmpty{self.approvalDigest.stringValue=self.reviewDigest.stringValue}}}}
    @objc func clearReviewSession(){outgoingReviewDigest=nil;encryptedReviewDigest=nil;call(["command":"review-channel-reset"])}
    func secretPrompt(_ title:String)->String?{let a=NSAlert();a.messageText=title;a.informativeText="Use a separate passphrase of at least 16 UTF-8 bytes. It will not be stored in the UI.";let field=NSSecureTextField(frame:NSRect(x:0,y:0,width:300,height:24));a.accessoryView=field;a.addButton(withTitle:"Continue");a.addButton(withTitle:"Cancel");let result=runHostedModal({a.runModal()}) == .alertFirstButtonReturn ? field.stringValue:nil;field.stringValue="";return result}
    @objc func backup(){guard let secret=secretPrompt("Encrypted identity recovery backup"),confirm("Export identity recovery package?","Encrypted local keys and workspace key only. Save separately from your device. This is not a backup of your workspace data.") else{return}
        call(["command":"backup","passphrase":secret,"approved":true]){r in
            guard r["ok"] as? Bool == true,let raw=r["recovery"] as? String,let data=Data(base64Encoded:raw),data.count<=256*1024 else{self.show(r);return}
            let p=NSSavePanel();p.nameFieldStringValue="Paradise-recovery.enc";if self.runHostedModal({p.runModal()}) == .OK,let url=p.url{do{try data.write(to:url,options:.withoutOverwriting);self.status.stringValue="Encrypted recovery saved."}catch{self.status.stringValue="Unable to save without overwriting."}}
        }
    }
    @objc func recover(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=false;guard runHostedModal({p.runModal()}) == .OK,let url=p.url else{return};guard let bytes=readSelectedRegular(url.path,limit:192*1024),let old=secretPrompt("Recovery package passphrase"),let next=secretPrompt("New local vault passphrase"),confirm("Restore only into empty vault?","Existing vaults are never replaced. Workspace files must be restored independently.") else{return};call(["command":"recover","recovery":bytes.base64EncodedString(),"passphrase":old,"newPassphrase":next,"approved":true]){r in self.show(r);if r["unlocked"] as? Bool == true{self.accountStatus()}}}
#if PARADISE_HOSTED_COMMUNITY
    // Installed-shell smoke: the account remains locked and the same
    // presentation is restored without any vault mutation or modal prompt.
    func hostedPresentationSelfTest()->Bool{
        guard hasHostedSurface,!unlocked,selectedActor==nil,!busy,!reviewing,
              hostedSearchScope()==nil,hostedSearchEntries().isEmpty,
              !vaultGate.isHidden,identityGate.isHidden,profileEditor.isHidden,
              recoveryPanel.isHidden,tabs.tabViewType == .noTabsNoBorder else{return false}
        let savedStatus=status.stringValue,root=window.contentView
        setHostedVisible(false)
        let hiddenRefused = !presentationActive && hostedSearchEntries().isEmpty && profileAudioPlayer==nil &&
            !confirm("Synthetic hidden confirmation","Never display approval while hidden")
        setHostedVisible(true)
        let end=Date().addingTimeInterval(12)
        while !hasHostedSurface && Date()<end{RunLoop.current.run(until:Date(timeIntervalSinceNow:0.025))}
        status.stringValue=savedStatus
        return hiddenRefused && hasHostedSurface && window.contentView===root &&
            !unlocked && selectedActor==nil && hostedSearchEntries().isEmpty && profileAudioPlayer==nil
    }
#endif
    // Native package QA only. The caller has already created a real
    // synthetic feed in the private host. No fabricated UI state is injected.
    fileprivate func smokeHostedCommunity(actor:String)->Bool{
        guard hosted,window.contentView !== contentSurface,contentSurface.window===window else{return false}
        func wait(_ check:()->Bool)->Bool{
            let deadline=Date().addingTimeInterval(12)
            while Date()<deadline{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.025))}
            return false
        }
        setHostedVisible(true)
        guard wait({self.hasHostedSurface && self.hostedSearchScope()?.actor==actor}),
            let first=hostedSearchScope(),let entry=hostedSearchEntries().first,
            !selectHostedRoute("invalid-command"),!selectHostedSearchEntry("not-in-feed"),!selectHostedSearchEntry(entry.id),
            !selectHostedSearchEntry(entry.id,actor:"wrong",revision:first.revision),
            !selectHostedSearchEntry(entry.id,actor:first.actor,revision:"stale"),
            selectHostedSearchEntry(entry.id,actor:first.actor,revision:first.revision),!communityContext.isHidden,feedList.isHidden,
            !communitySelectionBody.stringValue.isEmpty,communitySelected?["id"] as? String==entry.id else{return false}
        dismissCommunityContext()
        guard communityContext.isHidden,!feedList.isHidden,communitySelectionBody.stringValue.isEmpty,canLeaveHostedRoute else{return false}
        setHostedVisible(false)
        let outer=contentSurface.superview
        contentSurface.removeFromSuperview()
        guard hostedSearchScope()==nil,hostedSearchEntries().isEmpty,!selectHostedSearchEntry(entry.id),
              profileAudioPlayer==nil,contentSurface.window==nil else{return false}
        guard let outer=outer else{return false}
        outer.addSubview(contentSurface);contentSurface.frame=outer.bounds
        setHostedVisible(true)
        guard wait({self.hostedSearchScope()?.actor==actor}),
              hostedSearchScope()?.revision != first.revision,!selectHostedSearchEntry(entry.id,actor:first.actor,revision:first.revision),window.contentView===outer else{return false}
        guard selectHostedRoute("repositories"),
              wait({!self.busy && self.repositoryKeys.count==1}),
              let repoButton=libraryRowButtons.first(where:{$0.isDescendant(of:repositoryRows)}) else{return false}
        selectRepositoryRow(repoButton)
        guard wait({!self.busy && self.repositorySelection != nil}),repositoryList.isHidden,!repositoryDetail.isHidden,
              repositorySummary.stringValue=="Synthetic repository",libraryExactPanel.isHidden else{return false}
        libraryExactDisclosure.state = .on;toggleLibraryExact()
        guard !libraryExactPanel.isHidden else{return false}
        backToRepositories()
        guard repositoryDetail.isHidden,!repositoryList.isHidden,window.firstResponder===repoButton else{return false}
        guard selectHostedRoute("rooms"),wait({!self.busy && self.roomKeys.count==1}),
              let roomButton=libraryRowButtons.first(where:{$0.isDescendant(of:roomRows)}) else{return false}
        selectRoomRow(roomButton)
        guard wait({!self.busy && self.roomSelection != nil}),roomList.isHidden,!roomDetail.isHidden,
              roomSummary.stringValue=="Synthetic room",roomMessages.arrangedSubviews.count==1 else{return false}
        backToRooms()
        guard roomDetail.isHidden,roomMessages.arrangedSubviews.isEmpty,window.firstResponder===roomButton else{return false}
        lock()
        guard wait({!self.unlocked && !self.busy}),hostedSearchEntries().isEmpty,communityRows.arrangedSubviews.isEmpty,
              repositoryKeys.isEmpty,roomKeys.isEmpty,libraryRowButtons.isEmpty,roomMessages.arrangedSubviews.isEmpty else{return false}
        closeResources()
        return wait({!self.bridge.isRunning})
    }
    func closeResources(){
        guard !closing else{return}
        closing=true;hostedVisible=false;hostedValidation=false;needsHostedRefresh=false;needsHostedCancel=false;presentationGeneration &+= 1
        invalidateHostedSearch()
        stopProfileAudio();livingPreview.suspendPresentation();livingDraftPreview.suspendPresentation()
        clearPrivateViews();unlocked=false;refreshButtons()
        if let observer=miniaturizeObserver{NotificationCenter.default.removeObserver(observer);miniaturizeObserver=nil}
        NotificationCenter.default.removeObserver(self);bridge.close()
    }
    func windowWillClose(_ notification:Notification){
        guard !hosted else{return}
        closeResources();NSApp.terminate(nil)
    }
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
    let smokeText="Synthetic community smoke post."
    guard apply(first,["command":"post","text":smokeText])?["ok"] as? Bool==true else{return false}
    guard apply(first,["command":"repo-create","title":"Synthetic repository","text":"Synthetic local repository only."])?["ok"] as? Bool==true,
          let room=apply(first,["command":"room-create","title":"Synthetic room"]),room["ok"] as? Bool==true,
          let roomData=room["data"] as? [String:Any],let roomID=roomData["id"] as? String,
          apply(first,["command":"room-message","room":roomID,"text":"Synthetic signed local room message."])?["ok"] as? Bool==true else{return false}
    let fixture=URL(fileURLWithPath:args[2]).appendingPathComponent("community-smoke.txt")
    let fixtureBytes=Data("Synthetic original creation fixture.".utf8)
    guard !FileManager.default.fileExists(atPath:fixture.path),
        FileManager.default.createFile(atPath:fixture.path,contents:fixtureBytes,attributes:[.posixPermissions:0o600]) else{return false}
    defer{try? FileManager.default.removeItem(at:fixture)}
    let link=URL(fileURLWithPath:args[2]).appendingPathComponent("community-smoke-link")
    let fifo=URL(fileURLWithPath:args[2]).appendingPathComponent("community-smoke-fifo")
    guard !FileManager.default.fileExists(atPath:link.path),!FileManager.default.fileExists(atPath:fifo.path),
        (try? FileManager.default.createSymbolicLink(at:link,withDestinationURL:fixture)) != nil,
        mkfifo(fifo.path,0o600)==0 else{return false}
    defer{try? FileManager.default.removeItem(at:link);try? FileManager.default.removeItem(at:fifo)}
    guard readSelectedRegular(fixture.path,limit:fixtureBytes.count)==fixtureBytes,
        readSelectedRegular(fixture.path,limit:fixtureBytes.count-1)==nil,
        readSelectedRegular(link.path,limit:64)==nil,readSelectedRegular(fifo.path,limit:64)==nil else{return false}
    print("PASS: selected-file regular, exact size, symlink and FIFO refusal.")
    let stalledScript=URL(fileURLWithPath:args[2]).appendingPathComponent("community-smoke-stall.mjs")
    guard !FileManager.default.fileExists(atPath:stalledScript.path),
        FileManager.default.createFile(atPath:stalledScript.path,contents:Data("setInterval(()=>{},1000);".utf8),attributes:[.posixPermissions:0o600]),
        let stalled=try? LocalSocialBridge(node:args[0],script:stalledScript.path,root:args[2],timeoutSeconds:1) else{return false}
    defer{stalled.close();try? FileManager.default.removeItem(at:stalledScript)}
    let timeoutStart=DispatchTime.now().uptimeNanoseconds
    guard let timeoutResult=ask(stalled,["command":"status"]),timeoutResult["ok"] as? Bool==false,
        timeoutResult["unlocked"] as? Bool==false,
        DispatchTime.now().uptimeNanoseconds-timeoutStart<5_000_000_000,
        ask(stalled,["command":"status"])?["ok"] as? Bool==false else{return false}
    print("PASS: stalled private social transport fails closed within deadline; no further requests accepted.")
    let publish:[String:Any]=["command":"creation-publish","path":fixture.path,"title":"Synthetic creation","description":"Local QA only.",
        "filename":"community-smoke.txt","version":"1.0.0","kind":"file","postType":"publish","previous":NSNull(),"license":"CC0-1.0","rightsConfirmed":true]
    guard apply(first,publish)?["ok"] as? Bool==true,
        let feed=ask(first,["command":"feed","mode":"all","query":"","limit":25]),feed["ok"] as? Bool==true,
        let feedData=feed["data"] as? [String:Any],let cards=feedData["items"] as? [[String:Any]],
        cards.contains(where:{$0["text"] as? String==smokeText}),
        cards.contains(where:{$0["type"] as? String=="publish" && ($0["creation"] as? [String:Any])?["title"] as? String=="Synthetic creation"}) else{return false}
    let communityPanel=LocalSocialPanel(bridge:first,route:"feed")
    guard communityPanel.smokeCommunityCards(cards,actor:actor) else{return false}
    print("PASS: signed local text and generic Publish creation rendered in native Community cards.")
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
    // Reopen the synthetic account via the real private bridge, then exercise
    // hosted view attachment, private search revocation, lock, and shutdown.
    guard ask(second,["command":"unlock","passphrase":secret,"create":false,"approved":true])?["ok"] as? Bool==true,
        ask(second,["command":"select","actor":actor,"approved":true])?["ok"] as? Bool==true else{return false}
    let shell=NSWindow(contentRect:NSRect(x:0,y:0,width:880,height:720),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let outer=NSView(frame:NSRect(x:0,y:0,width:880,height:720))
    shell.title="Synthetic hosted Community";shell.contentView=outer;shell.isReleasedWhenClosed=false
    var invalidations=0
    let hosted=LocalSocialPanel(bridge:second,route:"feed",hostedIn:shell,onRemix:{false},onAppearance:{_ in true},onSearchInvalidated:{invalidations+=1})
    outer.addSubview(hosted.contentSurface);hosted.contentSurface.frame=outer.bounds
    hosted.contentSurface.autoresizingMask=[.width,.height]
    shell.makeKeyAndOrderFront(nil)
    defer{hosted.closeResources();shell.orderOut(nil)}
    guard shell.title=="Synthetic hosted Community",shell.delegate==nil,
          hosted.smokeHostedCommunity(actor:actor),invalidations>0 else{return false}
    print("PASS: real local Community feed, named repository and private room list/detail, exact controls, focus return, route hide/reopen, scoped search, lock, and private host shutdown.")
    return true
}
#if !PARADISE_HOSTED_COMMUNITY
@main struct LocalSocialEntry {
    static func main(){
        var a=Array(CommandLine.arguments.dropFirst())
        let appearanceEnabled=a.last=="--appearance-pipe";if appearanceEnabled{a.removeLast()}
        let app=NSApplication.shared
        if a==["--living-profile-self-test"]{guard CommunityReviewField.selfTest(),LivingProfileView.selfTest(),CommunityBoardSketch.selfTest(),communityRasterSelfTest(),profilePCMSelfTest() else{exit(3)};print("PASS: bounded living profile renderer self-test");exit(0)}
        if a.first=="--living-profile-smoke"{app.setActivationPolicy(.regular);guard nativeLivingSmoke(Array(a.dropFirst())) else{exit(4)};exit(0)}
        guard (3...5).contains(a.count) else{exit(2)}
        let route=a.count>=4 ? a[3]:"feed"
        guard LocalSocialPanel.routes.contains(route),let bridge=try? LocalSocialBridge(node:a[0],script:a[1],root:a[2],appStoreRoot:a.count==5 ? a[4]:nil) else{exit(2)}
        app.setActivationPolicy(.regular)
        let panel=LocalSocialPanel(bridge:bridge,route:route,appearancePipeEnabled:appearanceEnabled)
        panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true);app.run()
    }
}

#endif
