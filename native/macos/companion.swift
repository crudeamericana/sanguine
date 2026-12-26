import AppKit
import Foundation

struct DemoReply: Decodable { let ok: Bool; let text: String; let count: Int }
final class DemoBridge {
    let child = Process(), input = Pipe(), output = Pipe()
    let queue = DispatchQueue(label:"sanguine.local-demo")
    init(executable: String, script: String) throws {
        child.executableURL = URL(fileURLWithPath: executable)
        child.arguments = [script]
        child.environment = ["PATH":"/usr/bin:/bin"]
        child.standardInput = input; child.standardOutput = output; child.standardError = FileHandle.nullDevice
        try child.run()
    }
    func call(_ request: [String:Any], done: @escaping (DemoReply?) -> Void) {
        queue.async {
            let response: DemoReply? = try? {
                let data = try JSONSerialization.data(withJSONObject: request)
                guard data.count <= 12000, self.child.isRunning else { throw NSError(domain:"Sanguine",code:1) }
                try self.input.fileHandleForWriting.write(contentsOf: data + Data([10]))
                var bytes = Data()
                while bytes.count < 20000 {
                    guard let byte = try self.output.fileHandleForReading.read(upToCount:1), !byte.isEmpty else { throw NSError(domain:"Sanguine",code:2) }
                    if byte.first == 10 { return try JSONDecoder().decode(DemoReply.self, from: bytes) }
                    bytes.append(byte)
                }
                throw NSError(domain:"Sanguine",code:3)
            }()
            DispatchQueue.main.async { done(response) }
        }
    }
    deinit { try? input.fileHandleForWriting.close() }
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
    let response = NSTextField(wrappingLabelWithString:"")
    var lastReply: DemoReply?
    var busy = false
    var connected = false
    let bridge: DemoBridge?

    init(bridge: DemoBridge? = nil) {
        self.bridge = bridge
        window = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 230,height: 180),
                         styleMask: [.titled,.closable,.utilityWindow], backing: .buffered,defer: false)
        chat = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 420,height: 350),
                       styleMask: [.titled,.closable], backing: .buffered,defer: false)
        super.init()
        window.title = "Sanguine companion"
        window.isReleasedWhenClosed = false
        window.isMovableByWindowBackground = true
        window.isFloatingPanel = false
        window.level = .normal
        window.hidesOnDeactivate = false
        let symbol = NSImage(systemSymbolName: "drop.fill", accessibilityDescription: "Sanguine companion")
        symbol?.isTemplate = true
        open.image = symbol
        open.imagePosition = .imageAbove
        open.contentTintColor = .systemRed
        open.bezelStyle = .rounded
        open.target = self; open.action = #selector(showChat)
        open.setAccessibilityLabel("Talk to your agent")
        pin.target = self; pin.action = #selector(togglePin)
        pin.setAccessibilityLabel("Keep companion on top")
        hide.target = self; hide.action = #selector(hideCompanion)
        let stack = NSStackView(views: [open,pin,hide])
        stack.orientation = .vertical
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 14,left: 16,bottom: 14,right: 16)
        window.contentView = stack

        chat.title = "Sanguine · Agent"
        chat.isReleasedWhenClosed = false
        chat.hidesOnDeactivate = false
        status.font = .systemFont(ofSize: 15, weight: .semibold)
        let explanation = NSTextField(wrappingLabelWithString: "A local deterministic demo is available only in this proof. No model or network is used by it.")
        composer.placeholderString = "Connect an agent first"
        composer.isEnabled = false
        send.isEnabled = false
        providers.addItems(withTitles:["Demo 1 (fixture)","Demo 2 (fixture)"])
        providers.isEnabled = bridge != nil
        connect.isEnabled = bridge != nil
        connect.target = self; connect.action = #selector(connectDemo)
        send.target = self; send.action = #selector(sendPrompt)
        grant.isEnabled = false
        let chatStack = NSStackView(views: [status,explanation,providers,connect,grant,composer,send,response])
        chatStack.orientation = .vertical
        chatStack.alignment = .leading
        chatStack.spacing = 10
        chatStack.edgeInsets = NSEdgeInsets(top: 18,left: 18,bottom: 18,right: 18)
        chat.contentView = chatStack
        window.center()
        chat.center()
    }
    private func setBusy(_ value: Bool) {
        busy=value; connect.isEnabled = !value && bridge != nil; providers.isEnabled = !value && bridge != nil
        send.isEnabled = !value && connected; composer.isEnabled = !value && connected; grant.isEnabled = !value && connected
    }
    @objc func connectDemo() {
        guard let bridge=bridge, !busy else { return }
        lastReply=nil; setBusy(true)
        let id = providers.indexOfSelectedItem == 0 ? "demo-one" : "demo-two"
        bridge.call(["kind":"select","id":id,"approved":true]) { reply in
            self.lastReply=reply; self.connected=reply?.ok == true
            self.status.stringValue=self.connected ? "Connected: deterministic local demo" : "Demo unavailable"
            self.setBusy(false)
        }
    }
    @objc func sendPrompt() {
        guard let bridge=bridge, !busy, connected, !composer.stringValue.isEmpty,
              composer.stringValue.utf8.count <= 8192 else { return }
        lastReply=nil; setBusy(true)
        let grants = grant.state == .on ? ["workspace.summary"] : []
        grant.state = .off
        bridge.call(["kind":"prompt","text":composer.stringValue,"approved":true,"grants":grants]) { reply in
            self.lastReply=reply; self.response.stringValue=reply?.text ?? "Demo unavailable"
            self.setBusy(false)
        }
    }
    @objc func showCompanion() { window.makeKeyAndOrderFront(nil) }
    @objc func showChat() { chat.makeKeyAndOrderFront(nil) }
    @objc func hideCompanion() { chat.orderOut(nil); window.orderOut(nil) }
    @objc func togglePin() {
        let enabled = pin.state == .on
        window.isFloatingPanel = enabled
        window.level = enabled ? .floating : .normal
    }
    @objc func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let args=Array(CommandLine.arguments.dropFirst())
let demoMode = args.count == 3 && args[0] == "--demo-smoke"
let bridge: DemoBridge?
if demoMode {
    do { bridge = try DemoBridge(executable:args[1],script:args[2]) } catch { exit(2) }
} else { bridge=nil }
let companion = Companion(bridge:bridge)
let menu = NSMenu()
let root = NSMenuItem()
let actions = NSMenu(title: "Sanguine")
actions.addItem(withTitle: "Show companion", action: #selector(Companion.showCompanion), keyEquivalent: "").target = companion
actions.addItem(withTitle: "Quit", action: #selector(Companion.quit), keyEquivalent: "q").target = companion
root.submenu = actions
menu.addItem(root)
app.mainMenu = menu
companion.showCompanion()
app.activate(ignoringOtherApps: true)
if args == ["--smoke"] || demoMode {
    guard companion.window.isVisible, companion.window.level == .normal,
          !companion.chat.isVisible, companion.window.isMovableByWindowBackground,
          companion.open.accessibilityLabel() == "Talk to your agent" else { exit(3) }
    let original = companion.window.frame.origin
    companion.window.setFrameOrigin(NSPoint(x:original.x+20,y:original.y+20))
    guard companion.window.frame.origin != original else { exit(4) }
    companion.open.performClick(nil)
    guard companion.chat.isVisible, companion.status.stringValue == "No agent connected",
          !companion.composer.isEnabled, !companion.send.isEnabled else { exit(5) }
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
        companion.providers.selectItem(at:1)
        companion.connect.performClick(nil)
        guard wait({companion.lastReply?.ok == true && companion.lastReply?.count == 1 && !companion.busy}) else {exit(13)}
        companion.composer.stringValue="hello"
        companion.send.performClick(nil)
        guard wait({companion.lastReply?.text == "Demo 2: received hello" && companion.lastReply?.count == 2 && !companion.busy}) else {exit(14)}
        print("PASS: actual companion connected two explicit demo adapters, denied ungranted read, allowed scoped synthetic read, and retained host transcript across switch.")
    }
} else { app.run() }
