import AppKit
import Foundation

// Metadata only; no draft text, keys, context or timing stream is retained.
// The readiness decision is local presentation, never dispatch authority.
struct ParadiseDraftReadiness {
    enum Status: Equatable { case inactive, empty, composing, tooLarge, ready }
    private(set) var revision=UUID()
    private(set) var status:Status = .inactive
    static func classify(_ text:String,eligible:Bool,composing:Bool)->Status {
        guard eligible else{return .inactive}
        guard !composing else{return .composing}
        // Byte count is deliberately bounded before scanning whitespace.
        guard text.utf8.prefix(8193).count<=8192 else{return .tooLarge}
        return text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ? .empty : .ready
    }
    mutating func update(_ text:String,eligible:Bool,composing:Bool){
        revision=UUID();status=Self.classify(text,eligible:eligible,composing:composing)
    }
    mutating func invalidate(){revision=UUID();status = .inactive}
    var caption:String {
        switch status {
        case .inactive,.empty:return ""
        case .composing:return "Finish composing to send."
        case .tooLarge:return "Message is limited to 8,192 UTF-8 bytes."
        case .ready:return "Draft ready · Send to start"
        }
    }
    static func selfTest()->Bool{
        var s=Self();let first=s.revision
        s.update("hello",eligible:true,composing:false)
        guard s.status == .ready,s.revision != first else{return false}
        let second=s.revision;s.update("hello",eligible:true,composing:false)
        guard s.revision != second else{return false}
        s.update("  ",eligible:true,composing:false);guard s.status == .empty else{return false}
        s.update("漢",eligible:true,composing:true);guard s.status == .composing else{return false}
        s.update(String(repeating:"é",count:4096),eligible:true,composing:false);guard s.status == .ready else{return false}
        s.update(String(repeating:"é",count:4097),eligible:true,composing:false);guard s.status == .tooLarge else{return false}
        s.invalidate();guard s.status == .inactive else{return false}
        s.update("hello",eligible:false,composing:false);return s.status == .inactive
    }
}

// Explicit developer diagnostics only. Stores at most 256 durations, not
// per-key timestamps, prompts or identifiers. No polling, I/O or timer on
// input/draw paths; aggregate report emitted on explicit scope teardown.
final class ParadiseLatencyProbe {
    private let enabled:Bool
    private var pending:UInt64?
    private var samples:[UInt64]=[]
    private var cursor=0
    init(enabled:Bool=CommandLine.arguments.contains("--measure-responsiveness")){self.enabled=enabled}
    func begin(at now:UInt64?=nil){
        guard enabled,pending==nil else{return};pending=now ?? DispatchTime.now().uptimeNanoseconds
    }
    func finish(at now:UInt64?=nil){
        guard let start=pending else{return};pending=nil
        let end=now ?? DispatchTime.now().uptimeNanoseconds
        guard end>=start else{return}
        let elapsed=end-start
        if samples.count<256{samples.append(elapsed)}
        else{samples[cursor]=elapsed;cursor=(cursor+1)%256}
    }
    func cancel(){pending=nil}
    func report(_ name:String){
        cancel();guard enabled,!samples.isEmpty else{return}
        let sorted=samples.sorted()
        let p50=sorted[(sorted.count-1)/2],p95=sorted[(sorted.count*95+99)/100-1]
        let msg="Paradise responsiveness \(name): retained=\(sorted.count) p50_ns=\(p50) p95_ns=\(p95) max_ns=\(sorted.last!)\n"
        FileHandle.standardError.write(Data(msg.utf8))
        samples.removeAll(keepingCapacity:true);cursor=0
    }
    static func selfTest()->Bool{
        let p=Self(enabled:true);p.begin(at:10);p.begin(at:12);p.finish(at:20)
        p.begin(at:21);p.cancel();p.finish(at:25)
        guard p.samples == [10],p.pending==nil else{return false}
        for i in 0..<300 {let t=UInt64(100+i*2);p.begin(at:t);p.finish(at:t+1)}
        return p.samples.count==256 && p.samples.allSatisfy{$0==1}
    }
}
final class ParadiseMeasuredStatusField:NSTextField {
    let latency=ParadiseLatencyProbe()
    let acceptedSendLatency=ParadiseLatencyProbe()
    func showMeasured(_ value:String,measure:Bool=true){
        guard stringValue != value else{return}
        if measure{latency.begin()}else{latency.cancel();acceptedSendLatency.cancel()}
        stringValue=value;needsDisplay=true
    }
    override func draw(_ dirtyRect:NSRect){super.draw(dirtyRect);latency.finish();acceptedSendLatency.finish()}
    override func viewDidHide(){super.viewDidHide();latency.cancel();acceptedSendLatency.cancel()}
}
