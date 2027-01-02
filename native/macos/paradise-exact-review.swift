import AppKit

// Presentation-only exact text. Never transforms/truncates host review bytes.
// The document starts at its top; Return defaults to Cancel, not approval.
private final class ReviewLeadingClip:NSClipView {
    var opening=true
    override func constrainBoundsRect(_ proposedBounds:NSRect)->NSRect{
        var constrained=super.constrainBoundsRect(proposedBounds)
        if opening{constrained.origin.y=0}
        return constrained
    }
}
final class ParadiseExactReviewPane:NSScrollView {
    private let leadingClip=ReviewLeadingClip()
    private var didOpen=false
    let detail:NSTextView
    init(text:String,width:CGFloat=580,height:CGFloat=300){
        let frame=NSRect(x:0,y:0,width:width,height:height)
        detail=NSTextView(frame:frame)
        super.init(frame:frame)
        contentView=leadingClip;hasVerticalScroller=true;autohidesScrollers=false;borderType = .lineBorder
        detail.isEditable=false;detail.isSelectable=true;detail.isRichText=false
        detail.isAutomaticLinkDetectionEnabled=false
        detail.isVerticallyResizable=true;detail.isHorizontallyResizable=false
        detail.autoresizingMask=[.width];detail.textContainerInset=NSSize(width:12,height:12)
        detail.font = .monospacedSystemFont(ofSize:12,weight:.regular)
        detail.backgroundColor=ParadiseTheme.surface;detail.textColor=ParadiseTheme.text
        detail.setAccessibilityLabel("Complete exact action review")
        detail.minSize=NSSize(width:0,height:height);detail.maxSize=NSSize(width:width,height:900_000)
        detail.textContainer?.widthTracksTextView=true
        detail.textContainer?.containerSize=NSSize(width:self.contentSize.width,height:900_000)
        detail.string=text;documentView=detail
        resetToStart()
    }
    required init?(coder:NSCoder){return nil}
    override func viewDidMoveToWindow(){
        super.viewDidMoveToWindow()
        // NSAlert lays out and centers its accessory during modal activation.
        // Pin only during that initial layout, then release once. Subsequent
        // user scrolls, keyboard traversal and AX scrollbar remain native.
        guard let owner=window,!didOpen else{return}
        didOpen=true
        RunLoop.main.perform(inModes:[.modalPanel,.default]){[weak self,weak owner] in
            guard let self=self,let owner=owner,self.window===owner else{return}
            self.resetToStart();self.leadingClip.opening=false
        }
    }
    func resetToStart(){
        detail.setSelectedRange(NSRange(location:0,length:0))
        if let container=detail.textContainer{detail.layoutManager?.ensureLayout(for:container)}
        contentView.scroll(to:.zero);reflectScrolledClipView(contentView)
    }
    static func configure(_ alert:NSAlert,pane:ParadiseExactReviewPane,cancel:NSButton){
        alert.accessoryView=pane
        for button in alert.buttons{button.keyEquivalent=""}
        cancel.keyEquivalent="\r"
        alert.layout();pane.resetToStart()
        alert.window.initialFirstResponder=cancel;_=alert.window.makeFirstResponder(cancel)
    }
    // Escape and default Return must work even when AppKit focuses
    // selectable review text. Space or a click remains explicit approval.
    // Scope the local monitor to the exact active alert, never other windows.
    static func runModal(_ alert:NSAlert,cancel:NSButton)->NSApplication.ModalResponse{
        let owner=alert.window
        let monitor=NSEvent.addLocalMonitorForEvents(matching:.keyDown){event in
            guard event.window===owner,NSApp.modalWindow===owner,[53,36,76].contains(event.keyCode),
                  event.modifierFlags.intersection([.command,.control,.option,.shift]).isEmpty else{return event}
            cancel.performClick(nil);return nil
        }
        defer{if let monitor=monitor{NSEvent.removeMonitor(monitor)}}
        return alert.runModal()
    }
    static func selfTest()->Bool{
        let text=(0..<400).map{"Exact line \($0): sample"}.joined(separator:"\n")
        let pane=ParadiseExactReviewPane(text:text)
        let alert=NSAlert();alert.addButton(withTitle:"Approve exact action");let cancel=alert.addButton(withTitle:"Cancel")
        configure(alert,pane:pane,cancel:cancel)
        return pane.detail.string==text && !pane.detail.isEditable && pane.detail.isSelectable &&
            pane.detail.selectedRange()==NSRange(location:0,length:0) && pane.contentView.bounds.minY==0 &&
            alert.buttons[0].keyEquivalent.isEmpty && cancel.keyEquivalent=="\r"
    }
}


// Immutable host receipt. Carries presentation data and exact byte identity,
// never publication authority. Only the private local host may verify the file.
struct CanvasExportReceipt:Decodable,Equatable {
    let format:String,path:String,digest:String,title:String,description:String,reviewDigest:String
    let size:Int,previous:String?,sourceRevision:String?
    // Presentation-only, populated from the validated private Canvas reply.
    // Never included in the publication wire receipt.
    var parentProofPath:String?=nil
    enum CodingKeys:String,CodingKey {case format,path,digest,title,description,reviewDigest,size,previous,sourceRevision}
    private static func hex(_ value:String)->Bool{
        value.utf8.count==64 && value.utf8.allSatisfy{(48...57).contains($0)||(97...102).contains($0)}
    }
    var valid:Bool{
        guard format=="paradise.canvas-export.v1",path.hasPrefix("/"),path.utf8.count<=4096,
              Self.hex(digest),Self.hex(reviewDigest),(1...131072).contains(size),
              !title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,title.utf8.count<=128,description.utf8.count<=512,
              previous.map(Self.hex) ?? true,sourceRevision.map(Self.hex) ?? true else{return false}
        let name=URL(fileURLWithPath:path).lastPathComponent
        let family=sourceRevision==nil ? "layout":"board"
        return name.range(of:"^"+family+"-"+digest+"-[a-f0-9]{12}\\.json$",options:.regularExpression) != nil
    }
    var wire:[String:Any]{["format":format,"path":path,"digest":digest,"size":size,"title":title,"description":description,
        "previous":previous.map{$0 as Any} ?? NSNull(),"reviewDigest":reviewDigest,"sourceRevision":sourceRevision.map{$0 as Any} ?? NSNull()]}
}
