import AppKit
import Foundation

struct NodeReply: Decodable {
    let ok: Bool
    let state: String
    let hosting_bytes: Int
    let egress_bytes_per_second: Int
    let api_reachable: Bool
}

enum ControlError: Error { case transport, response }

final class NodeBridge {
    private let child = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let queue = DispatchQueue(label: "io.inseros.sanguine.node-control")
    init(python: String, helper: String, args: [String]) throws {
        child.executableURL = URL(fileURLWithPath: python)
        child.arguments = ["-B", helper] + args
        child.environment = ["PATH": "/usr/bin:/bin", "PYTHONNOUSERSITE":"1"]
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        try child.run()
    }
    func call(_ command: String, done: @escaping (Result<NodeReply,Error>) -> Void) {
        queue.async {
            let result = Result { try self.exchange(command) }
            DispatchQueue.main.async { done(result) }
        }
    }
    private func exchange(_ command: String) throws -> NodeReply {
        guard ["STATUS","START","STOP","QUIT"].contains(command), child.isRunning else { throw ControlError.transport }
        try input.fileHandleForWriting.write(contentsOf: Data((command + "\n").utf8))
        var bytes = Data()
        while bytes.count < 1024 {
            guard let byte = try output.fileHandleForReading.read(upToCount: 1), !byte.isEmpty else { throw ControlError.transport }
            if byte.first == 10 { return try JSONDecoder().decode(NodeReply.self, from: bytes) }
            bytes.append(byte)
        }
        throw ControlError.response
    }
    func close() {
        try? input.fileHandleForWriting.close()
    }
}

final class NodePanel: NSObject, NSWindowDelegate {
    let window: NSWindow
    let text = NSTextField(wrappingLabelWithString: "Checking local node…")
    let budget = NSTextField(wrappingLabelWithString: "Policy not yet confirmed.")
    let access = NSTextField(wrappingLabelWithString: "Local API status not yet confirmed.")
    let start = NSButton(title: "Start local node", target: nil, action: nil)
    let stop = NSButton(title: "Stop node", target: nil, action: nil)
    private let bridge: NodeBridge
    private(set) var last: NodeReply?
    private(set) var busy = false
    private var closing = false

    init(bridge: NodeBridge) {
        self.bridge = bridge
        window = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 540,height: 350),
                           styleMask: [.titled,.closable,.resizable], backing: .buffered, defer: false)
        super.init()
        window.title = "Paradise · Local node"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentMinSize=NSSize(width:480,height:320)
        window.backgroundColor=ParadiseTheme.background
        let title = NSTextField(labelWithString: "Local node")
        title.font = .systemFont(ofSize: ParadiseTheme.headingSize, weight: .semibold);title.textColor=ParadiseTheme.heading
        let description = NSTextField(wrappingLabelWithString:"Your device, your choice. Off by default. Only an isolated local peer is supported; closing this window stops the node.")
        description.font = .systemFont(ofSize:ParadiseTheme.bodySize);description.textColor=ParadiseTheme.secondary
        text.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);text.textColor=ParadiseTheme.text;text.setAccessibilityLabel("Local node status")
        budget.font = .systemFont(ofSize:ParadiseTheme.bodySize);budget.textColor=ParadiseTheme.text;budget.setAccessibilityLabel("Verified local node resource limits")
        access.font = .systemFont(ofSize:ParadiseTheme.bodySize);access.textColor=ParadiseTheme.secondary;access.setAccessibilityLabel("Local node API status")
        start.target = self; start.action = #selector(startNode)
        stop.target = self; stop.action = #selector(stopNode)
        for control in [start,stop]{control.setAccessibilityLabel(control.title);control.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true}
        let row = NSStackView(views: [start,stop]); row.orientation = .horizontal;row.spacing=ParadiseTheme.spaceSM
        let stack = NSStackView(views: [title,description,text,budget,access,row])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = ParadiseTheme.spaceMD
        let inset=ParadiseTheme.spaceXL
        stack.edgeInsets = NSEdgeInsets(top:inset,left:inset,bottom:inset,right:inset)
        let container=NSView();stack.translatesAutoresizingMaskIntoConstraints=false;container.addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:container.leadingAnchor),stack.trailingAnchor.constraint(equalTo:container.trailingAnchor),stack.topAnchor.constraint(equalTo:container.topAnchor),stack.bottomAnchor.constraint(lessThanOrEqualTo:container.bottomAnchor)])
        for field in [description,text,budget,access]{field.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-2*inset).isActive=true}
        window.contentView = container
        start.isEnabled = false; stop.isEnabled = false
        window.center()
        request("STATUS")
    }

    @objc private func startNode() { guard start.isEnabled,!closing else{return};request("START") }
    @objc private func stopNode() { guard stop.isEnabled,!closing else{return};request("STOP") }

    private func request(_ command: String) {
        if busy { return }
        busy = true
        start.isEnabled = false; stop.isEnabled = false
        text.stringValue = command == "START" ? "Starting local node…" : (command == "STOP" || command == "QUIT" ? "Stopping local node…" : "Checking local node…")
        bridge.call(command) { result in
            self.busy = false
            switch result {
            case .success(let reply):
                self.last = reply
                let valid=reply.ok && ["offline","running"].contains(reply.state) && reply.hosting_bytes>0 && reply.egress_bytes_per_second>0
                if valid{
                    self.text.stringValue = reply.state == "running" ? (reply.api_reachable ? "Running locally":"Running · API unavailable") : (reply.api_reachable ? "Offline · unexpected API response":"Offline")
                    let hosting = reply.hosting_bytes % 1_048_576 == 0 ? "\(reply.hosting_bytes / 1_048_576) MiB":"\(reply.hosting_bytes) bytes"
                    let egress = reply.egress_bytes_per_second % 1_000_000 == 0 ? "\(reply.egress_bytes_per_second / 1_000_000) MB/s":"\(reply.egress_bytes_per_second) bytes/s"
                    self.budget.stringValue="Hosting budget: "+hosting+" · Outgoing limit: "+egress
                    self.access.stringValue=reply.api_reachable ? "Loopback API reachable. No public network enabled.":"Loopback API not reachable."
                }else{
                    self.text.stringValue="Node unavailable; status unverified."
                    self.budget.stringValue="Policy not confirmed.";self.access.stringValue="API status not confirmed."
                }
                self.start.isEnabled = !self.closing && valid && reply.state == "offline" && !reply.api_reachable
                self.stop.isEnabled = !self.closing && reply.state == "running"
            case .failure:
                self.text.stringValue = "Node control unavailable";self.budget.stringValue="Policy not confirmed.";self.access.stringValue="API status not confirmed."
                self.last = nil
                self.bridge.close()
            }
            if self.closing {
                if command == "QUIT" { self.bridge.close(); NSApp.stop(nil); return }
                self.request("QUIT")
            }
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if !closing {
            closing = true
            start.isEnabled = false; stop.isEnabled = false
            if !busy { request("QUIT") }
        }
        return false
    }
}

func waitFor(_ predicate: () -> Bool) -> Bool {
    let until = Date(timeIntervalSinceNow: 45)
    while Date() < until {
        if predicate() { return true }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    return false
}

@main struct NodeControlEntry{
static func main(){
let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 6 || (args.count == 7 && args[6] == "--smoke") else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let bridge: NodeBridge
do { bridge = try NodeBridge(python: args[0], helper: args[1], args: Array(args[2...5])) }
catch { exit(2) }
defer { bridge.close() }
let panel = NodePanel(bridge: bridge)
panel.window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
if args.last == "--smoke" {
    guard waitFor({panel.last?.state == "offline" && panel.last?.api_reachable == false && !panel.busy}), panel.start.isEnabled,panel.budget.stringValue.contains("64 MiB"),panel.access.stringValue=="Loopback API not reachable." else { exit(3) }
    panel.start.performClick(nil)
    guard waitFor({panel.last?.state == "running" && panel.last?.api_reachable == true && !panel.busy}), panel.stop.isEnabled else { exit(4) }
    panel.stop.performClick(nil)
    guard waitFor({panel.last?.state == "offline" && panel.last?.api_reachable == false && !panel.busy}), panel.start.isEnabled else { exit(5) }
    panel.start.performClick(nil)
    guard waitFor({panel.last?.state == "running" && panel.last?.api_reachable == true && !panel.busy}) else { exit(6) }
    _ = panel.windowShouldClose(panel.window)
    guard waitFor({panel.last?.state == "offline" && panel.last?.api_reachable == false && !panel.busy}) else { exit(7) }
    print("PASS: actual native AppKit controls opt-in start, stop and close stopped real Freenet node; local API verified.")
} else { app.run() }

}
}
