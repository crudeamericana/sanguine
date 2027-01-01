import AppKit
import Foundation
import Darwin

// Human-operated, local-only terminal. No listener, agent MCP endpoint, inherited
// credentials, persistent transcript, downloaded shell, or automatic command.
private let outputLimit=128*1024
private let inputLimit=1024
private let offlinePolicy="(version 1) (allow default) (deny network*)"
// POSIX canonical paths match pwd -P and lstat. Do not mix Foundation's
// alternate /var spellings with the strict owner/sibling comparisons.
private func canonicalPath(_ path:String)->String? {
    guard path.hasPrefix("/") else{return nil}
    return path.withCString { value in
        guard let resolved=realpath(value,nil) else{return nil}
        defer{free(resolved)}
        return String(cString:resolved)
    }
}
private func canonicalDirectory(_ path:String,ownerOnly:Bool)->URL? {
    guard canonicalPath(path)==path else{return nil}
    var st=stat()
    guard lstat(path,&st)==0,(st.st_mode & mode_t(S_IFMT))==mode_t(S_IFDIR) else{return nil}
    if ownerOnly && (st.st_uid != getuid() || (st.st_mode & 0o777) != 0o700){return nil}
    let url=URL(fileURLWithPath:path,isDirectory:true)
    guard canonicalPath(url.path)==path else{return nil}
    return url
}
private func refusePreflight(_ stage:String)->Never {
    // Only fixed stage identifiers, never raw paths, argv, or environment.
    ("Terminal preflight refused: "+stage+"\n").withCString { _=fputs($0,stderr) }
    exit(2)
}
private func executable(_ url:URL)->Bool {
    var st=stat()
    return lstat(url.path,&st)==0 && (st.st_mode & mode_t(S_IFMT))==mode_t(S_IFREG) && access(url.path,X_OK)==0
}
// Plain text presentation, not a VT emulator. Strip ANSI CSI/OSC and C0/C1
// controls rather than interpreting OSC URLs, clipboard, device or window effects.
private struct EscapeFilter {
    private var mode=0
    mutating func strip(_ bytes:Data)->Data {
        var clean=Data()
        for b in bytes {
            switch mode {
            case 1:
                if b==91{mode=2}else if b==93 || b==80 || b==94 || b==95{mode=3}else if b != 27{mode=0}
            case 2:
                if b==27{mode=1}else if (64...126).contains(b){mode=0}
            case 3:
                if b==7{mode=0}else if b==27{mode=4}
            case 4:
                if b==92{mode=0}else if b != 27{mode=3}
            default:
                if b==27{mode=1}else if b==10 || b==9 || b==13 || b>=32 && b != 127{clean.append(b)}
            }
        }
        return clean
    }
}
private func displayText(_ bytes:Data)->String {
    var filter=EscapeFilter()
    let clean=filter.strip(bytes)
    var result=""
    for scalar in String(decoding:clean,as:UTF8.self).unicodeScalars where scalar.value==9 || scalar.value==10 || scalar.value==13 || (scalar.properties.generalCategory != .control && scalar.properties.generalCategory != .format){result.unicodeScalars.append(scalar)}
    return result.replacingOccurrences(of:"\r\n",with:"\n").replacingOccurrences(of:"\r",with:"\n")
}
private func spawnTerminal(cwd:URL,root:URL,cli:URL,master:inout Int32)->pid_t? {
    var slave:Int32 = -1
    var size=winsize(ws_row:28,ws_col:100,ws_xpixel:0,ws_ypixel:0)
    guard openpty(&master,&slave,nil,nil,&size)==0 else{return nil}
    var keep=false
    defer{Darwin.close(slave);if !keep{Darwin.close(master);master = -1}}
    guard fcntl(master,F_SETFD,FD_CLOEXEC) != -1,fcntl(slave,F_SETFD,FD_CLOEXEC) != -1,
          fcntl(master,F_SETFL,O_NONBLOCK) != -1 else{return nil}
    var actions:posix_spawn_file_actions_t?=nil
    var attrs:posix_spawnattr_t?=nil
    guard posix_spawn_file_actions_init(&actions)==0 else{return nil}
    defer{posix_spawn_file_actions_destroy(&actions)}
    guard posix_spawnattr_init(&attrs)==0 else{return nil}
    defer{posix_spawnattr_destroy(&attrs)}
    // Helper catches SIGTERM; restore default child signal dispositions.
    var defaults=sigset_t();sigemptyset(&defaults);sigaddset(&defaults,SIGTERM);sigaddset(&defaults,SIGHUP);sigaddset(&defaults,SIGINT)
    guard posix_spawnattr_setsigdefault(&attrs,&defaults)==0 else{return nil}
    for fd in [STDIN_FILENO,STDOUT_FILENO,STDERR_FILENO]{
        guard posix_spawn_file_actions_adddup2(&actions,slave,fd)==0 else{return nil}
    }
    guard posix_spawn_file_actions_addclose(&actions,master)==0,
          posix_spawn_file_actions_addclose(&actions,slave)==0,
          cwd.path.withCString({posix_spawn_file_actions_addchdir_np(&actions,$0)})==0,
          posix_spawnattr_setflags(&attrs,Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF))==0,
          posix_spawnattr_setpgroup(&attrs,0)==0 else{return nil}
    guard let terminalPath=canonicalPath(root.path),let cliPath=canonicalPath(cli.path) else{return nil}
    let program="/usr/bin/sandbox-exec"
    let arguments: [String] = [program,"-p",offlinePolicy,"/usr/bin/script","-q","/dev/null","/bin/zsh","-f","-i"]
    let environment: [String] = ["PATH="+(cliPath as NSString).deletingLastPathComponent+":/usr/bin:/bin:/usr/sbin:/sbin",
             "HOME="+terminalPath,"ZDOTDIR="+terminalPath,"PARADISE_HOME="+(terminalPath as NSString).deletingLastPathComponent,
             "TERM=dumb","LANG=en_US.UTF-8","SHELL=/bin/zsh"]
    // Keep owned C strings valid for the whole posix_spawn call; withCString
    // only borrows the Swift UTF-8 pointer long enough for strdup to copy it.
    var argv: [UnsafeMutablePointer<CChar>?] = arguments.map { value in value.withCString { strdup($0) } }
    var env: [UnsafeMutablePointer<CChar>?] = environment.map { value in value.withCString { strdup($0) } }
    defer{for p in argv{free(p)};for p in env{free(p)}}
    guard argv.allSatisfy({$0 != nil}),env.allSatisfy({$0 != nil}) else{return nil}
    argv.append(nil);env.append(nil)
    var child:pid_t=0
    let result=argv.withUnsafeMutableBufferPointer{a in env.withUnsafeMutableBufferPointer{e in
        program.withCString{posix_spawn(&child,$0,&actions,&attrs,a.baseAddress!,e.baseAddress!)}
    }}
    guard result==0,child>0 else{return nil}
    keep=true
    return child
}
final class TerminalPanel:NSObject,NSWindowDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:900,height:650),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    let root:URL,cli:URL
    private var cwd:URL
    private var pid:pid_t=0,master:Int32 = -1
    var shellStopped:Bool { pid==0 && master<0 }
    var idleWithoutPolling:Bool { shellStopped && timer==nil }
    var stoppedPresentationReady:Bool{sessionState.stringValue=="Stopped · no shell running" && !input.isEnabled && !sendButton.isEnabled && startButton.isEnabled && output.isSelectable && !output.isEditable}
    private var timer:Timer?
    private var outputFilter=EscapeFilter()
    private var terminationSignal:DispatchSourceSignal?
    private var terminateWhenStopped=false
    private var stopAt:Date?,drainUntil:Date?,dirty=false
    private var buffer=Data()
    private let output=NSTextView(),input=NSTextField()
    private let status=NSTextField(wrappingLabelWithString:"Shell stopped · no process is running.")
    private let sessionState=NSTextField(labelWithString:"Stopped")
    private let directory=NSTextField(wrappingLabelWithString:"")
    private let startButton=NSButton(title:"Start Shell",target:nil,action:nil)
    private let stopButton=NSButton(title:"Stop Shell",target:nil,action:nil)
    private let folderButton=NSButton(title:"Choose Folder…",target:nil,action:nil)
    private let sendButton=NSButton(title:"Run",target:nil,action:nil)
    private let interruptButton=NSButton(title:"Interrupt (Ctrl-C)",target:nil,action:nil)
    init(root:URL,cli:URL){
        self.root=root;self.cli=cli;self.cwd=root;super.init()
        window.title="Sanguine Terminal";window.delegate=self;window.contentMinSize=NSSize(width:680,height:620);window.backgroundColor=ParadiseTheme.background
        let heading=NSTextField(labelWithString:"Terminal");heading.font = .systemFont(ofSize:ParadiseTheme.headingSize,weight:.semibold);heading.textColor=ParadiseTheme.heading
        let info=NSTextField(wrappingLabelWithString:"This is your local shell. Network access is blocked, but commands can change files you can access or start detached processes. No transcript is saved. Full-screen apps and password entry aren't supported.")
        info.font = .systemFont(ofSize:ParadiseTheme.bodySize);info.textColor=ParadiseTheme.secondary
        sessionState.font = .systemFont(ofSize:ParadiseTheme.titleSize,weight:.semibold);sessionState.textColor=ParadiseTheme.text;sessionState.setAccessibilityLabel("Shell session state")
        directory.font = .systemFont(ofSize:ParadiseTheme.bodySize);directory.textColor=ParadiseTheme.secondary;directory.isSelectable=true;directory.cell?.lineBreakMode = .byCharWrapping;directory.setAccessibilityLabel("Selected working folder")
        status.font = .systemFont(ofSize:ParadiseTheme.bodySize);status.textColor=ParadiseTheme.text;status.setAccessibilityLabel("Terminal action status")
        let clear=NSButton(title:"Clear output",target:self,action:#selector(clearOutput))
        for (button,action) in [(startButton,#selector(start)),(stopButton,#selector(stop)),(folderButton,#selector(chooseFolder)),(sendButton,#selector(sendLine)),(interruptButton,#selector(interrupt)),(clear,#selector(clearOutput))]{
            button.target=self;button.action=action;button.setAccessibilityLabel(button.title);button.heightAnchor.constraint(greaterThanOrEqualToConstant:ParadiseTheme.minControl).isActive=true
        }
        input.placeholderString="Type a command, then press Return";input.target=self;input.action=#selector(sendLine);input.setAccessibilityLabel("Terminal command")
        output.isEditable=false;output.isSelectable=true;output.font = .monospacedSystemFont(ofSize:13,weight:.regular)
        output.textColor=ParadiseTheme.text
        output.backgroundColor=ParadiseTheme.surface
        output.textContainerInset=NSSize(width:14,height:12);output.isVerticallyResizable=true;output.isHorizontallyResizable=false
        output.autoresizingMask=[.width];output.textContainer?.widthTracksTextView=true;output.setAccessibilityLabel("Terminal output")
        let scroll=NSScrollView();scroll.hasVerticalScroller=true;scroll.documentView=output;scroll.borderType = .bezelBorder
        let actions=NSStackView(views:[startButton,stopButton,folderButton]);actions.orientation = .horizontal;actions.spacing=ParadiseTheme.spaceSM
        let outputActions=NSStackView(views:[NSTextField(labelWithString:"Session output · not saved"),interruptButton,clear]);outputActions.orientation = .horizontal;outputActions.spacing=ParadiseTheme.spaceSM;outputActions.alignment = .centerY
        let commands=NSStackView(views:[input,sendButton]);commands.orientation = .horizontal;commands.spacing=8
        let stack=NSStackView(views:[heading,info,sessionState,directory,actions,outputActions,scroll,commands,status]);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=ParadiseTheme.spaceMD;stack.edgeInsets=NSEdgeInsets(top:20,left:20,bottom:20,right:20)
        let view=NSView();stack.translatesAutoresizingMaskIntoConstraints=false;view.addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:view.leadingAnchor),stack.trailingAnchor.constraint(equalTo:view.trailingAnchor),stack.topAnchor.constraint(equalTo:view.topAnchor),stack.bottomAnchor.constraint(equalTo:view.bottomAnchor),scroll.widthAnchor.constraint(equalTo:stack.widthAnchor,constant:-40),scroll.heightAnchor.constraint(greaterThanOrEqualToConstant:160),commands.widthAnchor.constraint(equalTo:scroll.widthAnchor),info.widthAnchor.constraint(equalTo:scroll.widthAnchor),directory.widthAnchor.constraint(equalTo:scroll.widthAnchor),status.widthAnchor.constraint(equalTo:scroll.widthAnchor)])
        window.contentView=view;window.initialFirstResponder=startButton;window.center();refreshControls()
        _=signal(SIGTERM,SIG_IGN)
        let sig=DispatchSource.makeSignalSource(signal:SIGTERM,queue:.main)
        sig.setEventHandler{[weak self] in self?.terminateGracefully()}
        terminationSignal=sig;sig.resume()
    }
    // An idle, unopened or exited shell requires no periodic work. Poll only
    // during an active explicit PTY session or its bounded output drain.
    private func startPolling(){
        guard timer==nil else{return}
        let t=Timer.scheduledTimer(withTimeInterval:0.1,repeats:true){[weak self] _ in self?.tick()}
        t.tolerance=0.025;timer=t
    }
    private func stopPolling(){timer?.invalidate();timer=nil}
    private func refreshControls(){
        let running=pid>0 && stopAt==nil && master>=0
        startButton.isEnabled=pid==0 && master<0 && !terminateWhenStopped;folderButton.isEnabled=pid==0 && master<0 && !terminateWhenStopped
        stopButton.isEnabled=pid>0 && stopAt==nil
        sendButton.isEnabled=running;input.isEnabled=running;interruptButton.isEnabled=running
        directory.stringValue="Folder: "+cwd.path
        sessionState.stringValue=running ? "Running · network blocked":pid>0 ? "Stopping shell":master>=0 ? "Finishing output":"Stopped · no shell running"
        input.placeholderString=running ? "Type a command, then press Return":"Start the shell before entering a command"
    }
    @objc private func chooseFolder(){
        guard pid==0,master<0 else{return}
        let p=NSOpenPanel();p.title="Choose working folder";p.canChooseFiles=false;p.canChooseDirectories=true;p.allowsMultipleSelection=false;p.directoryURL=cwd
        guard p.runModal() == .OK,let u=p.url else{return}
        guard let resolved=canonicalPath(u.path),let dir=canonicalDirectory(resolved,ownerOnly:false) else{status.stringValue="Couldn't open that folder. Choose another.";return}
        cwd=dir;refreshControls()
    }
    @objc private func start(){
        guard pid==0,master<0,!terminateWhenStopped else{return}
        let a=NSAlert();a.messageText="Start a local shell?";a.informativeText="Your commands run in the selected folder with your file permissions. Only run commands you trust.";let cancel=a.addButton(withTitle:"Cancel");cancel.keyEquivalent="\r";let confirm=a.addButton(withTitle:"Start");confirm.keyEquivalent=""
        guard a.runModal() == .alertSecondButtonReturn,!terminateWhenStopped else{if !terminateWhenStopped{_=window.makeFirstResponder(startButton)};return}
        guard let child=spawnTerminal(cwd:cwd,root:root,cli:cli,master:&master) else{status.stringValue="Couldn't start the offline shell. No shell was opened.";return}
        pid=child;stopAt=nil;drainUntil=nil;buffer.removeAll();outputFilter=EscapeFilter();dirty=true
        status.stringValue="Shell running. Network access is off."
        startPolling();refreshControls();window.makeFirstResponder(input)
    }
    @discardableResult private func readOutput(_ fd:Int32)->Bool{
        guard master==fd else{return false}
        var chunk=[UInt8](repeating:0,count:8192)
        let n=chunk.withUnsafeMutableBytes{Darwin.read(fd,$0.baseAddress!,8192)}
        if n>0{
            let visible=outputFilter.strip(Data(chunk.prefix(n)))
            if !visible.isEmpty{
                buffer.append(visible)
                if buffer.count>outputLimit{buffer.removeFirst(buffer.count-outputLimit)}
                dirty=true
            }
            return true
        }else if n==0 || (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR){closePTY()}
        return false
    }
    private func closePTY(){
        let fd=master;master = -1
        if fd>=0{_=Darwin.close(fd)}
        refreshControls()
    }
    private func writeBytes(_ data:Data){
        guard master>=0,pid>0,stopAt==nil else{return}
        let n=data.withUnsafeBytes{Darwin.write(master,$0.baseAddress!,data.count)}
        if n != data.count{
            status.stringValue="The shell couldn't receive the whole command. Stopping for safety."
            stop()
        }
    }
    @objc private func sendLine(){
        guard sendButton.isEnabled,pid>0,master>=0,stopAt==nil else{return}
        let line=input.stringValue
        guard !line.isEmpty,line.utf8.count<=inputLimit,!line.unicodeScalars.contains(where:{$0.properties.generalCategory == .control || $0.properties.generalCategory == .format}) else{status.stringValue="Enter one command, at most 1024 UTF-8 bytes, without control characters.";return}
        input.stringValue="";writeBytes(Data((line+"\n").utf8))
    }
    @objc private func interrupt(){writeBytes(Data([3]))}
    @objc private func clearOutput(){buffer.removeAll();dirty=false;output.string=""}
    @objc private func stop(){
        guard pid>0,stopAt==nil else{return}
        stopAt=Date();input.stringValue="";closePTY()
        // The directly spawned process is the leader of an explicitly created
        // group. Do not signal inherited groups, or reuse a reaped PID.
        _=Darwin.kill(-pid,SIGHUP)
        status.stringValue="Stopping shell…";refreshControls()
    }
    private func tick(){
        // At most 32 KiB per turn: let PTY backpressure throttle a noisy child
        // instead of continuously dispatching read events on the UI thread.
        for _ in 0..<4{if master<0 || !readOutput(master){break}}
        if dirty{dirty=false;output.string=displayText(buffer);output.scrollToEndOfDocument(nil)}
        if pid==0{
            if let until=drainUntil,master<0 || Date()>=until{drainUntil=nil;closePTY();status.stringValue="Shell stopped."}
            if master<0{stopPolling()}
            return
        }
        var state:Int32=0
        let result=waitpid(pid,&state,WNOHANG)
        if result==pid || result == -1 && errno==ECHILD{
            pid=0;stopAt=nil
            if terminateWhenStopped{finishTermination();return}
            if master>=0{drainUntil=Date().addingTimeInterval(0.5);status.stringValue="Shell exited. Finishing output…"}else{status.stringValue="Shell stopped."}
            refreshControls();if master<0{stopPolling()}
        }else if let began=stopAt{
            let age=Date().timeIntervalSince(began)
            if age>2{_=Darwin.kill(-pid,SIGKILL)}else if age>0.6{_=Darwin.kill(-pid,SIGTERM)}
        }
    }
    func windowShouldClose(_ sender:NSWindow)->Bool{
        if pid>0{terminateGracefully();status.stringValue="Stopping shell and closing…";return false}
        return true
    }
    private func terminateGracefully(){
        terminateWhenStopped=true;refreshControls()
        if pid>0{stop();return}
        finishTermination()
    }
    private func finishTermination(){
        guard pid==0 else{return}
        stopPolling();terminationSignal?.cancel();terminationSignal=nil;closePTY();NSApp.terminate(nil)
    }
    func windowWillClose(_ notification:Notification){terminateGracefully()}
}
// Opt-in native proof only: supplied scratch owner root, fixed harmless command,
// bounded capture and timeout. Never performed in the ordinary UI entry point.
private func ptySmoke(root:URL,cli:URL)->Bool {
    var fd:Int32 = -1
    guard let child=spawnTerminal(cwd:root,root:root,cli:cli,master:&fd) else{return false}
    defer{Darwin.close(fd)}
    var bytes=Data(),sent=false,state:Int32=0
    var filter=EscapeFilter()
    let deadline=Date().addingTimeInterval(8)
    let input=Data("printf 'PARADISE_PTY_SMOKE_%s\\n' OK; exit\n".utf8)
    func drain(){
        var chunk=[UInt8](repeating:0,count:4096)
        let count=chunk.withUnsafeMutableBytes{Darwin.read(fd,$0.baseAddress!,4096)}
        if count>0{bytes.append(filter.strip(Data(chunk.prefix(count))));if bytes.count>outputLimit{bytes.removeFirst(bytes.count-outputLimit)}}
    }
    while Date()<deadline{
        drain()
        if !sent,!bytes.isEmpty{
            let n=input.withUnsafeBytes{Darwin.write(fd,$0.baseAddress!,input.count)}
            if n==input.count{sent=true}else if n>=0{break}
        }
        let result=waitpid(child,&state,WNOHANG)
        if result==child{
            drain()
            let lines=displayText(bytes).split(separator:"\n")
            return sent && state==0 && lines.contains("PARADISE_PTY_SMOKE_OK")
        }
        if result == -1 && errno==ECHILD{return false}
        usleep(20000)
    }
    // Group belongs to our unreaped child only; never signal after reaping.
    _=Darwin.kill(-child,SIGKILL)
    let stopDeadline=Date().addingTimeInterval(2)
    while Date()<stopDeadline{
        let result=waitpid(child,&state,WNOHANG)
        if result==child || result == -1 && errno==ECHILD{break}
        usleep(20000)
    }
    return false
}
@main struct TerminalEntry{
static func main(){
var args=Array(CommandLine.arguments.dropFirst())
if args==["--self-test"]{
    let raw=Data("hello\u{1b}[31mworld\u{1b}[0m\u{1b}]52;c;secret\u{7}\r\nnext".utf8)
    guard displayText(raw)=="helloworld\nnext" else{exit(3)}
    var stream=EscapeFilter()
    let first=stream.strip(Data("before\u{1b}]52;c;se".utf8))
    let second=stream.strip(Data("cret\u{1b}\\after".utf8))
    guard displayText(first+second)=="beforeafter" else{exit(3)}
    print("PASS: terminal output strips control and clipboard escape sequences; no process started.")
    exit(0)
}
let smoke=args.first=="--pty-smoke"
let windowSmoke=args.first=="--window-smoke"
if smoke || windowSmoke{args.removeFirst()}
guard args.count==2 else{refusePreflight("argument-count")}
guard let root=canonicalDirectory(args[0],ownerOnly:true) else{refusePreflight("owner-terminal-directory")}
guard (args[0] as NSString).lastPathComponent=="terminal" else{refusePreflight("terminal-directory-name")}
let ownerPath=(args[0] as NSString).deletingLastPathComponent
guard canonicalDirectory(ownerPath,ownerOnly:true) != nil else{refusePreflight("owner-parent-directory")}
guard let cliPath=canonicalPath(args[1]),cliPath==args[1] else{refusePreflight("cli-path-canonical")}
let cli=URL(fileURLWithPath:cliPath)
guard canonicalPath(cli.path)==cliPath,(cliPath as NSString).lastPathComponent=="paradise" else{refusePreflight("cli-name")}
guard let programPath=canonicalPath(CommandLine.arguments[0]) else{refusePreflight("program-path-canonical")}
let binPath=(programPath as NSString).deletingLastPathComponent
guard (cliPath as NSString).deletingLastPathComponent==binPath else{refusePreflight("cli-sibling")}
guard executable(cli) else{refusePreflight("cli-regular-executable")}
if smoke{
    print("PASS: terminal canonical owner and packaged CLI preflight.")
    guard ptySmoke(root:root,cli:cli) else{exit(4)}
    print("PASS: fixed command traversed real local PTY and child was reaped.")
    exit(0)
}
let app=NSApplication.shared;app.setActivationPolicy(.regular)
let panel=TerminalPanel(root:root,cli:cli);panel.window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
if windowSmoke{
    guard panel.window.isVisible,panel.shellStopped,panel.idleWithoutPolling,panel.stoppedPresentationReady else{exit(5)}
    print("PASS: actual installed terminal window opened stopped with zero periodic polling; no shell started.")
    exit(0)
}
app.run()

}
}
