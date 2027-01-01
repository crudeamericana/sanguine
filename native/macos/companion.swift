import AppKit
import Foundation
import Darwin
import CoreFoundation

struct AgentHeartbeat: Decodable,Equatable { let state:String;let activity:String;let sequence:Int;let connected:Bool }
struct DemoReply: Decodable { let ok: Bool; let text: String; let count: Int; let details: String?;let heartbeat:AgentHeartbeat? }
final class DemoBridge {
    let child = Process(), input = Pipe(), output = Pipe()
    let queue = DispatchQueue(label:"sanguine.local-demo")
    private var pending=Data()
    private var failed=false
    private let lifecycleLock=NSLock()
    private var shutdownRequested=false
    private var isClosing:Bool{
        lifecycleLock.lock();defer{lifecycleLock.unlock()}
        return shutdownRequested
    }
    init(executable: String, script: String, extra: [String] = []) throws {
        child.executableURL = URL(fileURLWithPath: executable)
        child.arguments = [script] + extra
        child.environment = ["PATH":"/usr/bin:/bin"]
        child.standardInput = input; child.standardOutput = output; child.standardError = FileHandle.nullDevice
        try child.run()
        let readFD=output.fileHandleForReading.fileDescriptor
        let flags=fcntl(readFD,F_GETFL)
        guard fcntl(input.fileHandleForWriting.fileDescriptor,F_SETNOSIGPIPE,1) != -1,
              flags != -1,fcntl(readFD,F_SETFL,flags | O_NONBLOCK) != -1 else{
            try? input.fileHandleForWriting.close()
            if child.isRunning{child.terminate()}
            throw NSError(domain:"Sanguine",code:5)
        }
    }
    func close(){
        // Closing is route-lifetime scoped, not queued behind a pending provider
        // read. The shell can then reap this exact fixed child at shutdown.
        lifecycleLock.lock()
        guard !shutdownRequested else{lifecycleLock.unlock();return}
        shutdownRequested=true;lifecycleLock.unlock()
        if child.isRunning{child.terminate()}
        queue.async{[self] in
            self.failed=true;self.pending.removeAll()
            try? self.input.fileHandleForWriting.close()
            try? self.output.fileHandleForReading.close()
        }
    }
    func call(_ request: [String:Any], done: @escaping (DemoReply?) -> Void) {
        queue.async {
            let response:DemoReply?
            do{
                let data=try JSONSerialization.data(withJSONObject:request)
                guard !self.failed,!self.isClosing,data.count<=12000,self.child.isRunning else{throw NSError(domain:"Sanguine",code:1)}
                let fd=self.output.fileHandleForReading.fileDescriptor
                var before=pollfd(fd:fd,events:Int16(POLLIN),revents:0)
                guard Darwin.poll(&before,1,0)==0 else{throw NSError(domain:"Sanguine",code:4)}
                try self.input.fileHandleForWriting.write(contentsOf:data+Data([10]))
                // Foundation read(upToCount:) can wait for all requested bytes on
                // a live macOS pipe. Read available bytes with bounded poll instead.
                // The serial queue owns the sole reader. Cancellation is observed
                // within one poll interval; long approved host operations have a cap.
                let deadline=DispatchTime.now().uptimeNanoseconds+180_000_000_000
                var bytes=[UInt8](repeating:0,count:4096)
                while !self.pending.contains(10){
                    guard !self.isClosing,DispatchTime.now().uptimeNanoseconds<deadline else{throw NSError(domain:"Sanguine",code:2)}
                    var p=pollfd(fd:fd,events:Int16(POLLIN),revents:0)
                    let ready=Darwin.poll(&p,1,100)
                    if ready==0 || (ready<0 && errno==EINTR){continue}
                    guard ready>0,(p.revents & Int16(POLLIN|POLLHUP)) != 0 else{throw NSError(domain:"Sanguine",code:2)}
                    let n=bytes.withUnsafeMutableBytes{Darwin.read(fd,$0.baseAddress!,4096)}
                    if n<0 && (errno==EINTR || errno==EAGAIN || errno==EWOULDBLOCK){continue}
                    guard n>0,self.pending.count+n<=24096 else{throw NSError(domain:"Sanguine",code:2)}
                    self.pending.append(contentsOf:bytes.prefix(n))
                }
                guard let end=self.pending.firstIndex(of:10),end-self.pending.startIndex<20000 else{throw NSError(domain:"Sanguine",code:3)}
                let frame=Data(self.pending[..<end]);self.pending.removeSubrange(...end)
                // One request yields exactly one response; reject unsolicited
                // data rather than risk desynchronizing future user commands.
                var after=pollfd(fd:fd,events:Int16(POLLIN),revents:0)
                let extraReady=Darwin.poll(&after,1,0)
                guard self.pending.isEmpty,extraReady>=0,(after.revents & Int16(POLLIN))==0 else{throw NSError(domain:"Sanguine",code:4)}
                guard !self.isClosing else{throw NSError(domain:"Sanguine",code:6)}
                response=try JSONDecoder().decode(DemoReply.self,from:frame)
            }catch{
                self.failed=true;self.pending.removeAll()
                try? self.input.fileHandleForWriting.close()
                self.close()
                response=nil
            }
            DispatchQueue.main.async { done(response) }
        }
    }
    // Recall only: let the sole current serialized operation finish, then
    // signal EOF so the private host can zeroize its key and release state.
    // The panel has already revoked presentation and cannot submit more work.
    func finishInput(){queue.async{[self] in try? self.input.fileHandleForWriting.close()}}
    deinit { try? input.fileHandleForWriting.close() }
}

private final class RecallScrollDocument:NSView{override var isFlipped:Bool{true}}
final class RecallPanel: NSObject,NSTextFieldDelegate {
    let window:NSWindow
    let contentSurface:NSView
    private let hosted:Bool
    private var closed=false
    let passphrase=NSSecureTextField()
    let unlock=NSButton(title:"Unlock private recall",target:nil,action:nil)
    let toggle=NSButton(title:"Enable selected capture",target:nil,action:nil)
    let label=NSTextField(), excerpt=NSTextField(), query=NSTextField()
    let add=NSButton(title:"Save selected reference",target:nil,action:nil)
    let search=NSButton(title:"Search locally",target:nil,action:nil)
    let prepare=NSButton(title:"Preview selected handoff",target:nil,action:nil)
    let delete=NSButton(title:"Delete selected reference",target:nil,action:nil)
    let status=NSTextField(wrappingLabelWithString:"Locked. No automatic capture.")
    private let lockedForm=NSStackView(),unlockedForm=NSStackView(),captureForm=NSStackView(),resultActions=NSStackView()
    private let selectedText=NSTextField(wrappingLabelWithString:"")
    private var selectionSummary="",selectedQuery:String?
    private var deleteAlert:NSAlert?
    private weak var deleteReview:NSTextView?
    var last:DemoReply?
    var busy=false
    var opened=false
    var paused=true
    var selected=false
    let bridge:DemoBridge
    var canLeaveHostedRoute:Bool{!busy && deleteAlert==nil}
    init(bridge:DemoBridge,hostedIn:NSWindow?=nil){
        self.bridge=bridge;hosted=hostedIn != nil
        window=hostedIn ?? NSPanel(contentRect:NSRect(x:0,y:0,width:510,height:580),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        let stack=NSStackView();contentSurface=stack
        super.init()
        if !hosted{window.title="Paradise · Private recall";window.isReleasedWhenClosed=false;window.backgroundColor=ParadiseTheme.background}
        passphrase.placeholderString="Local vault passphrase (12+ characters)"
        label.placeholderString="Reference label"
        excerpt.placeholderString="Paste selected text only"
        query.placeholderString="Search selected references";query.delegate=self
        let controls:[(NSButton,Selector)]=[(unlock,#selector(unlockVault)),(toggle,#selector(toggleCapture)),(add,#selector(addReference)),(search,#selector(searchReferences)),(prepare,#selector(preview)),(delete,#selector(remove))]
        for (b,a) in controls {b.target=self;b.action=a;b.setAccessibilityLabel(b.title)}
        for field in [passphrase,label,excerpt,query]{field.setAccessibilityLabel(field.placeholderString ?? "")}
        func heading(_ title:String,_ large:Bool=false)->NSTextField{
            let text=NSTextField(labelWithString:title);text.font = .systemFont(ofSize:large ? ParadiseTheme.headingSize:ParadiseTheme.titleSize,weight:.semibold);text.textColor=large ? ParadiseTheme.heading:ParadiseTheme.text;return text
        }
        func body(_ text:String)->NSTextField{let field=NSTextField(wrappingLabelWithString:text);field.font = .systemFont(ofSize:ParadiseTheme.bodySize);field.textColor=ParadiseTheme.secondary;return field}
        func group(_ stack:NSStackView,_ views:[NSView],inset:CGFloat=0){
            stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=ParadiseTheme.spaceMD
            for view in views{
                stack.addArrangedSubview(view)
                if view is NSTextField || view is NSStackView{view.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-2*inset).isActive=true}
            }
        }
        let buttons=NSStackView(views:[prepare,delete]);buttons.orientation = .horizontal;buttons.spacing=ParadiseTheme.spaceSM
        let find=NSStackView(views:[query,search]);find.orientation = .horizontal;find.spacing=ParadiseTheme.spaceSM
        query.setContentHuggingPriority(.defaultLow,for:.horizontal)
        search.setContentHuggingPriority(.required,for:.horizontal)
        status.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.medium);status.textColor=ParadiseTheme.text;status.setAccessibilityLabel("Recall status")
        selectedText.font = .systemFont(ofSize:ParadiseTheme.bodySize);selectedText.textColor=ParadiseTheme.text;selectedText.isSelectable=true;selectedText.setAccessibilityLabel("Selected local reference")
        group(resultActions,[heading("Selected reference"),selectedText,buttons])
        group(captureForm,[heading("Save a selected reference"),label,excerpt,add])
        group(lockedForm,[heading("Unlock your encrypted vault"),body("Use your own local passphrase. On a new vault, this becomes its passphrase. Nothing is sent to an AI."),passphrase,unlock])
        group(unlockedForm,[heading("Selected capture"),body("Capture only the text you explicitly paste. No recording, clipboard monitoring or automatic handoff."),toggle,captureForm,heading("Find a reference"),find,resultActions])
        group(stack,[heading("Private recall",true),body("Your private, encrypted references stay on this Mac. A handoff preview never sends automatically."),lockedForm,unlockedForm,status],inset:ParadiseTheme.spaceLG)
        stack.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
        for button in [unlock,add,search]{ParadiseTheme.styleButton(button,emphasized:true)}
        if !hosted{
            let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.drawsBackground=false
            let doc=RecallScrollDocument();doc.addSubview(stack);stack.translatesAutoresizingMaskIntoConstraints=false
            NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:doc.leadingAnchor),stack.trailingAnchor.constraint(equalTo:doc.trailingAnchor),stack.topAnchor.constraint(equalTo:doc.topAnchor),stack.bottomAnchor.constraint(equalTo:doc.bottomAnchor)])
            scroll.documentView=doc;doc.translatesAutoresizingMaskIntoConstraints=false;doc.widthAnchor.constraint(equalTo:scroll.contentView.widthAnchor).isActive=true
            window.contentView=scroll;window.center()
        }
        bridge.child.terminationHandler={[weak self] _ in DispatchQueue.main.async{guard let self=self,!self.closed else{return};self.invalidatePrivateState();self.status.stringValue="Vault connection closed. Reopen private recall.";self.refresh()}}
        refresh()
    }
    func refresh(){
        unlock.isEnabled = !opened && !busy && !closed && bridge.child.isRunning
        passphrase.isEnabled = unlock.isEnabled
        toggle.isEnabled = opened && !busy && !closed
        toggle.title = paused ? "Enable selected capture" : "Pause selected capture";toggle.setAccessibilityLabel(toggle.title)
        add.isEnabled = opened && !paused && !busy && !closed
        label.isEnabled = add.isEnabled;excerpt.isEnabled=add.isEnabled
        query.isEnabled=opened && !busy && !closed;search.isEnabled=query.isEnabled
        prepare.isEnabled=opened && selected && selectedQuery==query.stringValue && !busy && !closed;delete.isEnabled=prepare.isEnabled
        lockedForm.isHidden=opened;unlockedForm.isHidden = !opened
        captureForm.isHidden=paused
        resultActions.isHidden = !selected
        if hosted,contentSurface.window===window{window.recalculateKeyViewLoop()}
    }
    private func invalidateSelection(){selected=false;selectedQuery=nil;selectionSummary="";selectedText.stringValue=""}
    private func invalidatePrivateState(){
        opened=false;paused=true;busy=false;last=nil;invalidateSelection()
        for field in [passphrase,label,excerpt,query]{field.stringValue=""}
    }
    func controlTextDidChange(_ notification:Notification){
        guard notification.object as? NSTextField===query else{return}
        invalidateSelection();last=nil
        status.stringValue="Search to select one reference.";refresh()
    }
    func request(_ m:[String:Any],done:@escaping(DemoReply)->Void){
        guard !closed,!busy,bridge.child.isRunning,(!hosted || contentSurface.window===window) else{return}
        busy=true;last=nil;refresh()
        bridge.call(m){reply in
            guard !self.closed,(!self.hosted || self.contentSurface.window===self.window) else{return}
            self.busy=false;self.last=reply
            self.status.stringValue=reply?.text ?? "Vault unavailable"
            if let r=reply,r.ok{done(r)}
            else if reply==nil{self.invalidatePrivateState();self.status.stringValue="Vault unavailable. Reopen private recall."}
            else{self.invalidateSelection()}
            self.refresh()
        }
    }
    @objc func unlockVault(){
        guard !opened,!busy,!closed else{return}
        let p=passphrase.stringValue;passphrase.stringValue=""
        request(["kind":"unlock","passphrase":p,"approved":true]){r in
            self.opened=true;self.paused=r.text=="Capture paused"
        }
    }
    @objc func toggleCapture(){
        guard opened,!busy,!closed else{return}
        let next = !paused
        request(["kind":"pause","value":next,"approved":true]){_ in self.paused=next;if next{self.label.stringValue="";self.excerpt.stringValue=""}}
    }
    @objc func addReference(){
        guard opened,!paused,!busy,!closed else{return}
        request(["kind":"add","label":label.stringValue,"text":excerpt.stringValue,"approved":true]){_ in
            self.label.stringValue="";self.excerpt.stringValue="";self.invalidateSelection()
        }
    }
    @objc func searchReferences(){
        guard opened,!busy,!closed else{return}
        let exactQuery=query.stringValue
        invalidateSelection()
        request(["kind":"search","query":exactQuery,"approved":true]){r in
            if r.count==1 && self.query.stringValue==exactQuery{
                self.selected=true;self.selectedQuery=exactQuery;self.selectionSummary=r.text
                self.selectedText.stringValue=r.text;self.status.stringValue="One matching reference. Nothing sent."
            }
        }
    }
    @objc func preview(){
        guard opened,selected,selectedQuery==query.stringValue,!busy,!closed else{return}
        request(["kind":"prepare","approved":true]){r in self.selectedText.stringValue=r.text;self.status.stringValue="Preview only · not sent"}
    }
    @objc func remove(){
        guard opened,selected,selectedQuery==query.stringValue,!busy,!closed else{return}
        if hosted{
            let alert=NSAlert();alert.alertStyle = .warning;alert.messageText="Delete this private reference?";alert.informativeText="Review the exact selected reference. This removes it from your encrypted local vault."
            let review=NSTextView(frame:NSRect(x:0,y:0,width:420,height:160));review.string=selectionSummary;review.isEditable=false;review.font = .systemFont(ofSize:ParadiseTheme.bodySize);review.setAccessibilityLabel("Exact selected reference")
            review.isVerticallyResizable=true;review.isHorizontallyResizable=false;review.autoresizingMask=[.width];review.textContainer?.widthTracksTextView=true
            let scroll=NSScrollView(frame:review.frame);scroll.hasVerticalScroller=true;scroll.documentView=review;alert.accessoryView=scroll
            let cancel=alert.addButton(withTitle:"Cancel");cancel.keyEquivalent="\r"
            let destructive=alert.addButton(withTitle:"Delete reference");destructive.hasDestructiveAction=true;destructive.keyEquivalent=""
            deleteAlert=alert;deleteReview=review
            let approved=alert.runModal() == .alertSecondButtonReturn
            review.string="";deleteAlert=nil;deleteReview=nil
            guard approved,!closed,selected,selectedQuery==query.stringValue else{return}
        }
        request(["kind":"delete","approved":true]){_ in self.invalidateSelection()}
    }
    func closeResources(){
        guard !closed else{return};closed=true;invalidatePrivateState()
        if let alert=deleteAlert{
            deleteReview?.string=""
            if NSApp.modalWindow===alert.window{NSApp.abortModal();alert.window.orderOut(nil)}
            deleteAlert=nil;deleteReview=nil
        }
        status.stringValue="Locked. No automatic capture.";refresh()
        bridge.finishInput()
    }
}

// The advanced tools remain independently supervised panels. Shared presentation
// helpers have no bridge, process, file, or permission authority.
private enum AdvancedPanelUI{
    static func heading(_ title:String)->NSTextField{
        let field=NSTextField(labelWithString:title);field.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);field.textColor=ParadiseTheme.heading;return field
    }
    static func label(_ text:String,secondary:Bool=false)->NSTextField{
        let field=NSTextField(wrappingLabelWithString:text);field.font = .systemFont(ofSize:ParadiseTheme.bodySize);field.textColor=secondary ? ParadiseTheme.secondary:ParadiseTheme.text;return field
    }
    static func row(_ views:[NSView])->NSStackView{
        let row=NSStackView(views:views);row.orientation = .horizontal;row.alignment = .centerY;row.spacing=ParadiseTheme.spaceSM;return row
    }
    static func pane(_ title:String,_ view:NSTextView,code:Bool=false)->NSStackView{
        let caption=NSTextField(labelWithString:title);caption.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);caption.textColor=ParadiseTheme.text
        view.isEditable=false;view.isSelectable=true;view.isHorizontallyResizable=false;view.isVerticallyResizable=true;view.autoresizingMask=[.width]
        view.textContainer?.widthTracksTextView=true;view.textContainer?.lineBreakMode = .byCharWrapping
        view.font=code ? .monospacedSystemFont(ofSize:13,weight:.regular):.systemFont(ofSize:ParadiseTheme.bodySize)
        view.textColor=ParadiseTheme.text;view.backgroundColor=ParadiseTheme.surface;view.textContainerInset=NSSize(width:ParadiseTheme.spaceMD,height:ParadiseTheme.spaceSM)
        view.setAccessibilityLabel(title)
        let scroll=NSScrollView();scroll.documentView=view;scroll.hasVerticalScroller=true;scroll.borderType = .bezelBorder
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:180).isActive=true
        let panel=NSStackView(views:[caption,scroll]);panel.orientation = .vertical;panel.alignment = .leading;panel.spacing=ParadiseTheme.spaceSM
        scroll.widthAnchor.constraint(equalTo:panel.widthAnchor).isActive=true
        return panel
    }
    @discardableResult static func install(_ window:NSWindow,_ views:[NSView],flexible:NSView)->NSStackView{
        let stack=NSStackView(views:views);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=ParadiseTheme.spaceMD
        let inset=ParadiseTheme.spaceXL
        stack.edgeInsets=NSEdgeInsets(top:inset,left:inset,bottom:inset,right:inset)
        let container=NSView();stack.translatesAutoresizingMaskIntoConstraints=false;container.addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:container.leadingAnchor),stack.trailingAnchor.constraint(equalTo:container.trailingAnchor),stack.topAnchor.constraint(equalTo:container.topAnchor),stack.bottomAnchor.constraint(equalTo:container.bottomAnchor)])
        for view in views where view is NSTextField || view===flexible{
            view.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-2*inset).isActive=true
        }
        window.backgroundColor=ParadiseTheme.background;window.contentView=container;window.center();return stack
    }
    static func controls(_ buttons:[NSButton]){
        for b in buttons{b.setAccessibilityLabel(b.title);b.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true}
    }
}

final class CodingPanel:NSObject {
    let window=NSPanel(contentRect:NSRect(x:0,y:0,width:840,height:640),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let source=NSTextView(), diff=NSTextView()
    let propose=NSButton(title:"Prepare sample change",target:nil,action:nil), bad=NSButton(title:"Prepare failing sample",target:nil,action:nil)
    let verify=NSButton(title:"Run isolated Blood checks",target:nil,action:nil), apply=NSButton(title:"Apply verified change",target:nil,action:nil)
    let undo=NSButton(title:"Undo last change",target:nil,action:nil), cancel=NSButton(title:"Cancel proposal",target:nil,action:nil)
    let status=AdvancedPanelUI.label("Loading workspace")
    let bridge:DemoBridge
    var last:DemoReply?,busy=false,hasProposal=false,passed=false,canUndo=false
    private var proposalDiff=""
    init(bridge:DemoBridge){
        self.bridge=bridge;super.init()
        window.title="Paradise · Coding workspace";window.isReleasedWhenClosed=false;window.contentMinSize=NSSize(width:720,height:620)
        for (b,a) in [(propose,#selector(prepareGood)),(bad,#selector(prepareBad)),(verify,#selector(check)),(apply,#selector(commit)),(undo,#selector(revert)),(cancel,#selector(discard))] {b.target=self;b.action=a}
        AdvancedPanelUI.controls([propose,bad,verify,apply,undo,cancel])
        let sourcePane=AdvancedPanelUI.pane("Current source · read-only",source,code:true),diffPane=AdvancedPanelUI.pane("Proposed change · not applied",diff,code:true)
        diff.string="No proposal prepared."
        let panes=AdvancedPanelUI.row([sourcePane,diffPane]);panes.distribution = .fillEqually;panes.alignment = .top
        sourcePane.heightAnchor.constraint(equalTo:diffPane.heightAnchor).isActive=true
        status.setAccessibilityLabel("Coding review status")
        AdvancedPanelUI.install(window,[AdvancedPanelUI.heading("Coding workspace"),AdvancedPanelUI.label("Work on a private sample. Prepare a proposal, run isolated checks, then choose whether to apply it.",secondary:true),panes,AdvancedPanelUI.row([propose,bad]),AdvancedPanelUI.row([verify,apply]),AdvancedPanelUI.row([cancel,undo]),status],flexible:panes)
        window.initialFirstResponder=propose;refresh()
        request(["kind":"source","approved":true]){r in self.source.string=r.text;self.status.stringValue=r.ok ? "Ready · no proposal has been applied.":r.text}
    }
    func refresh(){
        propose.isEnabled = !busy;bad.isEnabled = !busy
        verify.isEnabled = !busy && hasProposal
        apply.isEnabled = !busy && passed
        cancel.isEnabled = !busy && hasProposal
        undo.isEnabled = !busy && canUndo && !hasProposal
    }
    func request(_ m:[String:Any],done:@escaping(DemoReply)->Void){
        guard !busy else{return};busy=true;last=nil;status.stringValue="Working on the selected local action…";refresh()
        bridge.call(m){r in
            self.busy=false;self.last=r
            self.status.stringValue=(r?.ok == true) ? "Action complete" : (r?.text ?? "Unavailable")
            if let r=r{done(r)}else{self.passed=false;self.hasProposal=false;self.diff.string="No verified proposal available."}
            self.refresh()
        }
    }
    func prepare(_ failing:Bool){guard !busy else{return};passed=false;request(["kind":"prepare","bad":failing,"approved":true]){r in self.hasProposal=r.ok;self.proposalDiff=r.ok ? r.text:"";self.diff.string=r.text;self.status.stringValue=r.ok ? "Proposal only · run isolated checks before applying.":r.text}}
    @objc func prepareGood(){prepare(false)}
    @objc func prepareBad(){prepare(true)}
    @objc func check(){guard verify.isEnabled else{return};request(["kind":"verify","approved":true]){r in self.passed=r.ok;self.diff.string=self.proposalDiff+"\n\nCheck result:\n"+r.text;self.status.stringValue=r.ok ? "Checks passed · review and apply only when ready.":"Checks failed · original unchanged. See check result."}}
    @objc func commit(){guard apply.isEnabled else{return};request(["kind":"apply","approved":true]){r in if r.ok {self.source.string=r.text;self.canUndo=true;self.hasProposal=false;self.passed=false;self.proposalDiff="";self.diff.string="Verified change applied. Undo remains available.";self.status.stringValue="Applied to the private sample."}}}
    @objc func revert(){guard undo.isEnabled else{return};request(["kind":"undo","approved":true]){r in if r.ok {self.source.string=r.text;self.canUndo=false;self.status.stringValue="Original source restored."}}}
    @objc func discard(){guard cancel.isEnabled else{return};request(["kind":"cancel","approved":true]){r in if r.ok{self.hasProposal=false;self.passed=false;self.proposalDiff="";self.diff.string="No proposal prepared.";self.status.stringValue="Proposal cancelled; source unchanged."}}}
}

final class CleanupPanel:NSObject {
    let window=NSPanel(contentRect:NSRect(x:0,y:0,width:620,height:520),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let audit=NSButton(title:"Audit owned projects",target:nil,action:nil)
    let apply=NSButton(title:"Apply verified cleanup",target:nil,action:nil)
    let undo=NSButton(title:"Undo cleanup",target:nil,action:nil)
    let status=AdvancedPanelUI.label("Ready · no changes made")
    let report=NSTextView()
    let bridge:DemoBridge
    var last:DemoReply?,busy=false,ready=false,applied=false
    private var auditReport=""
    init(bridge:DemoBridge){
        self.bridge=bridge;super.init()
        window.title="Paradise · Cleanup";window.isReleasedWhenClosed=false;window.contentMinSize=NSSize(width:500,height:500)
        audit.target=self;audit.action=#selector(scan)
        apply.target=self;apply.action=#selector(accept)
        undo.target=self;undo.action=#selector(revert)
        AdvancedPanelUI.controls([audit,apply,undo])
        status.setAccessibilityLabel("Cleanup review status")
        report.string="No audit yet. Results will show proposed changes and the exact output verification."
        let pane=AdvancedPanelUI.pane("Audit report · exact local results",report)
        AdvancedPanelUI.install(window,[AdvancedPanelUI.heading("Cleanup review"),AdvancedPanelUI.label("Only explicitly registered owned projects. Audit isolated copies first; no source changes until you choose Apply.",secondary:true),AdvancedPanelUI.row([audit]),pane,AdvancedPanelUI.row([apply,undo]),status],flexible:pane)
        window.initialFirstResponder=audit;refresh()
    }
    func refresh(){audit.isEnabled = !busy && !applied;apply.isEnabled = !busy && ready && !applied;undo.isEnabled = !busy && applied}
    func request(_ kind:String,done:@escaping(DemoReply)->Void){
        guard !busy else{return};busy=true;last=nil;status.stringValue=kind=="audit" ? "Auditing isolated copies…" : "Working…";refresh()
        bridge.call(["kind":kind,"approved":true]){r in
            self.busy=false;self.last=r
            if let r=r{if kind=="audit"{self.auditReport=r.text};self.report.string=kind=="audit" ? r.text:self.auditReport+"\n\n"+r.text;done(r);if !r.ok{self.status.stringValue="Action refused · inspect the report."}}
            else{self.ready=false;self.status.stringValue="Cleanup unavailable";self.report.string="No verified response."}
            self.refresh()
        }
    }
    @objc func scan(){guard audit.isEnabled else{return};ready=false;auditReport="";report.string="Auditing isolated copies…";request("audit"){r in self.ready=r.ok;self.status.stringValue=r.ok ? "Audit only · no source changes applied.":r.text}}
    @objc func accept(){guard apply.isEnabled else{return};request("apply"){r in if r.ok{self.applied=true;self.ready=false;self.status.stringValue="Verified cleanup applied; exact undo available."}}}
    @objc func revert(){guard undo.isEnabled else{return};request("undo"){r in if r.ok{self.applied=false;self.status.stringValue="Original source restored."}}}
}

// Private supervised launcher pipe: data-only optical preference, never an
// account credential, agent status, authorization, or executable instruction.
private final class AppearancePipeReader {
    private var sequence=0
    private var running=false
    private let handle:FileHandle
    init(handle:FileHandle = .standardInput){self.handle=handle}
    private static func number(_ value:Any?)->Int?{
        guard let n=value as? NSNumber,CFGetTypeID(n) != CFBooleanGetTypeID(),
            n.doubleValue.isFinite,n.doubleValue.rounded()==n.doubleValue,
            n.doubleValue>=1,n.doubleValue<=Double(Int32.max) else{return nil}
        return n.intValue
    }
    private func decode(_ bytes:Data)->(Bool,[String:Any]?) {
        guard bytes.count>0,bytes.count<=2048,
              let row=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any],
              Self.number(row["version"])==1,let next=Self.number(row["sequence"]),
              next==sequence+1,let kind=row["kind"] as? String else{return (false,nil)}
        if kind=="clear",Set(row.keys)==["version","kind","sequence"]{sequence=next;return (true,nil)}
        if kind=="appearance",Set(row.keys)==["version","kind","sequence","cosmetics"],
           let recipe=row["cosmetics"] as? [String:Any],CompanionPetView.validSharedAppearance(recipe){
            sequence=next;return (true,recipe)
        }
        return (false,nil)
    }
    func start(_ deliver:@escaping ([String:Any]?)->Void){
        var info=stat()
        guard !running,fstat(handle.fileDescriptor,&info)==0,(info.st_mode&S_IFMT)==S_IFIFO else{deliver(nil);return}
        running=true
        DispatchQueue.global(qos:.utility).async{[self] in
            var pending=Data()
            defer{try? handle.close();DispatchQueue.main.sync{deliver(nil)}}
            do{
                while let chunk=try handle.read(upToCount:2048),!chunk.isEmpty{
                    for byte in chunk{
                        if byte==10{
                            let (valid,recipe)=decode(pending);pending.removeAll(keepingCapacity:true)
                            guard valid else{return}
                            DispatchQueue.main.sync{deliver(recipe)}
                        }else{
                            guard pending.count<2048 else{return}
                            pending.append(byte)
                        }
                    }
                }
            }catch{return}
        }
    }
    static func selfTest()->Bool{
        let reader=AppearancePipeReader()
        func encode(_ value:[String:Any])->Data{(try? JSONSerialization.data(withJSONObject:value)) ?? Data()}
        let recipe=CompanionPetView.freeRecipe(color:1,accessory:1,animation:0)
        let result=reader.decode(encode(["version":1,"kind":"appearance","sequence":1,"cosmetics":recipe]))
        guard result.0,result.1 != nil else{return false}
        guard !reader.decode(encode(["version":1,"kind":"clear","sequence":1])).0 else{return false}
        guard !reader.decode(encode(["version":1,"kind":"appearance","sequence":2,"cosmetics":["status":"working"]])).0 else{return false}
        let clear=reader.decode(encode(["version":1,"kind":"clear","sequence":2]))
        return clear.0 && clear.1==nil && !reader.decode(Data(repeating:65,count:2049)).0
    }
}

// A presentation-only transcript. Never used to construct a host request,
// never serialized or persisted; retain only the exact typed prompt and reply.
private struct LocalAgentDisplayTranscript{
    private struct Turn{
        let prompt:String
        var reply:String?=nil
        var ok=false
        var rendered:String{
            "You\n"+prompt+"\n\n"+(reply.map{(ok ? "Agent":"Request failed")+"\n"+$0} ?? "Awaiting reply…")
        }
    }
    private static let maxTurns=8,maxBytes=64*1024
    private var turns:[Turn]=[]
    var text:String{turns.map{$0.rendered}.joined(separator:"\n\n")}
    private mutating func trim(){
        while turns.count>Self.maxTurns || (turns.count>1 && text.utf8.count>Self.maxBytes){turns.removeFirst()}
    }
    mutating func begin(_ prompt:String)->Bool{
        guard !prompt.isEmpty,prompt.utf8.count<=8192,turns.last.map({$0.reply != nil}) ?? true else{return false}
        turns.append(Turn(prompt:prompt));trim();return true
    }
    mutating func finish(_ reply:String,ok:Bool)->Bool{
        guard !turns.isEmpty,turns[turns.count-1].reply==nil else{return false}
        // Preserve the exact response or fall back to the original response
        // pane; never imply a truncated preview is the complete review.
        guard reply.utf8.count<=20000 else{turns.removeLast();return false}
        turns[turns.count-1].reply=reply;turns[turns.count-1].ok=ok;trim();return true
    }
    mutating func clear(){turns.removeAll()}
    static func selfTest()->Bool{
        var trial=LocalAgentDisplayTranscript()
        guard trial.begin("first"),!trial.begin("concurrent"),trial.finish("exact reply",ok:true),
              trial.text=="You\nfirst\n\nAgent\nexact reply",
              !trial.finish("repeat",ok:true),!trial.begin(String(repeating:"a",count:8193)) else{return false}
        for index in 0..<12{
            guard trial.begin("\(index)"+String(repeating:"p",count:8190)),
                  trial.finish(String(repeating:"r",count:19000),ok:index%2==0),
                  trial.turns.count<=Self.maxTurns,trial.text.utf8.count<=Self.maxBytes else{return false}
        }
        guard !trial.text.contains("first"),trial.begin("oversize"),
              !trial.finish(String(repeating:"r",count:20001),ok:true),!trial.text.contains("oversize") else{return false}
        trial.clear();return trial.text.isEmpty
    }
}

final class LocalAgentPanel:NSObject,NSWindowDelegate,NSTextFieldDelegate {
    let window:NSWindow
    private let hosted:Bool
    private let onShowChat:(()->Void)?
    private let onOpenRecall:(()->Void)?
    private var hostedVisible=false,resourcesClosed=false
    private(set) var contentSurface:NSView=NSView()
    var hasHostedAppearance:Bool{hosted && sharedAppearance != nil}
    let pet=NSPanel(contentRect:NSRect(x:0,y:0,width:300,height:340),styleMask:[.titled,.closable,.utilityWindow],backing:.buffered,defer:false)
    let showPet=NSButton(title:"Show companion",target:nil,action:nil)
    let petChat=NSButton(title:"Talk to your agent",target:nil,action:nil)
    let petPin=NSButton(checkboxWithTitle:"Keep above windows",target:nil,action:nil)
    let petStatus=NSTextField(wrappingLabelWithString:"No agent connected")
    private let routeHeartbeat=ParadiseMeasuredStatusField(wrappingLabelWithString:"No agent connected")
    private let draftStatus=ParadiseMeasuredStatusField(wrappingLabelWithString:"")
    private var draftReadiness=ParadiseDraftReadiness()
#if PARADISE_AGENT_STREAM_FIXTURE
    private var fixtureConfig:(node:String,script:String)?
    private var fixtureEpoch=AgentStreamBinding.opaque(),fixtureBinding:AgentStreamBinding?
    private var fixtureStream:AgentStreamFixtureBridge?
    private weak var fixtureHint:NSTextField?
#endif
    private let conversationTitle=NSTextField(labelWithString:"Conversation")
    private let conversation=NSTextField(wrappingLabelWithString:"")
    private var displayTranscript=LocalAgentDisplayTranscript()
    var onSearchInvalidated:(()->Void)?
    private var conversationSearchRevision=UUID().uuidString
    private func invalidateConversationSearch(){
        conversationSearchRevision=UUID().uuidString
        onSearchInvalidated?()
    }
    // Search exposes only the existence of the currently mounted conversation.
    // Neither the typed prompt nor the model response becomes search metadata.
    func hostedConversationSearchRevision()->String?{
        guard hosted,hostedVisible,contentSurface.window===window,!resourcesClosed,
              !busy,!closed,connected,bridge.child.isRunning,!conversation.isHidden,
              !conversation.stringValue.isEmpty else{return nil}
        return conversationSearchRevision
    }
    @discardableResult func selectHostedConversation(expectedRevision:String)->Bool{
        guard hostedConversationSearchRevision()==expectedRevision else{return false}
        contentSurface.layoutSubtreeIfNeeded()
        conversation.scrollToVisible(conversation.bounds)
        _=window.makeFirstResponder(conversation)
        return true
    }
    let petView=CompanionPetView(frame:.zero)
    private let desktopPetView=CompanionPetView(frame:.zero)
    private let desktopPetStatus=NSTextField(wrappingLabelWithString:"No agent connected")
    private let companionContext=NSStackView()
    private let companionDisclosure=NSButton(title:"Companion",target:nil,action:nil)
    let recallShortcut=NSButton(title:"Private recall",target:nil,action:nil)
    let petReduced=NSButton(checkboxWithTitle:"Reduce motion",target:nil,action:nil)
    let petColor=NSPopUpButton(),petAccessory=NSPopUpButton(),petAnimation=NSPopUpButton()
    let petHide=NSButton(title:"Hide companion",target:nil,action:nil)
    private var lastHeartbeat:AgentHeartbeat?
    private var heartbeatState="disconnected",heartbeatTransient:String?
    private var heartbeatTimer:Timer?
    private var transportLost=false
    private var sharedAppearance:[String:Any]?
    private var appearanceReader:AppearancePipeReader?
    private let appearanceLabel=NSTextField(wrappingLabelWithString:"Free appearance · Customize earned looks in Community")
    var petLifecycleState:String{closed ? "disconnected" : heartbeatTransient ?? heartbeatState}
    let scanSpecs=NSButton(title:"Find models for this Mac",target:nil,action:nil)
    let recommendations=NSPopUpButton(),reviewDownload=NSButton(title:"Review download…",target:nil,action:nil)
    let downloadStatus=NSButton(title:"Download progress",target:nil,action:nil),cancelDownload=NSButton(title:"Cancel download request",target:nil,action:nil)
    let externalSetup=NSButton(title:"Connect an external agent (MCP setup)",target:nil,action:nil)
    let planAccounts=NSPopUpButton(),planModels=NSPopUpButton()
    let planStatus=NSButton(title:"Find ChatGPT accounts",target:nil,action:nil),planSignIn=NSButton(title:"Continue with ChatGPT",target:nil,action:nil),planCancel=NSButton(title:"Cancel sign-in",target:nil,action:nil),planLoad=NSButton(title:"Load plan models",target:nil,action:nil),planUse=NSButton(title:"Use selected ChatGPT model",target:nil,action:nil),planSignOut=NSButton(title:"Sign out selected account",target:nil,action:nil),planUsage=NSButton(title:"Manage ChatGPT usage",target:nil,action:nil)
    let providerAgentInfo=NSButton(title:"Gemini / Grok existing agent options",target:nil,action:nil)
    var planMode=false,planWaiting=false,planReady=false,planPoll:Timer?
    let provider=NSPopUpButton(),providerInfo=NSButton(title:"Provider & subscription options",target:nil,action:nil)
    let mcpPort=NSTextField(),mcpProtocol=NSPopUpButton(),mcpConnect=NSButton(title:"Connect local MCP",target:nil,action:nil)
    let mcpList=NSButton(title:"List available tools",target:nil,action:nil),mcpName=NSTextField(),mcpArgs=NSTextField(),mcpReview=NSButton(title:"Review tool call",target:nil,action:nil),mcpClose=NSButton(title:"Disconnect MCP",target:nil,action:nil)
    var mcpConnected=false,downloadActive=false
    let discover=NSButton(title:"Find installed models",target:nil,action:nil)
    let models=NSPopUpButton()
    let compatiblePort=NSTextField(),compatibleModel=NSTextField()
    let compatible=NSButton(title:"Connect local service…",target:nil,action:nil)
    let acpSocket=NSTextField(),acpDirectory=NSTextField()
    let acp=NSButton(title:"Connect existing agent…",target:nil,action:nil)
    let cloudModel=NSTextField(),cloudKey=NSSecureTextField()
    let cloud=NSButton(title:"Choose provider…",target:nil,action:nil)
    let connect=NSButton(title:"Connect model",target:nil,action:nil)
    let prompt=NSTextField(),send=NSButton(title:"Send",target:nil,action:nil)
    let grant=NSButton(checkboxWithTitle:"Allow synthetic workspace summary",target:nil,action:nil)
    let stop=NSButton(title:"Disconnect",target:nil,action:nil)
    let response=NSTextField(wrappingLabelWithString:"Choose an AI to start chatting. You can use Paradise without one.")
    fileprivate let advancedToggle=NSButton(checkboxWithTitle:"Advanced connections",target:nil,action:nil)
    fileprivate let advancedConnections=NSStackView()
    private let connectionDisclosure=NSButton(title:"AI connections",target:nil,action:nil)
    private let connectionDetails=NSStackView()
    private let chatWorkspace=NSStackView()
    private let localDownloadDetails=NSStackView()
    private var localModelRow:NSStackView?,recommendationRow:NSStackView?,downloadActionRow:NSStackView?,planModelGroup:NSStackView?
    private let localDownloadDisclosure=NSButton(title:"Find a model for this Mac",target:nil,action:nil)
    private let reopenConnection=NSButton(title:"Reopen AI connection",target:nil,action:nil)
    private var responseConnectionMode:Int?
    fileprivate let connectionMode=NSSegmentedControl(labels:["Local","ChatGPT","API key"],trackingMode:.selectOne,target:nil,action:nil)
    fileprivate let localConnections=NSStackView(),planConnections=NSStackView(),apiConnections=NSStackView()
    let bridge:DemoBridge
    var busy=false,connected=false,closed=false,cloudMode=false,acpMode=false
    var last:DemoReply?
    init(bridge:DemoBridge,hostedIn:NSWindow?=nil,onShowChat:(()->Void)?=nil,onOpenRecall:(()->Void)?=nil){
        self.bridge=bridge
        self.hosted=hostedIn != nil
        self.onShowChat=onShowChat;self.onOpenRecall=onOpenRecall
        self.window=hostedIn ?? NSPanel(contentRect:NSRect(x:0,y:0,width:510,height:675),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        super.init()
        if !hosted{window.title="Paradise · Agent";window.isReleasedWhenClosed=false;window.delegate=self;window.backgroundColor=ParadiseTheme.background}
        for (b,a) in [(discover,#selector(list)),(connect,#selector(select)),(compatible,#selector(selectCompatible)),(acp,#selector(selectACP)),(cloud,#selector(selectCloud)),(send,#selector(turn)),(stop,#selector(disconnect)),(showPet,#selector(showCompanion)),(petChat,#selector(showChat)),(petPin,#selector(pinCompanion)),(scanSpecs,#selector(scanHardware)),(reviewDownload,#selector(reviewModelDownload)),(downloadStatus,#selector(checkDownload)),(cancelDownload,#selector(cancelModelDownload)),(providerInfo,#selector(showProviderOptions)),(mcpConnect,#selector(connectMCP)),(mcpList,#selector(listMCP)),(mcpReview,#selector(reviewMCP)),(mcpClose,#selector(disconnectMCP)),(externalSetup,#selector(showExternalSetup)),(planStatus,#selector(readPlanStatus)),(planSignIn,#selector(beginPlan)),(planCancel,#selector(cancelPlan)),(planLoad,#selector(loadPlanModels)),(planUse,#selector(usePlanModel)),(planSignOut,#selector(signOutPlan)),(planUsage,#selector(openPlanUsage)),(providerAgentInfo,#selector(showProviderAgents))]{b.target=self;b.action=a}
        prompt.placeholderString="Message your agent";prompt.delegate=self;prompt.target=self;prompt.action=#selector(turn);prompt.setAccessibilityLabel("Message your agent")
        compatiblePort.placeholderString="Port";compatiblePort.stringValue="11434";compatibleModel.placeholderString="Existing model name"
        acpSocket.placeholderString="Private ACP socket path";acpDirectory.placeholderString="Private session directory"
        provider.addItems(withTitles:["OpenAI","Anthropic","Google Gemini","OpenRouter"]);provider.selectItem(at:0)
        cloudModel.placeholderString="Provider model ID";mcpPort.placeholderString="Local MCP port";mcpProtocol.addItems(withTitles:["2026-07-28","2025-11-25"]);mcpName.placeholderString="Exact tool name from list";mcpArgs.placeholderString="JSON object arguments";mcpArgs.stringValue="{}";cloudKey.placeholderString="API key for this turn (not saved)"
        let heading=NSTextField(labelWithString:"Agent");heading.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);heading.textColor=ParadiseTheme.heading;heading.setAccessibilityLabel("Agent")
        let hint=NSTextField(wrappingLabelWithString:"Bring an AI you already use. Paradise works without one, and every paid request requires your approval.");hint.textColor=ParadiseTheme.secondary;hint.font = .systemFont(ofSize:ParadiseTheme.bodySize)
#if PARADISE_AGENT_STREAM_FIXTURE
        fixtureHint=hint
#endif
        func section(_ title:String)->NSTextField{let label=NSTextField(labelWithString:title);label.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);label.textColor=ParadiseTheme.text;return label}
        advancedConnections.orientation = .vertical;advancedConnections.alignment = .leading;advancedConnections.spacing=ParadiseTheme.spaceSM
        for view in [section("Existing local service"),compatiblePort,compatibleModel,compatible,section("Existing agent (ACP)"),acpSocket,acpDirectory,acp,section("Local tools (MCP)"),mcpPort,mcpProtocol,mcpConnect,mcpList,mcpName,mcpArgs,mcpReview,mcpClose,externalSetup,providerAgentInfo] as [NSView]{advancedConnections.addArrangedSubview(view)}
        advancedToggle.target=self;advancedToggle.action=#selector(toggleAdvancedConnections);advancedToggle.setAccessibilityLabel("Advanced connections");advancedConnections.isHidden=true
        // Selecting a connection category changes only the visible form, never
        // connects a provider, downloads a model, or grants tool permissions.
        for group in [localConnections,planConnections,apiConnections]{
            group.orientation = .vertical;group.alignment = .leading;group.spacing=ParadiseTheme.spaceSM
        }
        if hosted{
            func row(_ views:[NSView])->NSStackView{let row=NSStackView(views:views);row.orientation = .horizontal;row.spacing=ParadiseTheme.spaceSM;return row}
            models.setAccessibilityLabel("Installed model");recommendations.setAccessibilityLabel("Recommended local model");planAccounts.setAccessibilityLabel("ChatGPT account");planModels.setAccessibilityLabel("Eligible ChatGPT model")
            let localHint=NSTextField(wrappingLabelWithString:"Use a model already installed on your Mac, or explicitly review an optional download.");localHint.textColor=ParadiseTheme.secondary
            let planHint=NSTextField(wrappingLabelWithString:"Use an eligible existing ChatGPT plan. Sign-in opens the official system browser only when you choose it.");planHint.textColor=ParadiseTheme.secondary
            let apiHint=NSTextField(wrappingLabelWithString:"Choose a provider and model. Your key is required for each message and is never saved.");apiHint.textColor=ParadiseTheme.secondary
            for button in [discover,planStatus,cloud,send,reopenConnection]{ParadiseTheme.styleButton(button,emphasized:true)}
            localDownloadDetails.orientation = .vertical;localDownloadDetails.alignment = .leading;localDownloadDetails.spacing=ParadiseTheme.spaceSM
            let installed=row([models,connect]),recommendation=row([recommendations,reviewDownload]),downloadActions=row([downloadStatus,cancelDownload])
            localModelRow=installed;recommendationRow=recommendation;downloadActionRow=downloadActions
            for view in [scanSpecs,recommendation,downloadActions] as [NSView]{localDownloadDetails.addArrangedSubview(view)}
            localDownloadDisclosure.target=self;localDownloadDisclosure.action=#selector(toggleLocalDownloadDetails)
            localDownloadDisclosure.setButtonType(.toggle);localDownloadDisclosure.setAccessibilityLabel("Show optional local model discovery and download")
            localDownloadDetails.isHidden=true
            for view in [section("Use an installed model"),localHint,discover,installed,localDownloadDisclosure,localDownloadDetails] as [NSView]{localConnections.addArrangedSubview(view)}
            planAccounts.target=self;planAccounts.action=#selector(planAccountSelectionChanged)
            let planModelsGroup=NSStackView(views:[section("Choose an eligible model"),row([planLoad,planModels,planUse]),planSignOut]);planModelsGroup.orientation = .vertical;planModelsGroup.alignment = .leading;planModelsGroup.spacing=ParadiseTheme.spaceSM;planModelGroup=planModelsGroup
            for view in [section("Use your ChatGPT plan"),planHint,planStatus,row([planAccounts,planSignIn,planCancel]),planModelsGroup,planUsage] as [NSView]{planConnections.addArrangedSubview(view)}
            for view in [section("Use an API key"),apiHint,row([provider,providerInfo]),cloudModel,cloud] as [NSView]{apiConnections.addArrangedSubview(view)}
            for (group,label) in [(localConnections,localHint),(planConnections,planHint),(apiConnections,apiHint)]{label.widthAnchor.constraint(equalTo:group.widthAnchor).isActive=true}
        }else{
            for view in [section("Local models"),discover,models,connect,scanSpecs,recommendations,reviewDownload,downloadStatus,cancelDownload] as [NSView]{localConnections.addArrangedSubview(view)}
            for view in [section("ChatGPT Plus or Pro"),planStatus,planAccounts,planSignIn,planCancel,planLoad,planModels,planUse,planSignOut,planUsage] as [NSView]{planConnections.addArrangedSubview(view)}
            for view in [section("Use an API key"),provider,providerInfo,cloudModel,cloud] as [NSView]{apiConnections.addArrangedSubview(view)}
        }
        connectionMode.setAccessibilityLabel("AI connection type");connectionMode.selectedSegmentBezelColor=ParadiseTheme.accent;connectionMode.selectedSegment=0
        connectionMode.target=self;connectionMode.action=#selector(selectConnectionMode)
        selectConnectionMode()
        routeHeartbeat.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold)
        routeHeartbeat.textColor=ParadiseTheme.accentText
        routeHeartbeat.setAccessibilityLabel("Agent activity status")
        conversationTitle.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold)
        conversationTitle.textColor=ParadiseTheme.text;conversationTitle.isHidden=true
        conversation.font = .systemFont(ofSize:ParadiseTheme.bodySize);conversation.textColor=ParadiseTheme.text
        conversation.isSelectable=true;conversation.isHidden=true
        conversation.setAccessibilityLabel("Temporary local conversation display")
        conversation.toolTip="This display is not sent as additional context. It is cleared when the connection changes."
        draftStatus.font = .systemFont(ofSize:ParadiseTheme.metadataSize);draftStatus.textColor=ParadiseTheme.secondary
        draftStatus.setAccessibilityLabel("Draft readiness");draftStatus.isHidden=true
        let chatActions=NSStackView(views:hosted ? [send]:[send,stop,showPet]);chatActions.orientation = .horizontal;chatActions.spacing=ParadiseTheme.spaceSM
        let divider=NSBox();divider.boxType = .separator
        connectionDisclosure.setButtonType(.pushOnPushOff)
        connectionDisclosure.bezelStyle = .rounded;connectionDisclosure.target=self
        connectionDisclosure.action=#selector(toggleConnectionDetails);connectionDisclosure.state = .on
        connectionDisclosure.setAccessibilityLabel("Show AI connections")
        ParadiseTheme.styleButton(connectionDisclosure,emphasized:true)
        connectionDetails.orientation = .vertical;connectionDetails.alignment = .leading;connectionDetails.spacing=ParadiseTheme.spaceMD
        for view in [connectionMode,localConnections,planConnections,apiConnections,advancedToggle,advancedConnections] as [NSView]{connectionDetails.addArrangedSubview(view)}
        let stack:NSStackView
        if hosted{
            connectionDisclosure.title="Choose a connection";ParadiseTheme.styleButton(connectionDisclosure,emphasized:true)
            showPet.title="Open desktop companion ↗";showPet.toolTip="Optional separate companion window"
            companionDisclosure.setButtonType(.toggle);companionDisclosure.target=self;companionDisclosure.action=#selector(toggleCompanionContext);companionDisclosure.setAccessibilityLabel("Show companion controls")
            recallShortcut.target=self;recallShortcut.action=#selector(openPrivateRecall);recallShortcut.setAccessibilityLabel("Private recall")
            companionContext.orientation = .vertical;companionContext.alignment = .leading;companionContext.spacing=ParadiseTheme.spaceMD;companionContext.isHidden=true
            reopenConnection.target=self;reopenConnection.action=#selector(showChat);reopenConnection.setAccessibilityLabel("Reopen AI connection")
            let sessionActions=NSStackView(views:[connectionDisclosure,reopenConnection,stop,recallShortcut,companionDisclosure]);sessionActions.orientation = .horizontal;sessionActions.spacing=ParadiseTheme.spaceSM
            chatWorkspace.orientation = .vertical;chatWorkspace.alignment = .leading;chatWorkspace.spacing=ParadiseTheme.spaceMD
            for view in [conversationTitle,conversation,prompt,draftStatus,grant,cloudKey,chatActions] as [NSView]{chatWorkspace.addArrangedSubview(view)}
            for view in [conversation,prompt,cloudKey]{view.widthAnchor.constraint(equalTo:chatWorkspace.widthAnchor).isActive=true}
            stack=NSStackView(views:[heading,routeHeartbeat,hint,sessionActions,chatWorkspace,response,divider,companionContext,connectionDetails])
        }else{
            stack=NSStackView(views:[heading,routeHeartbeat,hint,conversationTitle,conversation,prompt,draftStatus,grant,cloudKey,chatActions,response,divider,connectionDisclosure,connectionDetails])
        }
        stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=ParadiseTheme.spaceMD
        stack.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceLG,left:ParadiseTheme.spaceLG,bottom:ParadiseTheme.spaceLG,right:ParadiseTheme.spaceLG)
        // The hosted stack is mounted directly into the shell's existing
        // scrolling route. The separate fallback retains its own scroll view.
        let layoutWidth:NSLayoutDimension
        if hosted{
            contentSurface=stack;layoutWidth=stack.widthAnchor
        }else{
            let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.drawsBackground=false
            let content=NSView();content.addSubview(stack);stack.translatesAutoresizingMaskIntoConstraints=false
            NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:content.leadingAnchor),stack.trailingAnchor.constraint(equalTo:content.trailingAnchor),stack.topAnchor.constraint(equalTo:content.topAnchor),stack.bottomAnchor.constraint(equalTo:content.bottomAnchor)])
            scroll.documentView=content;content.translatesAutoresizingMaskIntoConstraints=false;content.widthAnchor.constraint(equalTo:scroll.contentView.widthAnchor).isActive=true
            contentSurface=scroll;layoutWidth=content.widthAnchor
        }
        let widthViews:[NSView]=hosted ? [routeHeartbeat,hint,chatWorkspace,response,divider,companionContext,connectionDetails]:[routeHeartbeat,hint,conversation,response,prompt,cloudKey,divider,connectionDetails]
        for view in widthViews{view.widthAnchor.constraint(equalTo:layoutWidth,constant:-2*ParadiseTheme.spaceLG).isActive=true}
        if hosted{for group in [localConnections,planConnections,apiConnections]{group.widthAnchor.constraint(equalTo:connectionDetails.widthAnchor).isActive=true}}
        connectionMode.widthAnchor.constraint(equalTo:connectionDetails.widthAnchor).isActive=true
        response.font = .systemFont(ofSize:ParadiseTheme.bodySize);response.textColor=ParadiseTheme.text;response.setAccessibilityLabel("Agent response")
        cloudKey.setAccessibilityLabel("API key for this message")
        for b in [discover,connect,compatible,acp,cloud,send,stop,showPet,scanSpecs,reviewDownload,downloadStatus,cancelDownload,providerInfo,mcpConnect,mcpList,mcpReview,mcpClose,externalSetup,planStatus,planSignIn,planCancel,planLoad,planUse,planSignOut,planUsage,providerAgentInfo]{b.setAccessibilityLabel(b.title)}
        if !hosted{window.contentView=contentSurface;window.center()}
        pet.title="Paradise · Companion";pet.isReleasedWhenClosed=false;pet.isMovableByWindowBackground=true;pet.isFloatingPanel=false;pet.hidesOnDeactivate=false;pet.level = .normal;pet.backgroundColor=ParadiseTheme.background
        petView.widthAnchor.constraint(equalToConstant:260).isActive=true
        petView.heightAnchor.constraint(equalToConstant:126).isActive=true
        petStatus.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);petStatus.textColor=ParadiseTheme.text;petStatus.setAccessibilityLabel("Agent activity status")
        petStatus.widthAnchor.constraint(equalToConstant:260).isActive=true
        petReduced.state = .on;petReduced.target=self;petReduced.action=#selector(updatePetAppearance)
        petColor.addItems(withTitles:CompanionPetView.freeColors.map{$0.0});petColor.target=self;petColor.action=#selector(updatePetAppearance)
        petAccessory.addItems(withTitles:CompanionPetView.freeAccessories.map{$0.0});petAccessory.target=self;petAccessory.action=#selector(updatePetAppearance)
        petAnimation.addItems(withTitles:CompanionPetView.freeAnimations.map{$0.0});petAnimation.target=self;petAnimation.action=#selector(updatePetAppearance)
        petColor.setAccessibilityLabel("Companion color");petAccessory.setAccessibilityLabel("Companion accessory");petAnimation.setAccessibilityLabel("Companion animation");petReduced.setAccessibilityLabel("Reduce companion motion")
        petHide.target=self;petHide.action=#selector(hidePet)
        let colors=NSStackView(views:[NSTextField(labelWithString:"Color"),petColor,NSTextField(labelWithString:"Accessory"),petAccessory])
        colors.orientation = .horizontal;colors.spacing=6
        let motion=NSStackView(views:[NSTextField(labelWithString:"Animation"),petAnimation,petReduced]);motion.orientation = .horizontal;motion.spacing=6
        appearanceLabel.font = .systemFont(ofSize:ParadiseTheme.metadataSize);appearanceLabel.textColor=ParadiseTheme.secondary
        appearanceLabel.widthAnchor.constraint(equalToConstant:260).isActive=true
        let ps:NSStackView
        if hosted{
            let contextHeading=section("Companion appearance")
            let controls=NSStackView(views:[appearanceLabel,colors,motion,showPet]);controls.orientation = .vertical;controls.alignment = .leading;controls.spacing=ParadiseTheme.spaceSM
            let previewRow=NSStackView(views:[petView,controls]);previewRow.orientation = .horizontal;previewRow.alignment = .centerY;previewRow.spacing=ParadiseTheme.spaceXL
            companionContext.addArrangedSubview(contextHeading);companionContext.addArrangedSubview(previewRow)
            previewRow.widthAnchor.constraint(lessThanOrEqualTo:companionContext.widthAnchor).isActive=true
            desktopPetView.widthAnchor.constraint(equalToConstant:260).isActive=true
            desktopPetView.heightAnchor.constraint(equalToConstant:126).isActive=true
            desktopPetStatus.font = .systemFont(ofSize:ParadiseTheme.labelSize,weight:.semibold);desktopPetStatus.textColor=ParadiseTheme.text
            desktopPetStatus.widthAnchor.constraint(equalToConstant:260).isActive=true;desktopPetStatus.setAccessibilityLabel("Agent activity status")
            ps=NSStackView(views:[desktopPetView,desktopPetStatus,petChat,petPin,petHide])
        }else{ps=NSStackView(views:[petView,petStatus,petChat,appearanceLabel,colors,motion,petPin,petHide])}
        ps.orientation = .vertical;ps.alignment = .leading;ps.spacing=ParadiseTheme.spaceSM;ps.edgeInsets=NSEdgeInsets(top:ParadiseTheme.spaceMD,left:ParadiseTheme.spaceMD,bottom:ParadiseTheme.spaceMD,right:ParadiseTheme.spaceMD);pet.contentView=ps
        if hosted{let size=ps.fittingSize;pet.setContentSize(NSSize(width:max(284,ceil(size.width)),height:max(240,ceil(size.height))))}
        petChat.setAccessibilityLabel("Talk to your agent")
        bridge.child.terminationHandler={[weak self] _ in DispatchQueue.main.async{self?.agentTransportLost()}}
        refresh()
        if !bridge.child.isRunning{agentTransportLost()}
    }
    @objc fileprivate func selectConnectionMode(){
        localConnections.isHidden=connectionMode.selectedSegment != 0
        planConnections.isHidden=connectionMode.selectedSegment != 1
        apiConnections.isHidden=connectionMode.selectedSegment != 2
        // Diagnostics describe the selected setup panel, not chat history.
        // Switching panels never changes the selected provider or a grant.
        if let mode=responseConnectionMode,mode != connectionMode.selectedSegment{
            responseConnectionMode=nil
            response.stringValue=connected ? "Connection settings. Your agent remains selected." : "Choose an AI to start chatting. You can use Paradise without one."
        }
    }
    @objc private func planAccountSelectionChanged(){guard hosted else{return};refresh();window.recalculateKeyViewLoop()}
    @objc private func toggleAdvancedConnections(){advancedConnections.isHidden = advancedToggle.state != .on;if !hosted || hostedVisible{window.recalculateKeyViewLoop()}}
    @objc private func toggleLocalDownloadDetails(){
        guard !downloadActive else{localDownloadDisclosure.state = .on;return}
        localDownloadDetails.isHidden=localDownloadDisclosure.state != .on
        if hostedVisible{window.recalculateKeyViewLoop()}
    }
    private func updateHostedSessionPresentation(){
        guard hosted else{return}
        let active=connected || busy || planWaiting || mcpConnected || downloadActive
        chatWorkspace.isHidden = !connected
        stop.isHidden = !active || closed
        reopenConnection.isHidden = !closed
        connectionDisclosure.isHidden=closed
        connectionDisclosure.title=connected ? "Connection settings":"Choose a connection"
        ParadiseTheme.styleButton(connectionDisclosure,emphasized:!connected)
        connectionDetails.isHidden=closed || connectionDisclosure.state != .on
        if downloadActive{localDownloadDisclosure.state = .on;localDownloadDetails.isHidden=false}
        localDownloadDisclosure.isEnabled = !busy && !closed && !downloadActive
        localModelRow?.isHidden=models.numberOfItems==0
        recommendationRow?.isHidden=recommendations.numberOfItems==0
        downloadActionRow?.isHidden = !downloadActive
        planAccounts.isHidden = !planReady;planSignIn.isHidden = !planReady;planCancel.isHidden = !planWaiting
        planModelGroup?.isHidden = !planReady || planAccounts.indexOfSelectedItem<=0
        planModels.isHidden=planModels.numberOfItems==0;planUse.isHidden=planModels.numberOfItems==0
    }
    @objc private func toggleConnectionDetails(){
        connectionDetails.isHidden = connectionDisclosure.state != .on
        ParadiseTheme.styleButton(connectionDisclosure,emphasized:hosted ? !connected:connectionDisclosure.state == .on)
        if !hosted || hostedVisible{window.recalculateKeyViewLoop()}
    }
    #if PARADISE_AGENT_STREAM_FIXTURE
    // Only the separately compiled native QA entry can enable this path.
    func enableStreamFixture(node:String,script:String)->Bool{
        guard fixtureConfig==nil,!connected,!busy,!closed,!resourcesClosed,bridge.child.isRunning else{return false}
        fixtureConfig=(node,script);fixtureEpoch=AgentStreamBinding.opaque()
        fixtureHint?.stringValue="Synthetic response test only. No model, provider or tools are connected."
        prompt.placeholderString="Synthetic test prompt";prompt.setAccessibilityLabel("Synthetic test prompt")
        send.title="Send test prompt";send.setAccessibilityLabel(send.title)
        stop.title="Cancel fixture";stop.setAccessibilityLabel(stop.title)
        response.setAccessibilityLabel("Synthetic response · not AI");response.isSelectable=true
        response.stringValue="Send a test prompt to exercise local streaming."
        refresh();return true
    }
    private func refreshStreamFixture(){
        guard fixtureConfig != nil else{return}
        connectionDisclosure.isHidden=true;connectionDetails.isHidden=true;grant.isHidden=true;chatWorkspace.isHidden=false
        cloudKey.isHidden=true;showPet.isHidden=true;recallShortcut.isHidden=true;companionDisclosure.isHidden=true;companionContext.isHidden=true;grant.state = .off;cloudKey.stringValue=""
        prompt.isEnabled = !busy && !closed && !resourcesClosed && (!hosted || hostedVisible)
        send.isEnabled=prompt.isEnabled
        stop.isEnabled=fixtureStream != nil && fixtureBinding != nil && !closed
        draftStatus.isHidden=true
    }
    private func cancelStreamFixture(clear:Bool=false){
        guard fixtureConfig != nil else{return}
        fixtureBinding=nil;fixtureEpoch=AgentStreamBinding.opaque();fixtureStream?.cancel()
        if clear{response.stringValue="";prompt.stringValue=""}
        else{response.stringValue="Synthetic fixture cancelled. No provider called."}
        if !closed && !resourcesClosed{refreshStreamFixture()}
    }
    private func turnStreamFixture(){
        guard let config=fixtureConfig,fixtureStream==nil,!busy,!closed,!resourcesClosed,
              !connected,(!hosted || hostedVisible),grant.state == .off,cloudKey.stringValue.isEmpty else{return}
        guard !((prompt.currentEditor() as? NSTextView)?.hasMarkedText() ?? false) else{return}
        let approvedText=prompt.stringValue
        guard !approvedText.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,approvedText.utf8.count<=8192,
              let binding=AgentStreamBinding(turnId:AgentStreamBinding.opaque(),epoch:fixtureEpoch),
              (try? AgentStreamWire.request(approvedText,binding:binding)) != nil else{
            response.stringValue="Write a bounded synthetic test prompt first.";return
        }
        discardDraftPreparation();invalidateConversationSearch()
        let stream=AgentStreamFixtureBridge(node:config.node,script:config.script,binding:binding)
        fixtureStream=stream;fixtureBinding=binding;busy=true
        prompt.stringValue="";response.isHidden=false;response.stringValue="Synthetic request accepted · waiting for test bytes."
        refresh()
        let started=stream.start(approvedText:approvedText,partial:{[weak self,weak stream] partial in
            guard let self=self,let stream=stream,self.fixtureStream===stream,self.fixtureBinding==binding,
                  !self.closed,!self.resourcesClosed,(!self.hosted || self.hostedVisible) else{return}
            // Plain text, no animation, no transcript or history enrollment,
            // no search-index/revision change from partial content.
            self.response.stringValue="Synthetic partial · incomplete\n"+partial
        },done:{[weak self,weak stream] result in
            guard let self=self,let stream=stream,self.fixtureStream===stream else{return}
            let current=self.fixtureBinding==binding
            self.fixtureStream=nil;self.fixtureBinding=nil;self.busy=false
            guard !self.closed,!self.resourcesClosed else{return}
            if current && (!self.hosted || self.hostedVisible){
                switch result{
                case .completed(let exact):self.response.stringValue="Synthetic response · verified\n"+exact
                case .cancelled:self.response.stringValue="Synthetic fixture cancelled. No provider called."
                case .failed:self.response.stringValue="Synthetic response failed verification. No provider called."
                }
            }
            self.refresh()
        })
        if !started{fixtureStream=nil;fixtureBinding=nil;busy=false;response.stringValue="Synthetic fixture unavailable.";refresh()}
    }
    func streamFixtureSelfTest()->Bool{
        guard fixtureConfig != nil,hosted,hostedVisible,!busy,!connected,last==nil,
              displayTranscript.text.isEmpty,AgentStreamNativeReceiver.selfTest() else{return false}
        func wait(_ check:()->Bool)->Bool{
            let end=Date(timeIntervalSinceNow:12)
            while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.02))}
            return false
        }
        // Draft alone is not dispatch; same mounted composer/Send as Agent.
        prompt.stringValue="synthetic QA only";prepareDraft()
        guard fixtureStream==nil,!busy else{return false}
        send.performClick(nil);guard busy,wait({self.busy && self.response.stringValue.hasPrefix("Synthetic partial · incomplete")}) else{return false}
        guard displayTranscript.text.isEmpty,last==nil,wait({!self.busy}),response.stringValue=="Synthetic response · verified\nSynthetic response — test only." else{return false}
        prompt.stringValue="cancel synthetic QA";send.performClick(nil)
        guard wait({self.busy && self.response.stringValue.hasPrefix("Synthetic partial · incomplete")}) else{return false}
        stop.performClick(nil)
        guard fixtureBinding==nil,wait({!self.busy}),response.stringValue=="Synthetic fixture cancelled. No provider called." else{return false}
        prompt.stringValue="hide synthetic QA";send.performClick(nil)
        guard wait({self.busy && self.response.stringValue.hasPrefix("Synthetic partial · incomplete")}) else{return false}
        setHostedVisible(false)
        guard response.stringValue.isEmpty,prompt.stringValue.isEmpty,wait({!self.busy}) else{return false}
        setHostedVisible(true)
        guard response.stringValue.isEmpty,displayTranscript.text.isEmpty,last==nil,!connected,fixtureStream==nil else{return false}
        prompt.stringValue="close synthetic QA";send.performClick(nil)
        guard wait({self.busy && self.response.stringValue.hasPrefix("Synthetic partial · incomplete")}) else{return false}
        closeResources()
        return wait({self.fixtureStream==nil && !self.busy}) && closed && displayTranscript.text.isEmpty && last==nil
    }
#endif
    private func discardDraftPreparation(){
        draftReadiness.invalidate();draftStatus.latency.cancel()
        draftStatus.stringValue="";draftStatus.isHidden=true
    }
    private func prepareDraft(){
        let composing=(prompt.currentEditor() as? NSTextView)?.hasMarkedText() ?? false
        draftReadiness.update(prompt.stringValue,eligible:connected && !busy && !closed && (!hosted || hostedVisible),composing:composing)
        let caption=draftReadiness.caption
        if caption.isEmpty{draftStatus.latency.cancel();draftStatus.stringValue="";draftStatus.isHidden=true}
        else{draftStatus.isHidden=false;draftStatus.showMeasured(caption)}
    }
    func controlTextDidChange(_ notification:Notification){
        guard let field=notification.object as? NSTextField,field===prompt else{return}
        prepareDraft()
    }
    func setHostedVisible(_ visible:Bool){
        guard hosted,hostedVisible != visible else{return}
        hostedVisible=visible;invalidateConversationSearch();discardDraftPreparation();routeHeartbeat.latency.cancel();routeHeartbeat.acceptedSendLatency.cancel()
        if !visible{
#if PARADISE_AGENT_STREAM_FIXTURE
            cancelStreamFixture(clear:true)
#endif
            // Retain conversation/selected connection and authorized in-flight
            // work, but never retain an unused credential or one-turn grant
            // in a hidden route. Optional detached pet remains user-owned.
            cloudKey.stringValue="";grant.state = .off
        }else{
            refresh()
            if connected,!busy,!closed{window.makeFirstResponder(cloudMode ? cloudKey : prompt);prepareDraft()}
        }
    }
    func refresh(){
        connectionMode.isEnabled = !busy && !closed
        cloudKey.isHidden = !cloudMode || !connected
        cloudKey.toolTip = "Required for the next message only; never saved."
        discover.isEnabled = !busy && !closed;models.isEnabled = !busy && !closed
        connect.isEnabled = !busy && !closed && models.numberOfItems>0
        compatible.isEnabled = !busy && !closed;compatiblePort.isEnabled=compatible.isEnabled;compatibleModel.isEnabled=compatible.isEnabled
        acp.isEnabled = !busy && !closed;acpSocket.isEnabled=acp.isEnabled;acpDirectory.isEnabled=acp.isEnabled
        cloud.isEnabled = !busy && !closed;cloudModel.isEnabled=cloud.isEnabled;cloudKey.isEnabled=cloudMode && connected && !busy && !closed
        prompt.isEnabled=connected && !busy && !closed;send.isEnabled=prompt.isEnabled;grant.isEnabled=prompt.isEnabled && !cloudMode && !acpMode && !planMode
        scanSpecs.isEnabled = !busy && !closed;recommendations.isEnabled = !busy && !closed;reviewDownload.isEnabled = !busy && !closed && !downloadActive && recommendations.numberOfItems>0
        downloadStatus.isEnabled = !busy && !closed && downloadActive;cancelDownload.isEnabled=downloadStatus.isEnabled
        provider.isEnabled = !busy && !closed;providerInfo.isEnabled=provider.isEnabled
        mcpConnect.isEnabled = !busy && !closed;mcpList.isEnabled = !busy && !closed && mcpConnected;mcpClose.isEnabled=mcpList.isEnabled;mcpReview.isEnabled=mcpList.isEnabled
        planStatus.isEnabled = !busy && !closed;planAccounts.isEnabled = !busy && !closed && !planWaiting;planSignIn.isEnabled = planAccounts.isEnabled && planReady
        planCancel.isEnabled = !busy && !closed && planWaiting;planLoad.isEnabled = planAccounts.isEnabled && planReady && planAccounts.indexOfSelectedItem>0;planModels.isEnabled = !busy && !closed && !planWaiting;planUse.isEnabled = planModels.isEnabled && planModels.numberOfItems>0;planSignOut.isEnabled = planLoad.isEnabled
        stop.isEnabled = !closed
        recallShortcut.isEnabled = hosted && !busy && !resourcesClosed
        updateHostedSessionPresentation()
        refreshHeartbeatAppearance()
#if PARADISE_AGENT_STREAM_FIXTURE
        refreshStreamFixture()
#endif
    }
    private func refreshHeartbeatAppearance(){
#if PARADISE_AGENT_STREAM_FIXTURE
        if fixtureConfig != nil{routeHeartbeat.stringValue="Synthetic QA · no AI provider";petStatus.stringValue="No agent connected";return}
#endif
        let state=petLifecycleState
        let labels:[String:String]=["disconnected":closed ? (transportLost ? "Connection lost · reopen AI chat" : "Disconnected") : "No agent connected",
            "idle":"Agent selected · idle","working":"Request accepted · awaiting reply","waiting-approval":"Waiting for your approval",
            "done":"Last request completed","failed":"Last request failed","unknown":"Status unknown · no progress reported"]
        petStatus.stringValue=labels[state] ?? labels["unknown"]!
        if state != "working"{routeHeartbeat.acceptedSendLatency.cancel()}
        routeHeartbeat.showMeasured(petStatus.stringValue,measure:!hosted || hostedVisible)
        let cosmetics=sharedAppearance ?? CompanionPetView.freeRecipe(color:petColor.indexOfSelectedItem,accessory:petAccessory.indexOfSelectedItem,animation:petAnimation.indexOfSelectedItem)
        petColor.isEnabled=sharedAppearance==nil;petAccessory.isEnabled=sharedAppearance==nil
        petAnimation.isEnabled = sharedAppearance==nil && petReduced.state != .on
        _=petView.setState(state,cosmetics:cosmetics,reducedMotion:petReduced.state == .on || state=="unknown" || (hosted && (!hostedVisible || companionContext.isHidden)))
        if hosted{
            desktopPetStatus.stringValue=petStatus.stringValue
            _=desktopPetView.setState(state,cosmetics:cosmetics,reducedMotion:petReduced.state == .on || state=="unknown")
        }
    }
    @discardableResult private func acceptAppearance(_ recipe:[String:Any]?)->Bool{
        // Same data-only validation used by the standalone supervised pipe.
        // Invalid, closed or revoked appearance is cleared, never authority.
        let valid = !closed && (recipe.map{CompanionPetView.validSharedAppearance($0)} ?? true)
        if valid{sharedAppearance=recipe}else{sharedAppearance=nil}
        appearanceLabel.stringValue=sharedAppearance == nil ? "Free appearance · Customize earned looks in Community":"Community appearance · Selected in your unlocked profile"
        refreshHeartbeatAppearance()
        return valid
    }
    @discardableResult func applyHostedAppearance(_ cosmetics:[String:Any]?)->Bool{
        guard hosted else{return false};return acceptAppearance(cosmetics)
    }
    func startAppearancePipe(){
        guard !hosted,appearanceReader==nil else{return}
        let reader=AppearancePipeReader();appearanceReader=reader
        reader.start{[weak self] recipe in _=self?.acceptAppearance(recipe)}
    }
    @objc private func openPrivateRecall(){guard hosted,hostedVisible,!busy,!resourcesClosed else{return};onOpenRecall?()}
    func revealHostedCompanion(){
        guard hosted,hostedVisible,!resourcesClosed else{return}
        companionDisclosure.state = .on;toggleCompanionContext()
        contentSurface.layoutSubtreeIfNeeded()
        companionDisclosure.scrollToVisible(companionDisclosure.bounds);window.makeFirstResponder(companionDisclosure)
    }
    @objc private func toggleCompanionContext(){
        guard hosted,hostedVisible,!resourcesClosed else{return}
        companionContext.isHidden=companionDisclosure.state != .on
        refreshHeartbeatAppearance();window.recalculateKeyViewLoop()
    }
    @objc func updatePetAppearance(){refreshHeartbeatAppearance()}
    @objc func hidePet(){
        pet.orderOut(nil)
        if hosted,hostedVisible,!resourcesClosed{
            window.makeKeyAndOrderFront(nil)
            let target=companionContext.isHidden ? companionDisclosure:showPet
            target.scrollToVisible(target.bounds);window.makeFirstResponder(target)
        }
    }
    private func stopHeartbeatTimer(){heartbeatTimer?.invalidate();heartbeatTimer=nil}
    private func renderDisplayTranscript(){
        invalidateConversationSearch()
        conversation.stringValue=displayTranscript.text
        let empty=conversation.stringValue.isEmpty
        conversationTitle.isHidden=empty;conversation.isHidden=empty
    }
    private func clearDisplayTranscript(){
        displayTranscript.clear();renderDisplayTranscript()
        responseConnectionMode=nil;response.stringValue="";response.isHidden=false;last=nil
    }
    private func agentTransportLost(){
        guard !closed else{return}
#if PARADISE_AGENT_STREAM_FIXTURE
        cancelStreamFixture(clear:true)
#endif
        discardDraftPreparation();routeHeartbeat.latency.cancel();routeHeartbeat.acceptedSendLatency.cancel()
        clearDisplayTranscript()
        stopHeartbeatTimer();transportLost=true;closed=true;connected=false;busy=false
        heartbeatTransient=nil;heartbeatState="disconnected";lastHeartbeat=nil;planMode=false
        planPoll?.invalidate();planPoll=nil;mcpConnected=false;downloadActive=false;cloudKey.stringValue=""
        response.stringValue="Local agent connection lost. Reopen AI chat to reconnect."
        grant.state = .off;acceptAppearance(nil);bridge.close()
        refresh()
    }
    private func observeHeartbeat(_ beat:AgentHeartbeat?,kind:String){
        let states:Set<String>=["disconnected","idle","done","failed","waiting-approval","working"]
        let activities:Set<String>=["none","connect","prompt","tool-review","tool-call","disconnect"]
        let relevant:Set<String>=["select","compatible","acp","cloud","plan-model-select","plan-select","plan-signout","prompt","mcp-connect","mcp-list","mcp-prepare","mcp-call","mcp-close","mcp-cancel-review"]
        guard let beat=beat,beat.sequence>=0,states.contains(beat.state),activities.contains(beat.activity) else{
            if relevant.contains(kind){heartbeatState="unknown"};return
        }
        if let last=lastHeartbeat{
            if beat.sequence<last.sequence || (beat.sequence==last.sequence && beat != last){
                if relevant.contains(kind){heartbeatState="unknown"};return
            }
        }
        lastHeartbeat=beat;heartbeatState=beat.state
        if beat.state=="idle" && !beat.connected{heartbeatState="unknown"}
    }
    // Request ownership is intrinsic to the setup section, rather than the
    // segment that happens to be selected when an existing plan timer fires.
    private static func setupConnectionMode(_ kind:String,selected:Int)->Int?{
        switch kind{
        case "hardware","list","model-review","model-pull-start","model-pull-status","model-pull-cancel":return 0
        case "plan-status","plan-models":return 1
        case "provider-options":return 2
        case "provider-agent-options":return selected // shared advanced section
        default:return nil
        }
    }
    private func presentResponse(_ text:String,setupMode:Int?){
        guard setupMode==nil || setupMode==connectionMode.selectedSegment else{return}
        responseConnectionMode=setupMode;response.stringValue=text
    }
    func request(_ m:[String:Any],done:@escaping(DemoReply)->Void){
        guard !busy && !closed else{return}
#if PARADISE_AGENT_STREAM_FIXTURE
        guard fixtureConfig==nil else{return}
#endif
        discardDraftPreparation()
        invalidateConversationSearch()
        let kind=m["kind"] as? String ?? ""
        let setupMode=Self.setupConnectionMode(kind,selected:connectionMode.selectedSegment)
        let dispatched=(kind=="prompt" || kind=="mcp-call") && m["approved"] as? Bool==true
        if dispatched && kind=="prompt"{routeHeartbeat.acceptedSendLatency.begin()}
        if ["select","compatible","acp","cloud","plan-start","plan-select","plan-model-select","plan-signout","disconnect"].contains(kind){
            clearDisplayTranscript()
        }
        // Do not copy grants, credentials, tools, reviews or provider details.
        // Only approved prompt text can enter the temporary display; the host
        // still receives the original request, untouched.
        let displayTurn=kind=="prompt" && dispatched && displayTranscript.begin(m["text"] as? String ?? "")
        if displayTurn{renderDisplayTranscript()}
        response.isHidden=displayTurn
        busy=true;last=nil;stopHeartbeatTimer()
        if dispatched{
            heartbeatTransient="working"
            // One-shot stale status only. No request polling or invented progress.
            heartbeatTimer=Timer.scheduledTimer(withTimeInterval:30,repeats:false){[weak self] _ in
                guard let self=self,self.busy,!self.closed,self.heartbeatTransient=="working" else{return}
                self.heartbeatTransient="unknown";self.refreshHeartbeatAppearance()
            }
        }
        refresh()
        bridge.call(m){[weak self] r in
            guard let self=self else{return}
            self.stopHeartbeatTimer();self.busy=false
            if !self.closed {
                self.heartbeatTransient=nil
                guard let r=r else{self.agentTransportLost();return}
                self.last=r
                self.presentResponse(r.text,setupMode:setupMode)
                if displayTurn{
                    let displayed=self.displayTranscript.finish(r.text,ok:r.ok)
                    self.renderDisplayTranscript();self.response.isHidden=displayed
                }
                self.observeHeartbeat(r.heartbeat,kind:kind)
                done(r)
            }
            self.refresh();self.prepareDraft()
            if self.connected && !self.closed && ["select","compatible","acp","cloud","plan-model-select"].contains(kind){
                if self.hosted && !self.planWaiting && !self.downloadActive{
                    self.connectionDisclosure.state = .off;self.toggleConnectionDetails()
                }
                // An asynchronous completion may arrive while another pillar is
                // visible. Keep its state, never steal the shell's focus.
                if !self.hosted || self.hostedVisible{
                    self.contentSurface.layoutSubtreeIfNeeded()
                    let nextField: NSView = self.cloudMode ? self.cloudKey : self.prompt
                    nextField.scrollToVisible(nextField.bounds)
                    self.window.makeFirstResponder(nextField)
                }
            }
        }
    }
    @objc func list(){
        request(["kind":"list","approved":true]){r in
            self.models.removeAllItems()
            if r.ok && r.count>0 {self.models.addItems(withTitles:r.text.components(separatedBy:"\n"))}
        }
    }
    @objc func select(){
        guard let model=models.titleOfSelectedItem else{return}
        connected=false;planMode=false;cloudMode=false;acpMode=false;cloudKey.stringValue=""
        request(["kind":"select","name":model,"approved":true]){r in self.connected=r.ok}
    }
    func confirm(_ message:String,_ detail:String,heartbeatApproval:Bool=false)->Bool{
        // A prepared tool/download review may return after navigating away.
        // Fail closed instead of presenting an unrelated approval or authorizing it.
        guard !closed, !hosted || hostedVisible else{return false}
        let before=heartbeatTransient
        if heartbeatApproval{heartbeatTransient="waiting-approval";refreshHeartbeatAppearance()}
        let a=NSAlert();a.messageText=message;a.informativeText=detail;a.addButton(withTitle:"Continue");a.addButton(withTitle:"Cancel")
        let accepted=a.runModal() == .alertFirstButtonReturn
        if heartbeatApproval{heartbeatTransient=before;refreshHeartbeatAppearance()}
        return accepted && !closed && (!hosted || hostedVisible)
    }
    @objc func selectCompatible(){
        guard let port=Int(compatiblePort.stringValue),(1024...65535).contains(port),!compatibleModel.stringValue.isEmpty,
              confirm("Connect your existing local API?","The service is controlled by you and may forward prompts. Paradise does not promise it is offline.") else{return}
        connected=false;planMode=false;cloudMode=false;acpMode=false;cloudKey.stringValue="";grant.state = .off
        request(["kind":"compatible","port":port,"model":compatibleModel.stringValue,"serviceControlled":true,"approved":true]){r in self.connected=r.ok}
    }
    @objc func selectACP(){
        guard !acpSocket.stringValue.isEmpty,!acpDirectory.stringValue.isEmpty,
              confirm("Connect your existing ACP service?","Only connect a private agent socket and session directory you control. The service may forward prompts; Paradise grants no filesystem, terminal or tool permissions.") else{return}
        connected=false;planMode=false;cloudMode=false;acpMode=true;cloudKey.stringValue="";grant.state = .off
        request(["kind":"acp","socketPath":acpSocket.stringValue,"cwd":acpDirectory.stringValue,"serviceControlled":true,"approved":true]){r in self.connected=r.ok}
    }
    func details(_ reply:DemoReply)->[String:Any]?{guard let text=reply.details,let data=text.data(using:.utf8) else{return nil};return (try? JSONSerialization.jsonObject(with:data)) as? [String:Any]}
    @objc func scanHardware(){request(["kind":"hardware","approved":true]){r in self.recommendations.removeAllItems();guard r.ok,let cards=self.details(r)?["cards"] as? [[String:Any]] else{return};for c in cards where c["recommended"] as? Bool == true{if let id=c["id"] as? String{self.recommendations.addItem(withTitle:id)}}}}
    @objc func reviewModelDownload(){guard let model=recommendations.titleOfSelectedItem else{return};request(["kind":"model-review","modelId":model,"approved":true]){r in guard r.ok,let d=self.details(r),let ticket=d["ticket"] as? String,let digest=d["digest"] as? String,self.confirm("Download this optional local model?",r.text+"\n\nYour local Ollama downloads the model. This does not connect it automatically. Canceling may leave partial files.") else{return};self.request(["kind":"model-pull-start","ticket":ticket,"digest":digest,"approved":true]){x in self.downloadActive=x.ok}}}
    @objc func checkDownload(){request(["kind":"model-pull-status","approved":true]){r in if let state=self.details(r)?["state"] as? String{self.downloadActive=state=="running"}}}
    @objc func cancelModelDownload(){guard confirm("Cancel local model download request?","Your local daemon may retain partial files. No files are deleted by Paradise.") else{return};request(["kind":"model-pull-cancel","approved":true]){_ in self.downloadActive=true}}
    @objc func showExternalSetup(){guard let executable=bridge.child.executableURL?.path,let script=bridge.child.arguments?.first else{return};let entry=URL(fileURLWithPath:script).deletingLastPathComponent().appendingPathComponent("draft-mcp.mjs").path
        let configuration=["mcpServers":["paradise":["command":executable,"args":[entry]]]] as [String:Any]
        guard let data=try? JSONSerialization.data(withJSONObject:configuration,options:[.prettyPrinted,.sortedKeys]),let json=String(data:data,encoding:.utf8) else{return}
        let alert=NSAlert();alert.messageText="Optional external agent connection";alert.informativeText="Paste this configuration into a compatible existing MCP client you control. It only allows private template drafts and bounded board proposals based on a snapshot you choose to share. It does not grant access to your workspace, account, keys, execution or publishing.\n\n"+json;alert.addButton(withTitle:"Copy setup");alert.addButton(withTitle:"Close");if alert.runModal() == .alertFirstButtonReturn{NSPasteboard.general.clearContents();NSPasteboard.general.setString(json,forType:.string)}
    }
    func selectedPlanAccount()->String?{planAccounts.selectedItem?.representedObject as? String}
    func applyPlanStatus(_ r:DemoReply){guard r.ok,let d=details(r) else{planReady=false;planWaiting=false;planPoll?.invalidate();planPoll=nil;return};planReady=true;let previous=selectedPlanAccount();planAccounts.removeAllItems();planAccounts.addItem(withTitle:"Add another ChatGPT account");for x in d["accounts"] as? [[String:Any]] ?? []{guard let id=x["id"] as? String,let label=x["label"] as? String else{continue};planAccounts.addItem(withTitle:label+((x["connected"] as? Bool == true) ? " · signed in":" · signed out"));planAccounts.itemArray.last?.representedObject=id};let active=(d["selected"] as? String) ?? previous;if let active=active,let idx=planAccounts.itemArray.firstIndex(where:{$0.representedObject as? String == active}){planAccounts.selectItem(at:idx)};let state=d["state"] as? String ?? "";planWaiting=state=="authorizing" || state=="exchanging";if !planWaiting{planPoll?.invalidate();planPoll=nil}}
    @objc func readPlanStatus(){request(["kind":"plan-status","approved":true]){r in self.applyPlanStatus(r)}}
    @objc func beginPlan(){guard confirm("Continue with ChatGPT?","Only for eligible local/open-source use of your own plan. OpenAI handles authentication and consent in your system browser. No API key, no copied session, no automatic inference or paid fallback.") else{return};var m:[String:Any]=["kind":"plan-start","approved":true,"eligibleLocal":true];if let id=selectedPlanAccount(){m["accountId"]=id};request(m){r in guard r.ok,let text=self.details(r)?["authorizationUrl"] as? String,let url=URL(string:text),url.scheme=="https",url.host=="auth.openai.com",url.path=="/api/accounts/authorize" else{return};self.planWaiting=true;NSWorkspace.shared.open(url);self.planPoll?.invalidate();self.planPoll=Timer.scheduledTimer(withTimeInterval:2,repeats:true){[weak self] _ in guard let self=self,!self.busy,self.planWaiting else{return};self.readPlanStatus()}}}
    @objc func cancelPlan(){request(["kind":"plan-cancel","approved":true]){_ in self.planWaiting=false;self.planPoll?.invalidate();self.planPoll=nil}}
    @objc func loadPlanModels(){guard let id=selectedPlanAccount() else{return};request(["kind":"plan-select","accountId":id,"approved":true]){r in guard r.ok else{return};self.planMode=false;self.connected=false;self.planModels.removeAllItems();self.request(["kind":"plan-models","approved":true]){v in guard v.ok,let raw=v.details,let bytes=raw.data(using:.utf8),let rows=(try? JSONSerialization.jsonObject(with:bytes)) as? [[String:Any]] else{return};for x in rows{guard let slug=x["slug"] as? String,let label=x["label"] as? String else{continue};self.planModels.addItem(withTitle:label);self.planModels.itemArray.last?.representedObject=slug}}}}
    @objc func usePlanModel(){guard let model=planModels.selectedItem?.representedObject as? String else{return};connected=false;planMode=false;cloudMode=false;acpMode=false;cloudKey.stringValue="";grant.state = .off;request(["kind":"plan-model-select","model":model,"approved":true]){r in self.planMode=r.ok;self.connected=r.ok}}
    @objc func signOutPlan(){guard let id=selectedPlanAccount(),confirm("Sign out of this ChatGPT plan account?","Paradise will attempt official remote revocation and clear local credentials. The registration remains available for later sign-in.") else{return};request(["kind":"plan-signout","accountId":id,"approved":true]){r in if r.ok{self.planMode=false;self.connected=false;self.planModels.removeAllItems();self.applyPlanStatus(r)}}}
    @objc func openPlanUsage(){if let u=URL(string:"https://chatgpt.com/settings/usage"){NSWorkspace.shared.open(u)}}
    @objc func showProviderAgents(){request(["kind":"provider-agent-options","approved":true]){_ in}}
    @objc func showProviderOptions(){request(["kind":"provider-options","approved":true]){_ in}}
    @objc func connectMCP(){guard let port=Int(mcpPort.stringValue),(1024...65535).contains(port),let version=mcpProtocol.titleOfSelectedItem,confirm("Connect your local MCP service?","Only 127.0.0.1 /mcp. You control this service; it might have external side effects. Each call needs exact review; nothing sends its results to an AI automatically.") else{return};mcpConnected=false;request(["kind":"mcp-connect","port":port,"protocol":version,"serviceControlled":true,"approved":true]){r in self.mcpConnected=r.ok}}
    @objc func listMCP(){request(["kind":"mcp-list","approved":true]){_ in}}
    @objc func reviewMCP(){
        guard let bytes=mcpArgs.stringValue.data(using:.utf8),bytes.count<=8192,
              let args=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any],
              !mcpName.stringValue.isEmpty else{return}
        request(["kind":"mcp-prepare","name":mcpName.stringValue,"args":args,"approved":true]){r in
            guard r.ok else{return}
            guard let d=self.details(r),let ticket=d["ticket"] as? String,let digest=d["digest"] as? String,
                  let exact=r.details,exact.utf8.count<=12000,
                  self.confirm("Approve this exact MCP tool call?",exact+"\n\nThis may have side effects in the service you control. Result is untrusted and will not be sent to AI.",heartbeatApproval:true) else{
                self.request(["kind":"mcp-cancel-review","approved":true]){_ in};return
            }
            self.request(["kind":"mcp-call","ticket":ticket,"digest":digest,"approved":true]){_ in}
        }
    }
    @objc func disconnectMCP(){request(["kind":"mcp-close","approved":true]){r in if r.ok{self.mcpConnected=false}}}
    @objc func selectCloud(){
        let ids=["openai","anthropic","gemini","openrouter"];let index=provider.indexOfSelectedItem
        guard ids.indices.contains(index),!cloudModel.stringValue.isEmpty,confirm("Choose this API-key provider?",(provider.titleOfSelectedItem ?? "")+"\nOptional provider, no key is saved. Each request requires separate paid-use approval; no automatic fallback.") else{return}
        connected=false;planMode=false;cloudMode=true;acpMode=false;cloudKey.stringValue="";grant.state = .off
        request(["kind":"cloud","provider":ids[index],"model":cloudModel.stringValue,"approved":true]){r in self.connected=r.ok}
    }
    @objc func turn(){
#if PARADISE_AGENT_STREAM_FIXTURE
        if fixtureConfig != nil{turnStreamFixture();return}
#endif
        guard connected,!busy,!closed,(!hosted || hostedVisible) else{return}
        guard !((prompt.currentEditor() as? NSTextView)?.hasMarkedText() ?? false) else{return}
        guard !prompt.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{response.stringValue="Write a message first.";return}
        guard prompt.stringValue.utf8.count<=8192 else{response.stringValue="That message is too long. Shorten it and try again.";return}
        if planMode {guard confirm("Use your ChatGPT plan for this message?","The selected ChatGPT account allowance is shared with your existing usage. Only this typed prompt is sent. No API-key fallback or tool permissions.",heartbeatApproval:true) else{return};request(["kind":"prompt","text":prompt.stringValue,"grants":[],"planApproved":true,"approved":true]){_ in};return}
        if cloudMode {
            guard !cloudKey.stringValue.isEmpty,confirm("Send this metered request?","Only this typed prompt and API key are sent to the selected provider. No workspace, recall, tools or previous history. Provider charges may apply.",heartbeatApproval:true) else{return}
            let key=cloudKey.stringValue;cloudKey.stringValue=""
            request(["kind":"prompt","text":prompt.stringValue,"grants":[],"key":key,"meteredApproved":true,"approved":true]){_ in}
        }else{
            let grants = !acpMode && grant.state == .on ? ["workspace.summary"] : []
            grant.state = .off
            request(["kind":"prompt","text":prompt.stringValue,"grants":grants,"approved":true]){_ in}
        }
    }
    @objc func showCompanion(){guard !resourcesClosed else{return};refreshHeartbeatAppearance();pet.makeKeyAndOrderFront(nil)}
    @objc func showChat(){
        if hosted{onShowChat?()}else{window.makeKeyAndOrderFront(nil)}
    }
    @objc func pinCompanion(){let pinned=petPin.state == .on;pet.isFloatingPanel=pinned;pet.level=pinned ? .floating : .normal}
    func windowWillClose(_ notification:Notification){if !hosted{closeResources()}}
    @objc func quitAgent(){closeResources();if !hosted{NSApp.terminate(nil)}}
    @objc func disconnect(){
        guard !closed else{return}
#if PARADISE_AGENT_STREAM_FIXTURE
        if fixtureConfig != nil && !resourcesClosed{cancelStreamFixture();return}
#endif
        discardDraftPreparation();routeHeartbeat.latency.cancel();routeHeartbeat.acceptedSendLatency.cancel()
        closed=true;connected=false;planMode=false;planWaiting=false;planPoll?.invalidate();planPoll=nil;mcpConnected=false;downloadActive=false;cloudKey.stringValue=""
        clearDisplayTranscript()
        grant.state = .off;stopHeartbeatTimer();heartbeatTransient=nil;heartbeatState="disconnected";lastHeartbeat=nil
        acceptAppearance(nil);bridge.close()
        response.stringValue="Disconnected. Your existing service was not modified."
        refresh()
    }
#if PARADISE_HOSTED_AGENT
    // Exercise a real mounted AppKit surface during packaged native smoke.
    // No provider calls, model downloads or external service access.
    func hostedPresentationSelfTest()->Bool{
        guard hosted,contentSurface.window === window,window.contentView !== contentSurface,
              !busy,!connected,!closed,last==nil,!pet.isVisible,displayTranscript.text.isEmpty,
              LocalAgentDisplayTranscript.selfTest(),ParadiseDraftReadiness.selfTest(),ParadiseLatencyProbe.selfTest() else{return false}
        let shell=window.contentView
        // Test the real presenter with synthetic text, never a plan login,
        // poll request, keychain lookup or external/provider call.
        let neutral=response.stringValue
        guard companionContext.isHidden,recallShortcut.isEnabled,!pet.isVisible else{return false}
        companionDisclosure.state = .on;toggleCompanionContext()
        guard !companionContext.isHidden,petView.window===window,!pet.isVisible else{return false}
        petColor.selectItem(at:1);updatePetAppearance()
        companionDisclosure.state = .off;toggleCompanionContext()
        guard companionContext.isHidden,!pet.isVisible,last==nil,!connected else{return false}
        guard chatWorkspace.isHidden,stop.isHidden,reopenConnection.isHidden,!connectionDetails.isHidden,localDownloadDetails.isHidden else{return false}
        localDownloadDisclosure.state = .on;toggleLocalDownloadDetails()
        guard !localDownloadDetails.isHidden else{return false}
        localDownloadDisclosure.state = .off;toggleLocalDownloadDetails()
        guard localDownloadDetails.isHidden else{return false}
        guard Self.setupConnectionMode("plan-status",selected:0)==1,
              Self.setupConnectionMode("hardware",selected:1)==0,
              Self.setupConnectionMode("provider-options",selected:0)==2 else{return false}
        presentResponse("Synthetic local diagnostics",setupMode:0)
        presentResponse("Synthetic background plan status",setupMode:Self.setupConnectionMode("plan-status",selected:0))
        guard response.stringValue=="Synthetic local diagnostics" else{return false}
        connectionMode.selectedSegment=1;selectConnectionMode()
        guard response.stringValue==neutral else{return false}
        presentResponse("Synthetic plan diagnostics",setupMode:1)
        guard response.stringValue=="Synthetic plan diagnostics" else{return false}
        connectionMode.selectedSegment=0;selectConnectionMode()
        guard response.stringValue==neutral,last==nil,!connected else{return false}
        setHostedVisible(true)
        cloudKey.stringValue="synthetic-unsent";grant.state = .on
        setHostedVisible(false)
        guard cloudKey.stringValue.isEmpty,grant.state == .off,
              !confirm("Hidden approval must not open","Synthetic fixture") else{return false}
        let recipe=CompanionPetView.freeRecipe(color:1,accessory:1,animation:0)
        guard applyHostedAppearance(recipe),hasHostedAppearance,
              !applyHostedAppearance(["status":"working"]),!hasHostedAppearance,
              applyHostedAppearance(recipe),applyHostedAppearance(nil) else{return false}
        setHostedVisible(true)
        return !hasHostedAppearance && window.contentView === shell && !busy && !connected && last==nil && petLifecycleState=="disconnected"
    }
#endif
    func closeResources(){
        guard !resourcesClosed else{return};resourcesClosed=true;hostedVisible=false
#if PARADISE_AGENT_STREAM_FIXTURE
        cancelStreamFixture(clear:true)
#endif
        draftStatus.latency.report("draft-status-draw");routeHeartbeat.latency.report("agent-status-draw");routeHeartbeat.acceptedSendLatency.report("accepted-send-status-draw")
        // No shell window or delegate ownership. End only the agent's own child,
        // optional pet and scoped presentation state; repeated shutdown is safe.
        pet.orderOut(nil);disconnect();bridge.close()
        cloudKey.stringValue="";grant.state = .off;stopHeartbeatTimer();planPoll?.invalidate();planPoll=nil
        clearDisplayTranscript();acceptAppearance(nil);petView.clear();desktopPetView.clear()
    }
}

final class Companion: NSObject {
    let window: NSPanel
    let open = NSButton(title: "Talk to your agent", target: nil, action: nil)
    let pin = NSButton(checkboxWithTitle: "Keep on top", target: nil, action: nil)
    let hide = NSButton(title: "Hide", target: nil, action: nil)
    let chat: NSPanel
    let status = NSTextField(labelWithString: "No agent connected")
    let composer = NSTextField()
    let send = NSButton(title: "Send", target: nil, action: nil)
    let connect = NSButton(title: "Connect selected local demo", target: nil, action: nil)
    let providers = NSPopUpButton()
    let grant = NSButton(checkboxWithTitle:"Allow synthetic workspace summary", target:nil, action:nil)
    let response = NSTextView()
    let petPreview=CompanionPetView(frame:.zero)
    var lastReply: DemoReply?
    var busy = false
    var connected = false
    let bridge: DemoBridge?

    init(bridge: DemoBridge? = nil) {
        self.bridge = bridge
        window = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 260,height: 260),
                         styleMask: [.titled,.closable,.utilityWindow], backing: .buffered,defer: false)
        chat = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 560,height: 570),
                       styleMask: [.titled,.closable,.resizable], backing: .buffered,defer: false)
        super.init()
        window.title = "Paradise companion"
        window.isReleasedWhenClosed = false
        window.isMovableByWindowBackground = true
        window.isFloatingPanel = false
        window.level = .normal
        window.hidesOnDeactivate = false
        petPreview.widthAnchor.constraint(equalToConstant:148).isActive=true;petPreview.heightAnchor.constraint(equalToConstant:102).isActive=true
        _=petPreview.setDecorativeAppearance(cosmetics:CompanionPetView.freeRecipe(color:0,accessory:0,animation:0))
        open.bezelStyle = .rounded
        open.target = self;open.action = #selector(showChat)
        open.setAccessibilityLabel("Talk to your agent")
        pin.target = self;pin.action = #selector(togglePin);pin.setAccessibilityLabel("Keep companion on top")
        hide.target = self;hide.action = #selector(hideCompanion);hide.setAccessibilityLabel("Hide companion")
        AdvancedPanelUI.controls([open,hide])
        let stack=NSStackView(views:[petPreview,open,AdvancedPanelUI.row([pin,hide])]);stack.orientation = .vertical;stack.alignment = .centerX;stack.spacing=ParadiseTheme.spaceSM
        let inset=ParadiseTheme.spaceLG;stack.edgeInsets=NSEdgeInsets(top:inset,left:inset,bottom:inset,right:inset)
        window.backgroundColor=ParadiseTheme.background;window.contentView=stack

        chat.title = "Paradise · Companion demo";chat.isReleasedWhenClosed=false;chat.hidesOnDeactivate=false;chat.contentMinSize=NSSize(width:500,height:540)
        status.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);status.textColor=ParadiseTheme.text;status.setAccessibilityLabel("Demo connection status")
        let explanation=AdvancedPanelUI.label(bridge==nil ? "No local demo bridge is available. No AI or network is connected.":"A deterministic local fixture. No model or network is used.",secondary:true)
        composer.placeholderString="Connect a local demo first";composer.isEnabled=false;composer.setAccessibilityLabel("Local demo prompt")
        send.isEnabled=false;send.setAccessibilityLabel("Send local demo prompt")
        providers.addItems(withTitles:["Demo 1 (fixture)","Demo 2 (fixture)"]);providers.setAccessibilityLabel("Local demo fixture")
        providers.target=self;providers.action=#selector(demoSelectionChanged);providers.isEnabled=bridge != nil
        connect.isEnabled=bridge != nil;connect.target=self;connect.action=#selector(connectDemo)
        send.target=self;send.action=#selector(sendPrompt)
        grant.isEnabled=false;grant.setAccessibilityLabel("Allow synthetic workspace summary for this prompt only")
        AdvancedPanelUI.controls([connect,send])
        let promptRow=AdvancedPanelUI.row([composer,send]);composer.widthAnchor.constraint(greaterThanOrEqualToConstant:240).isActive=true;promptRow.setContentHuggingPriority(.defaultLow,for:.horizontal)
        response.string="No demo response yet."
        let pane=AdvancedPanelUI.pane("Last local demo response",response)
        let chatStack=AdvancedPanelUI.install(chat,[AdvancedPanelUI.heading("Companion demo"),explanation,status,AdvancedPanelUI.row([providers,connect]),grant,promptRow,pane],flexible:pane)
        promptRow.widthAnchor.constraint(equalTo:chatStack.widthAnchor,constant:-2*ParadiseTheme.spaceXL).isActive=true
        if bridge==nil{providers.isHidden=true;connect.isHidden=true}
        window.center()
        chat.center()
    }
    private func setBusy(_ value: Bool) {
        busy=value; connect.isEnabled = !value && bridge != nil; providers.isEnabled = !value && bridge != nil
        send.isEnabled = !value && connected; composer.isEnabled = !value && connected; grant.isEnabled = !value && connected
        composer.placeholderString=connected ? "Type a local demo prompt":"Connect a local demo first"
    }
    @objc fileprivate func demoSelectionChanged(){
        guard !busy else{return}
        connected=false;grant.state = .off;status.stringValue="Connect the selected local demo.";setBusy(false);if chat.isVisible{_=chat.makeFirstResponder(connect)}
    }
    @objc func connectDemo() {
        guard let bridge=bridge, !busy,connect.isEnabled else { return }
        connected=false;grant.state = .off;lastReply=nil;setBusy(true)
        let id = providers.indexOfSelectedItem == 0 ? "demo-one" : "demo-two"
        bridge.call(["kind":"select","id":id,"approved":true]) { reply in
            self.lastReply=reply; self.connected=reply?.ok == true
            self.status.stringValue=self.connected ? "Connected: deterministic local demo" : "Demo unavailable"
            self.setBusy(false);if self.chat.isVisible{_=self.chat.makeFirstResponder(self.connected ? self.composer:self.connect)}
        }
    }
    @objc func sendPrompt() {
        guard let bridge=bridge, !busy, connected,send.isEnabled,!composer.stringValue.isEmpty,
              composer.stringValue.utf8.count <= 8192 else { return }
        lastReply=nil; setBusy(true)
        let grants = grant.state == .on ? ["workspace.summary"] : []
        grant.state = .off
        bridge.call(["kind":"prompt","text":composer.stringValue,"approved":true,"grants":grants]) { reply in
            self.lastReply=reply; self.response.string=reply?.text ?? "Demo unavailable"
            self.setBusy(false)
        }
    }
    @objc func showCompanion() { window.makeKeyAndOrderFront(nil) }
    @objc func showChat() { chat.makeKeyAndOrderFront(nil);if connected{_=chat.makeFirstResponder(composer)}else if connect.isEnabled{_=chat.makeFirstResponder(connect)} }
    @objc func hideCompanion() { chat.orderOut(nil); window.orderOut(nil) }
    @objc func togglePin() {
        let enabled = pin.state == .on
        window.isFloatingPanel = enabled
        window.level = enabled ? .floating : .normal
    }
    @objc func quit() { NSApp.terminate(nil) }
}

final class PanelApplicationDelegate:NSObject,NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool { true }
}
#if !PARADISE_HOSTED_AGENT
@main struct CompanionEntry {
static func main(){
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let rawArgs=Array(CommandLine.arguments.dropFirst())
let appearancePipe=rawArgs.first=="--local-agent" && rawArgs.last=="--appearance-pipe"
let args=appearancePipe ? Array(rawArgs.dropLast()):rawArgs
#if PARADISE_BRIDGE_TRANSPORT_FIXTURE
if args.count==3 && args[0]=="--bridge-transport-fixture"{
    func wait(_ check:()->Bool)->Bool{
        let end=DispatchTime.now().uptimeNanoseconds+3_000_000_000
        while DispatchTime.now().uptimeNanoseconds<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.01))};return false
    }
    func run(_ kind:String,_ bridge:DemoBridge,_ expected:String?)->Bool{
        var finished=false;var result:DemoReply?=nil
        bridge.call(["kind":kind]){result=$0;finished=true}
        return wait({finished}) && (expected==nil ? result==nil : result?.text==expected)
    }
    do{
        let live=try DemoBridge(executable:args[1],script:args[2]);defer{live.close();live.child.waitUntilExit()}
        guard run("short",live,"short reply"),run("split",live,"split 🌊"),run("short",live,"short reply") else{exit(91)}
        for kind in ["duplicate","oversized","malformed"]{
            let b=try DemoBridge(executable:args[1],script:args[2]);defer{b.close();b.child.waitUntilExit()}
            guard run(kind,b,nil),run("short",b,nil) else{exit(92)}
        }
        let held=try DemoBridge(executable:args[1],script:args[2]);defer{held.close();held.child.waitUntilExit()}
        var finished=false;var result:DemoReply?=nil
        held.call(["kind":"stall"]){result=$0;finished=true}
        RunLoop.current.run(until:Date(timeIntervalSinceNow:0.1));held.close()
        guard wait({finished}),result==nil else{exit(93)}
        live.close();live.child.waitUntilExit();held.child.waitUntilExit()
        print("PASS: native persistent one-response pipe, short and split UTF-8 frames, surplus/oversized/malformed rejection, cancellation and closed generation.");exit(0)
    }catch{exit(94)}
}
#endif
#if PARADISE_AGENT_STREAM_FIXTURE
if args.count==3 && args[0]=="--agent-stream-fixture-smoke"{
    guard AgentStreamNativeReceiver.selfTest() else{exit(80)}
    let b:DemoBridge
    do{b=try DemoBridge(executable:args[1],script:args[2],extra:["--idle"])}catch{exit(81)}
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:620,height:540),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
    let p=LocalAgentPanel(bridge:b,hostedIn:window)
    let container=NSView();window.contentView=container;container.addSubview(p.contentSurface)
    p.contentSurface.translatesAutoresizingMaskIntoConstraints=false
    NSLayoutConstraint.activate([p.contentSurface.leadingAnchor.constraint(equalTo:container.leadingAnchor),
      p.contentSurface.trailingAnchor.constraint(equalTo:container.trailingAnchor),p.contentSurface.topAnchor.constraint(equalTo:container.topAnchor)])
    p.setHostedVisible(true);guard p.enableStreamFixture(node:args[1],script:args[2]) else{exit(82)}
    window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
    let passed=p.streamFixtureSelfTest();p.closeResources();window.orderOut(nil);b.child.waitUntilExit()
    guard passed else{exit(83)}
    print("PASS: native hosted Agent synthetic streaming, first partial, EOF integrity, cancellation/hide and no ordinary provider/transcript.");exit(0)
}
#endif
if args==["--companion-pet-self-test"]{guard CompanionPetView.selfTest(),AppearancePipeReader.selfTest() else{exit(70)};print("PASS: native companion bounded renderer state self-test");exit(0)}
let demoMode = args.count == 3 && args[0] == "--demo-smoke"
let demoNormal = args.count == 3 && args[0] == "--local-demo"
let agentNormal = (args.count == 3 || args.count == 5) && args[0] == "--local-agent"
let agentSmoke = args.count == 4 && args[0] == "--agent-smoke"
let recallMode = args.count == 4 && args[0] == "--recall-smoke"
let recallNormal = args.count == 4 && args[0] == "--private-recall"
let codingMode = args.count == 6 && args[0] == "--coding-smoke"
let codingNormal = args.count == 6 && args[0] == "--coding-demo"
let cleanupMode = args.count == 7 && args[0] == "--cleanup-smoke"
let cleanupNormal = args.count == 7 && args[0] == "--cleanup-demo"
let bridge: DemoBridge?
if demoMode || demoNormal {
    do { bridge = try DemoBridge(executable:args[1],script:args[2]) } catch { exit(2) }
} else { bridge=nil }
let companion = Companion(bridge:bridge)
let menu = NSMenu()
let root = NSMenuItem()
let actions = NSMenu(title: "Paradise")
actions.addItem(withTitle: "Show companion", action: #selector(Companion.showCompanion), keyEquivalent: "").target = companion
actions.addItem(withTitle: "Quit", action: #selector(Companion.quit), keyEquivalent: "q").target = companion
if !demoNormal && !demoMode && !agentNormal && !agentSmoke, let item=actions.item(withTitle:"Show companion"){actions.removeItem(item)}
root.submenu = actions
menu.addItem(root)
app.mainMenu = menu
if !recallNormal && !codingNormal && !cleanupNormal && !agentNormal && !agentSmoke { companion.showCompanion() }
app.activate(ignoringOtherApps: true)
let panelDelegate=PanelApplicationDelegate()
if recallNormal || codingNormal || cleanupNormal || agentNormal { app.delegate=panelDelegate }
if agentSmoke {
    let b:DemoBridge
    guard let port=Int(args[3]),(1024...65535).contains(port) else{exit(50)}
    do{b=try DemoBridge(executable:args[1],script:args[2])}catch{exit(51)}
    let p=LocalAgentPanel(bridge:b);p.window.makeKeyAndOrderFront(nil)
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:15);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard !p.send.isEnabled,!p.cloudKey.isEnabled,!p.pet.isVisible,p.pet.level == .normal,p.provider.numberOfItems==4,!p.mcpList.isEnabled,!p.reviewDownload.isEnabled else{exit(52)}
    guard p.advancedConnections.isHidden,p.cloudKey.isHidden,!p.localConnections.isHidden,p.planConnections.isHidden,p.apiConnections.isHidden else{exit(64)}
    p.connectionMode.selectedSegment=1;p.selectConnectionMode()
    guard p.localConnections.isHidden,!p.planConnections.isHidden,p.apiConnections.isHidden,!p.busy,!p.connected,p.last==nil else{exit(71)}
    p.connectionMode.selectedSegment=0;p.selectConnectionMode()
    guard !p.localConnections.isHidden,p.planConnections.isHidden,p.apiConnections.isHidden,!p.busy,!p.connected else{exit(72)}
    p.advancedToggle.performClick(nil);guard !p.advancedConnections.isHidden else{exit(65)}
    p.advancedToggle.performClick(nil);guard p.advancedConnections.isHidden else{exit(66)}
    p.scanSpecs.performClick(nil);guard p.petLifecycleState != "working",wait({!p.busy}),p.last?.ok==true,p.last?.text.contains("RAM")==true,p.response.stringValue.contains("RAM") else{exit(62)}
    p.connectionMode.selectedSegment=2;p.selectConnectionMode()
    guard p.localConnections.isHidden,p.planConnections.isHidden,!p.apiConnections.isHidden,!p.busy,!p.connected,p.last?.text.contains("RAM")==true,
          p.response.stringValue=="Choose an AI to start chatting. You can use Paradise without one." else{exit(73)}
    p.providerInfo.performClick(nil);guard wait({!p.busy}),p.last?.text.contains("ChatGPT plan sign-in")==true else{exit(63)}
    p.showPet.performClick(nil);guard p.pet.isVisible,p.petStatus.stringValue=="No agent connected" else{exit(58)}
    p.petChat.performClick(nil);guard p.window.isVisible else{exit(59)}
    p.petPin.state = .on;p.pinCompanion();guard p.pet.level == .floating else{exit(60)}
    p.petPin.state = .off;p.pinCompanion();guard p.pet.level == .normal else{exit(61)}
    p.request(["kind":"compatible","port":port,"model":"fixture","serviceControlled":true,"approved":true]){r in p.connected=r.ok}
    guard wait({!p.busy}),p.connected,p.send.isEnabled,p.petLifecycleState=="idle",p.petStatus.stringValue=="Agent selected · idle" else{exit(53)}
    p.prompt.stringValue="synthetic native agent";p.send.performClick(nil)
    guard p.petLifecycleState=="working",wait({!p.busy}),p.last?.text=="native loopback fixture",p.petLifecycleState=="done",p.petStatus.stringValue=="Last request completed" else{exit(54)}
    p.cloudMode=true;p.connected=false
    p.request(["kind":"cloud","model":"fixture","approved":true]){r in p.connected=r.ok}
    guard wait({!p.busy}),p.connected,p.cloudKey.isEnabled,!p.cloudKey.isHidden,!p.grant.isEnabled else{exit(55)}
    p.cloudKey.stringValue="";p.send.performClick(nil);guard !p.busy else{exit(56)}
    p.disconnect();guard p.closed,!p.send.isEnabled,p.petLifecycleState=="disconnected" else{exit(57)}
    print("PASS: actual native user-owned local service, typed prompt through owned bridge, bounded heartbeat reflects dispatch/completion, optional BYOK no key/no call, stop.")
} else if agentNormal {
    let b:DemoBridge
    do{b=try DemoBridge(executable:args[1],script:args[2],extra:args.count==5 ? ["11434",args[3],args[4]]:[])}catch{exit(2)}
    let p=LocalAgentPanel(bridge:b)
    if appearancePipe{p.startAppearancePipe()}
    if let item=actions.item(withTitle:"Show companion"){item.target=p;item.action=#selector(LocalAgentPanel.showCompanion)}
    if let item=actions.item(withTitle:"Quit"){item.target=p;item.action=#selector(LocalAgentPanel.quitAgent)}
    p.window.makeKeyAndOrderFront(nil);app.run()
} else if cleanupNormal {
    let b:DemoBridge
    do{b=try DemoBridge(executable:args[1],script:args[2],extra:Array(args[3...6]))}catch{exit(2)}
    let p=CleanupPanel(bridge:b);p.window.makeKeyAndOrderFront(nil);app.run()
} else if codingNormal {
    let b:DemoBridge
    do{b=try DemoBridge(executable:args[1],script:args[2],extra:Array(args[3...5]))}catch{exit(2)}
    let p=CodingPanel(bridge:b);p.window.makeKeyAndOrderFront(nil);app.run()
} else if recallNormal {
    let b:DemoBridge
    do{b=try DemoBridge(executable:args[1],script:args[2],extra:[args[3]])}catch{exit(2)}
    let p=RecallPanel(bridge:b);p.window.makeKeyAndOrderFront(nil);app.run()
} else if cleanupMode {
    let cb:DemoBridge
    do{cb=try DemoBridge(executable:args[1],script:args[2],extra:Array(args[3...6]))}catch{exit(40)}
    let p=CleanupPanel(bridge:cb);p.window.makeKeyAndOrderFront(nil)
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:100);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard !p.apply.isEnabled,!p.undo.isEnabled,p.window.contentMinSize.width>=500,!p.report.isEditable,p.report.isSelectable else{exit(41)}
    p.audit.performClick(nil)
    guard wait({p.ready && !p.busy}),p.last?.count==2,p.report.string.contains("source bytes removed"),p.report.string.contains("no-known-safe-change"),p.status.stringValue=="Audit only · no source changes applied." else{exit(42)}
    p.apply.performClick(nil);guard wait({p.applied && !p.busy}),p.undo.isEnabled else{exit(43)}
    p.undo.performClick(nil);guard wait({!p.applied && !p.busy}),p.last?.text=="Restored exact original" else{exit(44)}
    print("PASS: actual native global Cleanup audit two scoped projects, seeded duplicate removed with verified output equality, explicit apply and exact undo.")
} else if codingMode {
    let cb:DemoBridge
    do{cb=try DemoBridge(executable:args[1],script:args[2],extra:Array(args[3...5]))}catch{exit(30)}
    let p=CodingPanel(bridge:cb);p.window.makeKeyAndOrderFront(nil)
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:80);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    guard wait({p.last?.ok == true && !p.busy}),p.window.contentMinSize.width>=720,!p.source.isEditable,!p.diff.isEditable,p.diff.isSelectable,p.status.stringValue.hasPrefix("Ready") else{exit(31)}
    let original=p.source.string
    p.bad.performClick(nil);guard wait({p.hasProposal && !p.busy}) else{exit(32)}
    p.verify.performClick(nil);guard wait({p.last?.ok == false && !p.busy}),!p.apply.isEnabled,p.source.string==original,p.diff.string.contains("Check result:"),p.status.stringValue.contains("Checks failed") else{exit(33)}
    p.cancel.performClick(nil);guard wait({!p.hasProposal && !p.busy}) else{exit(34)}
    p.propose.performClick(nil);guard wait({p.hasProposal && !p.busy}),p.diff.string.contains("+ widget") else{exit(35)}
    p.verify.performClick(nil);guard wait({p.last != nil && !p.busy}),p.passed,p.apply.isEnabled,p.source.string==original else{print("Coding verification failed: "+(p.last?.text ?? "no response"));exit(36)}
    p.apply.performClick(nil);guard wait({p.canUndo && !p.busy}),p.source.string.contains("widget([true, true, true, true])") else{exit(37)}
    p.undo.performClick(nil);guard wait({!p.canUndo && !p.busy}),p.source.string==original else{exit(38)}
    print("PASS: actual native coding workspace source/diff, isolated failing and passing Blood checks, explicit apply, exact undo.")
} else if recallMode {
    let rb:DemoBridge
    do{rb=try DemoBridge(executable:args[1],script:args[2],extra:[args[3]])}catch{exit(20)}
    let p=RecallPanel(bridge:rb);p.window.makeKeyAndOrderFront(nil)
    func wait(_ check:()->Bool)->Bool{let end=Date(timeIntervalSinceNow:10);while Date()<end{if check(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05))};return false}
    p.passphrase.stringValue="synthetic recall passphrase for CI only";p.unlock.performClick(nil)
    guard wait({p.opened && p.paused && !p.busy}),!p.add.isEnabled else{exit(21)}
    p.toggle.performClick(nil);guard wait({!p.paused && !p.busy}),p.add.isEnabled else{exit(22)}
    p.label.stringValue="Synthetic reference";p.excerpt.stringValue="selected orchid detail";p.add.performClick(nil)
    guard wait({p.last?.text=="Selected reference saved" && !p.busy}) else{exit(23)}
    p.query.stringValue="orchid";p.search.performClick(nil);guard wait({p.selected && !p.busy}),p.prepare.isEnabled else{exit(24)}
    p.prepare.performClick(nil);guard wait({p.last?.text=="Handoff preview (not sent): selected orchid detail" && !p.busy}) else{exit(25)}
    p.toggle.performClick(nil);guard wait({p.paused && !p.busy}),!p.add.isEnabled else{exit(26)}
    p.delete.performClick(nil);guard wait({p.last?.text=="Selected reference deleted" && !p.busy}) else{exit(27)}
    p.search.performClick(nil);guard wait({p.last?.text=="No matching references" && !p.busy}) else{exit(28)}
    p.closeResources();guard wait({!rb.child.isRunning}),p.last==nil,!p.opened,!p.selected,p.passphrase.stringValue.isEmpty else{exit(29)}
    let hostedBridge:DemoBridge
    do{hostedBridge=try DemoBridge(executable:args[1],script:args[2],extra:[args[3]])}catch{exit(29)}
    let shell=NSWindow(contentRect:NSRect(x:0,y:0,width:850,height:620),styleMask:[.titled,.closable],backing:.buffered,defer:false)
    let hosted=RecallPanel(bridge:hostedBridge,hostedIn:shell)
    shell.contentView=hosted.contentSurface;shell.makeKeyAndOrderFront(nil)
    guard !hosted.opened,!hosted.selected,!hosted.add.isEnabled,hosted.contentSurface.window===shell else{exit(29)}
    hosted.passphrase.stringValue="synthetic recall passphrase for CI only";hosted.unlock.performClick(nil)
    guard wait({hosted.opened && hosted.paused && !hosted.busy}) else{exit(29)}
    hosted.query.stringValue="orchid";hosted.search.performClick(nil)
    guard wait({hosted.last?.text=="No matching references" && !hosted.busy}) else{exit(29)}
    hosted.closeResources();guard wait({!hostedBridge.child.isRunning}),hosted.last==nil,!hosted.opened,!hosted.selected,hosted.query.stringValue.isEmpty else{exit(29)}
    shell.orderOut(nil)
    print("PASS: actual native secure recall unlock, opt-in selected capture, local search, unsent handoff preview, pause and delete under denied network; hosted reopen, lock, EOF and private state cleared.")
} else if args == ["--smoke"] || demoMode {
    guard companion.window.isVisible, companion.window.level == .normal,
          !companion.chat.isVisible, companion.window.isMovableByWindowBackground,
          companion.open.accessibilityLabel() == "Talk to your agent" else { exit(3) }
    let original = companion.window.frame.origin
    companion.window.setFrameOrigin(NSPoint(x:original.x+20,y:original.y+20))
    guard companion.window.frame.origin != original else { exit(4) }
    companion.open.performClick(nil)
    guard companion.chat.isVisible, companion.status.stringValue == "No agent connected",
          !companion.composer.isEnabled, !companion.send.isEnabled,!companion.response.isEditable,companion.response.isSelectable else { exit(5) }
    companion.pin.performClick(nil)
    guard companion.window.level == .floating else { exit(6) }
    companion.pin.performClick(nil)
    guard companion.window.level == .normal else { exit(7) }
    companion.hide.performClick(nil)
    guard !companion.window.isVisible, !companion.chat.isVisible else { exit(8) }
    companion.showCompanion()
    guard companion.window.isVisible, !companion.chat.isVisible else { exit(9) }
    print("PASS: actual native companion window, accessible click-to-chat, disabled unconnected agent, opt-in float, position change, hide and reopen.")
    if demoMode {
        func wait(_ p:()->Bool)->Bool {
            let end=Date(timeIntervalSinceNow:10)
            while Date()<end { if p(){return true};RunLoop.current.run(until:Date(timeIntervalSinceNow:0.05)) }
            return false
        }
        companion.open.performClick(nil)
        companion.connect.performClick(nil)
        guard wait({companion.lastReply?.ok == true && !companion.busy}),companion.send.isEnabled else {exit(10)}
        companion.composer.stringValue="Summarize workspace"
        companion.send.performClick(nil)
        guard wait({companion.lastReply?.ok == false && !companion.busy}) else {exit(11)}
        companion.grant.state = .on
        companion.send.performClick(nil)
        guard wait({companion.lastReply?.text == "Demo 1: Sample checklist: 3/4 ready" && !companion.busy}) else {exit(12)}
        companion.grant.state = .on;companion.providers.selectItem(at:1);companion.demoSelectionChanged()
        guard !companion.connected,!companion.send.isEnabled,companion.grant.state == .off else{exit(15)}
        companion.connect.performClick(nil)
        guard wait({companion.lastReply?.ok == true && companion.lastReply?.count == 1 && !companion.busy}) else {exit(13)}
        companion.composer.stringValue="hello"
        companion.send.performClick(nil)
        guard wait({companion.lastReply?.text == "Demo 2: received hello" && companion.lastReply?.count == 2 && !companion.busy}) else {exit(14)}
        print("PASS: actual companion connected two explicit demo adapters, denied ungranted read, allowed scoped synthetic read, and retained host transcript across switch.")
    }
} else { app.run() }

}
}

#endif
