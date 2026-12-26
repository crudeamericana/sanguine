import AppKit
import Foundation

final class Companion: NSObject {
    let window: NSPanel
    let open = NSButton(title: "Talk to your agent", target: nil, action: nil)
    let pin = NSButton(checkboxWithTitle: "Keep on top", target: nil, action: nil)
    let hide = NSButton(title: "Hide", target: nil, action: nil)
    let chat: NSPanel
    let status = NSTextField(labelWithString: "No agent connected")
    let composer = NSTextField()
    let send = NSButton(title: "Send", target: nil, action: nil)

    override init() {
        window = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 230,height: 180),
                         styleMask: [.titled,.closable,.utilityWindow], backing: .buffered,defer: false)
        chat = NSPanel(contentRect: NSRect(x: 0,y: 0,width: 360,height: 180),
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
        let explanation = NSTextField(wrappingLabelWithString: "Connect a supported agent to enable chat. Nothing is captured or sent from this window.")
        composer.placeholderString = "Connect an agent first"
        composer.isEnabled = false
        send.isEnabled = false
        let chatStack = NSStackView(views: [status,explanation,composer,send])
        chatStack.orientation = .vertical
        chatStack.alignment = .leading
        chatStack.spacing = 10
        chatStack.edgeInsets = NSEdgeInsets(top: 18,left: 18,bottom: 18,right: 18)
        chat.contentView = chatStack
        window.center()
        chat.center()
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
let companion = Companion()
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
if Array(CommandLine.arguments.dropFirst()) == ["--smoke"] {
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
} else { app.run() }
