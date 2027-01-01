import AppKit
import Foundation

// The palette is presentation and dispatch only. A trusted live snapshot
// supplies visible entries; no I/O, execution, permissions or mutations
// originate here.
enum ParadiseSearchAction:String {case openRoute,openItem}

struct ParadiseSearchScope:Equatable {
    let actor:String
    let revision:String
}

struct ParadiseSearchEntry:Equatable {
    let id:String
    let kind:String
    let title:String
    let context:String
    let action:ParadiseSearchAction
    let scope:String?
    let actor:String?
    let revision:String?
    init(id:String,kind:String,title:String,context:String="",action:ParadiseSearchAction = .openRoute,
         scope:String?=nil,actor:String?=nil,revision:String?=nil) {
        self.id=id;self.kind=kind;self.title=title;self.context=context;self.action=action
        self.scope=scope;self.actor=actor;self.revision=revision
    }
    // Swift String equality is canonical-equivalence based. Selection uses
    // exact display bytes, like the portable contract, even for Unicode.
    static func ==(a:ParadiseSearchEntry,b:ParadiseSearchEntry)->Bool{
        a.id==b.id && a.kind==b.kind && a.title.utf8.elementsEqual(b.title.utf8) &&
        a.context.utf8.elementsEqual(b.context.utf8) && a.action==b.action &&
        a.scope==b.scope && a.actor==b.actor && a.revision==b.revision
    }
}

struct ParadiseSearchSnapshot {
    let entries:[ParadiseSearchEntry]
    let scopes:[String:ParadiseSearchScope]
    init(entries:[ParadiseSearchEntry],scopes:[String:ParadiseSearchScope]=[:]){
        self.entries=entries;self.scopes=scopes
    }
}

// Equivalent bounded ranking and authorization policy in
// packages/phase3-host/paradise-search.mjs. Keep this native path pure; the
// launcher supplies what it already knows, never queries a private store.
private enum ParadiseSearchRanking {
    static let candidates = 200
    static let displayed = 25
    static let query = 256
    static let title = 256
    static let context = 384
    static let opaqueLimit = 160
    static let scopes = 8
    private static let routes:Set<String>=["canvas","community","agent","tools","templates","feed","profile","repositories","rooms","connections","settings"]
    private static let scopeKinds:[String:Set<String>]=["canvas":["widget","tool"],"community":["post","creation","profile"],"agent":["conversation"]]

    private static func opaque(_ value:String)->Bool {
        guard !value.isEmpty,value.utf8.count<=opaqueLimit else{return false}
        return value.utf8.allSatisfy{b in (48...57).contains(b) || (65...90).contains(b) || (97...122).contains(b) || [45,46,58,95].contains(b)}
    }
    private static func bounded(_ value:String,limit:Int,empty:Bool=false)->Bool {
        guard value.utf8.count<=limit,empty || !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{return false}
        return !value.unicodeScalars.contains{scalar in
            switch scalar.properties.generalCategory {
            case .control,.format,.surrogate,.lineSeparator,.paragraphSeparator:return true
            default:return false
            }
        }
    }
    private static func permitted(_ entry:ParadiseSearchEntry,_ snapshot:ParadiseSearchSnapshot)->Bool{
        guard opaque(entry.id),
              bounded(entry.title,limit:title),bounded(entry.context,limit:context,empty:true) else{return false}
        // Only fixed shell navigation may be unscoped. A private row must be
        // bound to a caller-supplied actor and exact visible generation.
        if entry.scope==nil && entry.actor==nil && entry.revision==nil {
            return entry.action == .openRoute && entry.kind=="route" && routes.contains(entry.id)
        }
        guard entry.action == .openItem,!routes.contains(entry.id),
              let scope=entry.scope,let actor=entry.actor,let revision=entry.revision,
              opaque(scope),opaque(actor),opaque(revision),scopeKinds[scope]?.contains(entry.kind)==true,let current=snapshot.scopes[scope],
              current.actor==actor,current.revision==revision else{return false}
        return true
    }

    // Locale-independent ASCII fold and NFC; match the portable contract.
    private static func normalized(_ raw:String)->String{
        var out="",pendingSpace=false
        for scalar in raw.precomposedStringWithCanonicalMapping.unicodeScalars {
            if scalar.value==32{pendingSpace = !out.isEmpty;continue}
            if pendingSpace{out.append(" ");pendingSpace=false}
            if (65...90).contains(scalar.value),let lower=Unicode.Scalar(scalar.value+32){out.unicodeScalars.append(lower)}
            else{out.unicodeScalars.append(scalar)}
        }
        return out
    }
    private static func values(_ raw:String)->[UInt32]{normalized(raw).unicodeScalars.map{$0.value}}
    private static func contains(_ haystack:[UInt32],_ needle:[UInt32])->Bool{
        guard !needle.isEmpty,haystack.count>=needle.count else{return false}
        for start in 0...(haystack.count-needle.count) where haystack[start..<(start+needle.count)].elementsEqual(needle){return true}
        return false
    }
    private static func subsequence(_ needle:[UInt32],_ haystack:[UInt32])->Bool{
        guard needle.count>=2 else{return false}
        var offset=0
        for ch in haystack where ch==needle[offset]{offset+=1;if offset==needle.count{return true}}
        return false
    }

    private static func score(_ entry:ParadiseSearchEntry,_ query:[UInt32],_ title:[UInt32])->Int?{
        if query.isEmpty{return 8}
        let t=title
        if t==query{return 0}
        if values(entry.id)==query{return 1}
        if t.starts(with:query){return 2}
        if t.split(separator:32).contains(where:{$0.starts(with:query)}){return 3}
        if contains(t,query){return 4}
        if contains(values(entry.context),query){return 5}
        if contains(values(entry.kind),query){return 6}
        if subsequence(query,t){return 7}
        return nil
    }

    static func rank(_ snapshot:ParadiseSearchSnapshot,_ string:String)->[ParadiseSearchEntry]{
        guard snapshot.entries.count<=candidates,snapshot.scopes.count<=scopes,
              bounded(string,limit:query,empty:true) else{return []}
        var seen=Set<String>(),byID:[String:ParadiseSearchEntry]=[:],duplicates=Set<String>()
        for entry in snapshot.entries where opaque(entry.id){
            if !seen.insert(entry.id).inserted{duplicates.insert(entry.id)}
            else if permitted(entry,snapshot){byID[entry.id]=entry}
        }
        let needle=values(string)
        let sorted=byID.values.filter{!duplicates.contains($0.id)}.compactMap{entry -> (ParadiseSearchEntry,Int,String)? in
            let titleKey=normalized(entry.title)
            guard let rank=score(entry,needle,titleKey.unicodeScalars.map{$0.value}) else{return nil}
            return (entry,rank,titleKey)
        }.sorted{a,b in
            if a.1 != b.1{return a.1<b.1}
            if a.2 != b.2{return a.2.utf8.lexicographicallyPrecedes(b.2.utf8)}
            return a.0.id.utf8.lexicographicallyPrecedes(b.0.id.utf8)
        }
        return sorted.prefix(displayed).map{$0.0}
    }
}

// A sheet owned by the primary shell, not a second application or persistent
// index. The shell calls invalidate when a source is hidden, locked, revoked,
// or replaced. State lives only while this sheet is presented.
final class ParadiseSearchPanel:NSObject,NSSearchFieldDelegate,NSTableViewDataSource,NSTableViewDelegate {
    private static var sessions:[ObjectIdentifier:ParadiseSearchPanel]=[:]
    private weak var owner:NSWindow?
    private weak var previousFocus:NSResponder?
    private let sheet=NSPanel(contentRect:NSRect(x:0,y:0,width:600,height:430),styleMask:[.titled],backing:.buffered,defer:false)
    private let field=NSSearchField()
    private let table=NSTableView()
    private let summary=NSTextField(labelWithString:"")
    private let openButton=NSButton(title:"Open",target:nil,action:nil)
    private var hits:[ParadiseSearchEntry]=[]
    private var snapshot:(()->ParadiseSearchSnapshot)?
    private var onNavigate:((ParadiseSearchEntry)->Void)?
    private var closed=false
    private var pendingNavigation:(()->Void)?

    @discardableResult static func show(in window:NSWindow,snapshot:@escaping ()->ParadiseSearchSnapshot,onNavigate:@escaping (ParadiseSearchEntry)->Void)->Bool{
        guard Thread.isMainThread else{return false}
        let id=ObjectIdentifier(window)
        if let current=sessions[id]{
            // Keep ownership until the former sheet completion releases it.
            guard !current.closed else{return false}
            current.sheet.makeFirstResponder(current.field)
            return true
        }
        guard window.attachedSheet==nil else{return false}
        let session=ParadiseSearchPanel(owner:window,snapshot:snapshot,onNavigate:onNavigate)
        sessions[id]=session
        session.present()
        return true
    }

    // Synchronous main UI invalidation, not a delayed poll. Clears the search
    // text and visible hit list before releasing the old source closures.
    static func invalidate(in window:NSWindow){
        guard Thread.isMainThread else{return}
        if let session=sessions[ObjectIdentifier(window)]{session.pendingNavigation=nil;session.close()}
    }

    private init(owner:NSWindow,snapshot:@escaping ()->ParadiseSearchSnapshot,onNavigate:@escaping (ParadiseSearchEntry)->Void){
        self.owner=owner
        // A shared field editor can be reassigned by the sheet. Restore the
        // original control, never a stale editor or a detached private field.
        if let editor=owner.firstResponder as? NSTextView,editor.isFieldEditor{
            self.previousFocus=editor.delegate as? NSView
        }else{self.previousFocus=owner.firstResponder}
        self.snapshot=snapshot;self.onNavigate=onNavigate
        super.init()
        sheet.title="Paradise Search";sheet.backgroundColor=ParadiseTheme.background;sheet.isReleasedWhenClosed=false
        field.placeholderString="Find visible local items and actions";field.delegate=self
        field.font = .systemFont(ofSize:ParadiseTheme.titleSize)
        field.setAccessibilityLabel("Search local Paradise items")
        let column=NSTableColumn(identifier:NSUserInterfaceItemIdentifier("result"));column.title="Results";column.resizingMask = .autoresizingMask
        table.addTableColumn(column);table.headerView=nil;table.dataSource=self;table.delegate=self;table.target=self
        table.doubleAction=#selector(selectHit);table.rowHeight=48;table.backgroundColor=ParadiseTheme.surface
        table.allowsMultipleSelection=false;table.setAccessibilityLabel("Local search results")
        let scroll=NSScrollView();scroll.documentView=table;scroll.hasVerticalScroller=true;scroll.autohidesScrollers=true
        scroll.borderType = .lineBorder
        summary.textColor=ParadiseTheme.secondary;summary.font = .systemFont(ofSize:ParadiseTheme.metadataSize)
        summary.setAccessibilityLabel("Search result count")
        openButton.target=self;openButton.action=#selector(selectHit);openButton.keyEquivalent="\r"
        openButton.bezelStyle = .rounded;ParadiseTheme.styleButton(openButton,emphasized:true)
        let cancel=NSButton(title:"Cancel",target:self,action:#selector(cancelSearch));cancel.keyEquivalent="\u{1b}";cancel.bezelStyle = .rounded
        let help=NSTextField(labelWithString:"↑ ↓ select · Return open · Esc close")
        help.font = .systemFont(ofSize:ParadiseTheme.metadataSize);help.textColor=ParadiseTheme.secondary
        let spacer=NSView();spacer.setContentHuggingPriority(.defaultLow,for:.horizontal)
        let footer=NSStackView(views:[help,spacer,cancel,openButton]);footer.orientation = .horizontal;footer.spacing=ParadiseTheme.spaceSM
        let stack=NSStackView(views:[field,summary,scroll,footer]);stack.orientation = .vertical;stack.alignment = .leading
        stack.spacing=ParadiseTheme.spaceMD;stack.edgeInsets=NSEdgeInsets(top:16,left:16,bottom:16,right:16)
        let content=NSView();content.addSubview(stack);stack.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:content.leadingAnchor),stack.trailingAnchor.constraint(equalTo:content.trailingAnchor),
              stack.topAnchor.constraint(equalTo:content.topAnchor),stack.bottomAnchor.constraint(equalTo:content.bottomAnchor),
              field.widthAnchor.constraint(equalTo:content.widthAnchor,constant:-32),scroll.widthAnchor.constraint(equalTo:field.widthAnchor),
              footer.widthAnchor.constraint(equalTo:field.widthAnchor),scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:220)])
        sheet.contentView=content;sheet.defaultButtonCell=openButton.cell as? NSButtonCell
    }
    private func present(){
        guard let owner=owner else{return}
        refresh()
        owner.beginSheet(sheet){[weak self] _ in self?.finish()}
        sheet.makeFirstResponder(field)
    }
    private let queryLatency=ParadiseLatencyProbe()
    private func refresh(){
        guard !closed,let snapshot=snapshot else{return}
        queryLatency.begin();defer{queryLatency.finish()}
        let id=hits.indices.contains(table.selectedRow) ? hits[table.selectedRow].id:nil
        let nextHits=ParadiseSearchRanking.rank(snapshot(),field.stringValue)
        // Revalidate on every query; avoid rebuilding unchanged rows, including
        // unchanged exact visible-scope bytes. Never reuse ranking at dispatch.
        let changed=nextHits != hits
        if changed{hits=nextHits;table.reloadData()}
        if !hits.isEmpty && (changed || !hits.indices.contains(table.selectedRow)){
            let row=hits.firstIndex(where:{$0.id==id}) ?? 0
            table.selectRowIndexes(IndexSet(integer:row),byExtendingSelection:false)
            table.scrollRowToVisible(row)
        }
        summary.stringValue=hits.isEmpty ? "No local matches.":(hits.count==1 ? "1 result":"\(hits.count) results")
        openButton.isEnabled=hits.indices.contains(table.selectedRow)
    }
    func controlTextDidChange(_ obj:Notification){
        if field.stringValue.utf8.count>ParadiseSearchRanking.query {
            // Reject an oversized paste, do not retain it in the sheet or
            // implicitly run a different query after silently truncating it.
            field.stringValue="";hits.removeAll();table.reloadData();openButton.isEnabled=false
            summary.stringValue="Search is limited to 256 UTF-8 bytes."
            return
        }
        refresh()
    }
    func numberOfRows(in tableView:NSTableView)->Int{hits.count}
    func tableViewSelectionDidChange(_ notification:Notification){openButton.isEnabled=hits.indices.contains(table.selectedRow)}
    func tableView(_ tableView:NSTableView,viewFor tableColumn:NSTableColumn?,row:Int)->NSView?{
        guard hits.indices.contains(row) else{return nil}
        let entry=hits[row]
        let title=NSTextField(labelWithString:entry.title);title.font = .systemFont(ofSize:ParadiseTheme.bodySize,weight:.semibold)
        title.textColor=ParadiseTheme.text;title.lineBreakMode = .byTruncatingTail
        let subtitle=NSTextField(labelWithString:entry.context.isEmpty ? entry.kind.capitalized:entry.context)
        subtitle.font = .systemFont(ofSize:ParadiseTheme.metadataSize);subtitle.textColor=ParadiseTheme.secondary
        subtitle.lineBreakMode = .byTruncatingTail
        let stack=NSStackView(views:[title,subtitle]);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=2
        let view=NSView();view.addSubview(stack);stack.translatesAutoresizingMaskIntoConstraints=false
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:view.leadingAnchor,constant:8),
            stack.trailingAnchor.constraint(equalTo:view.trailingAnchor,constant:-8),stack.centerYAnchor.constraint(equalTo:view.centerYAnchor),
            title.widthAnchor.constraint(lessThanOrEqualTo:stack.widthAnchor),subtitle.widthAnchor.constraint(lessThanOrEqualTo:stack.widthAnchor)])
        return view
    }

    func control(_ control:NSControl,textView:NSTextView,doCommandBy commandSelector:Selector)->Bool{
        if commandSelector == #selector(NSResponder.moveDown(_:)){moveSelection(1);return true}
        if commandSelector == #selector(NSResponder.moveUp(_:)){moveSelection(-1);return true}
        if commandSelector == #selector(NSResponder.insertNewline(_:)){selectHit();return true}
        if commandSelector == #selector(NSResponder.cancelOperation(_:)){cancelSearch();return true}
        return false
    }
    private func moveSelection(_ direction:Int){
        guard !hits.isEmpty else{return}
        let row=max(0,min(hits.count-1,table.selectedRow+direction))
        table.selectRowIndexes(IndexSet(integer:row),byExtendingSelection:false);table.scrollRowToVisible(row)
    }
    @objc private func selectHit(){
        guard !closed,let snapshot=snapshot,let onNavigate=onNavigate,
              hits.indices.contains(table.selectedRow) else{return}
        let selected=hits[table.selectedRow]
        // Re-read the trusted live snapshot and re-rank the exact query.
        // Never dispatch an old actor/revision or an item that has disappeared.
        guard let current=ParadiseSearchRanking.rank(snapshot(),field.stringValue).first(where:{$0.id==selected.id}),
              current == selected else{close();return}
        // Dispatch after the sheet is detached and focus restored. The shell
        // independently revalidates the exact current presentation at dispatch.
        pendingNavigation={onNavigate(current)}
        close()
    }
    @objc private func cancelSearch(){close()}
    private func close(){
        guard !closed else{return}
        clear()
        if let owner=owner,owner.attachedSheet===sheet {
            owner.endSheet(sheet,returnCode:.cancel)
        }else{finish()}
    }
    private func clear(){
        queryLatency.report("palette-refresh-handler")
        closed=true;hits.removeAll();field.stringValue="";summary.stringValue="";openButton.isEnabled=false
        snapshot=nil;onNavigate=nil;table.reloadData()
        sheet.contentView?.isHidden=true
    }
    private func finish(){
        let navigation=pendingNavigation;pendingNavigation=nil
        clear()
        sheet.orderOut(nil)
        if let owner=owner{
            let id=ObjectIdentifier(owner)
            guard Self.sessions[id]===self else{return}
            Self.sessions.removeValue(forKey:id)
            if let focus=previousFocus as? NSView,focus.window===owner,!focus.isHiddenOrHasHiddenAncestor{owner.makeFirstResponder(focus)}
            else{owner.recalculateKeyViewLoop()}
            navigation?()
        }
    }

    // Run only from the packaged native smoke with synthetic fixed navigation.
    // Exercise real AppKit sheet lifecycle without touching an app host.
    static func sheetSelfTest(in window:NSWindow)->Bool{
        func wait(_ predicate:()->Bool)->Bool{
            let end=Date(timeIntervalSinceNow:2)
            while Date()<end{
                if predicate(){return true}
                RunLoop.current.run(until:Date(timeIntervalSinceNow:0.01))
            }
            return predicate()
        }
        let entry=ParadiseSearchEntry(id:"canvas",kind:"route",title:"Canvas")
        let id=ObjectIdentifier(window)
        var called=0,detached=false
        guard show(in:window,snapshot:{.init(entries:[entry])},onNavigate:{ item in
            if item==entry{called+=1;detached=window.attachedSheet==nil}
        }),let session=sessions[id],window.attachedSheet != nil else{return false}
        guard let editor=session.field.currentEditor() else{return false}
        session.field.stringValue="Canvas";editor.string="Canvas";editor.selectedRange=NSRange(location:6,length:0)
        // Package smoke may run with no foreground key window. Validate the
        // exact installed nil-target menu item, then exercise its selector on
        // the sheet's actual field editor without stealing system-wide focus.
        // Physical Command-A with active sheet is covered by native UI QA.
        guard let edit=NSApp.mainMenu?.items.compactMap({$0.submenu}).first(where:{$0.title=="Edit"}),
              let selectAll=edit.items.first(where:{$0.keyEquivalent=="a"}),
              selectAll.target==nil,selectAll.action==#selector(NSText.selectAll(_:)),
              selectAll.keyEquivalentModifierMask == .command,
              let action=selectAll.action,NSApp.sendAction(action,to:editor,from:selectAll),
              editor.selectedRange==NSRange(location:0,length:6) else{return false}
        session.selectHit()
        guard wait({called==1 && window.attachedSheet==nil && sessions[id]==nil}),detached else{return false}
        guard show(in:window,snapshot:{.init(entries:[entry])},onNavigate:{_ in called+=1}),
              let next=sessions[id] else{return false}
        // Invalidation closes the sheet and removes all selectable data.
        invalidate(in:window)
        next.selectHit()
        return wait({window.attachedSheet==nil && sessions[id]==nil}) && called==1
    }

    // Actual native build/smoke can exercise the equivalent pure ranker; this
    // does not assert that a real AppKit sheet or gestures were observed.
    static func selfTest() -> Bool {
        func route(_ id:String,_ title:String,_ context:String="")->ParadiseSearchEntry{
            .init(id:id,kind:"route",title:title,context:context)
        }
        func item(_ id:String,_ title:String,_ context:String="")->ParadiseSearchEntry{
            .init(id:id,kind:"creation",title:title,context:context,action:.openItem,scope:"community",actor:"actor:1",revision:"rev:1")
        }
        func visible(_ entries:[ParadiseSearchEntry])->ParadiseSearchSnapshot{
            .init(entries:entries,scopes:["community":.init(actor:"actor:1",revision:"rev:1")])
        }
        let entries=[item("ctx","Other","canvas"),item("m","My Canvas"),item("literal","Canvas"),
            item("fuzzy","C a n v a s"),route("canvas","Open workspace"),item("sub","Mycanvas"),item("p","Canvas notes")]
        let expected=["literal","canvas","p","m","sub","ctx","fuzzy"]
        guard ParadiseSearchRanking.rank(visible(entries),"  CANVAS ").map({$0.id})==expected,
            ParadiseSearchRanking.rank(visible(Array(entries.reversed())),"canvas").map({$0.id})==expected,
            ParadiseSearchRanking.rank(visible([item("cafe","Cafe\u{301}")]),"café").map({$0.id})==["cafe"],
            ParadiseSearchRanking.rank(visible([item("x","Éclair")]),"éclair").isEmpty else{return false}
        let privateEntry=item("private","Private")
        let current=visible([route("canvas","Canvas"),privateEntry])
        guard ParadiseSearchRanking.rank(current,"private")==[privateEntry],
            ParadiseSearchRanking.rank(.init(entries:current.entries,scopes:["community":.init(actor:"actor:2",revision:"rev:1")]),"private").isEmpty,
            ParadiseSearchRanking.rank(.init(entries:current.entries),"private").isEmpty,
            ParadiseSearchRanking.rank(.init(entries:current.entries,scopes:["community":.init(actor:"actor:1",revision:"rev:2")]),"private").isEmpty,
            ParadiseSearchRanking.rank(visible([item("dup","A"),route("dup","B"),item("bad","Bad\u{202e}Title")]),"").isEmpty,
            ParadiseSearchRanking.rank(visible([route("unknown","Unknown"),item("canvas","Spoof")]),"").isEmpty,
            ParadiseSearchRanking.rank(visible((0..<200).map{item("row:\($0)","Row \($0)")}),"").count==25,
            ParadiseSearchRanking.rank(visible((0...200).map{item("row:\($0)","Row \($0)")}),"").isEmpty,
            ParadiseSearchRanking.rank(current,String(repeating:"x",count:257)).isEmpty else{return false}
        let agent=ParadiseSearchEntry(id:"agent-conversation:current",kind:"conversation",title:"Current conversation",action:.openItem,scope:"agent",actor:"local-agent",revision:"rev:2")
        return ParadiseSearchRanking.rank(.init(entries:[agent],scopes:["agent":.init(actor:"local-agent",revision:"rev:2")]),"conversation")==[agent]
    }
}
