// QA-only AppKit spatial preview. Not bundled, not a production route or authority.
import AppKit
import Darwin

private enum SpatialError: Error { case selection, input, header, count, length, coordinate, changed }
private let maxInput = 32 * 1024 * 1024
private let maxPoints = 250_000
private let maxDimension = 2048
private let headerPrefix = "ply\nformat binary_little_endian 1.0\nelement vertex "
private let headerSuffix = "\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n"
private struct Point: Sendable { let x: Float; let y: Float; let z: Float; let r: UInt8; let g: UInt8; let b: UInt8 }
private struct Scene: Sendable {
    let records: Data; let count: Int; let center: SIMD3<Double>; let span: Double
    func point(_ i: Int) -> Point {
        let o = i * 15
        return Point(x: number(records,o), y: number(records,o+4), z: number(records,o+8), r: records[o+12], g: records[o+13], b: records[o+14])
    }
}
private func number(_ d: Data, _ p: Int) -> Float {
    Float(bitPattern: UInt32(d[p]) | UInt32(d[p+1]) << 8 | UInt32(d[p+2]) << 16 | UInt32(d[p+3]) << 24)
}
private func parse(_ data: Data) throws -> Scene {
    guard !data.isEmpty, data.count <= maxInput else { throw SpatialError.input }
    let marker = Data("end_header\n".utf8)
    guard let range = data.prefix(1024).range(of: marker), let header = String(data: data.prefix(range.upperBound), encoding: .ascii),
          header.hasPrefix(headerPrefix), header.hasSuffix(headerSuffix) else { throw SpatialError.header }
    let digits = header.dropFirst(headerPrefix.count).dropLast(headerSuffix.count)
    guard (1...6).contains(digits.count), digits.first != "0", digits.utf8.allSatisfy({$0 >= 48 && $0 <= 57}), let count = Int(digits) else { throw SpatialError.count }
    let start = range.upperBound
    guard (1...maxPoints).contains(count), start + count * 15 == data.count else { throw SpatialError.length }
    var low = SIMD3<Double>(repeating: .infinity), high = SIMD3<Double>(repeating: -.infinity)
    for i in 0..<count { for axis in 0..<3 { let n = Double(number(data,start+i*15+axis*4)); guard n.isFinite && abs(n) <= 1e6 else { throw SpatialError.coordinate }; low[axis] = min(low[axis],n); high[axis] = max(high[axis],n) } }
    let widths = high-low
    return Scene(records:Data(data[start...]),count:count,center:(high+low)/2,span:max(1e-6,max(widths.x,max(widths.y,widths.z))))
}
// Walk the selected absolute path from an anchored directory descriptor. No
// symlink components, no special files, no URL fetching. O_NONBLOCK avoids FIFO hangs.
private func readSelected(_ url: URL) throws -> Scene {
    guard url.isFileURL, url.pathExtension.lowercased() == "ply", url.path.hasPrefix("/") else { throw SpatialError.selection }
    let parts = url.path.dropFirst().split(separator:"/",omittingEmptySubsequences:false).map(String.init)
    guard !parts.isEmpty, parts.allSatisfy({!$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\0")}) else { throw SpatialError.selection }
    var dir = Darwin.open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    guard dir >= 0 else { throw SpatialError.selection }; defer { Darwin.close(dir) }
    for part in parts.dropLast() { let next = Darwin.openat(dir, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC); guard next >= 0 else { throw SpatialError.selection }; Darwin.close(dir); dir = next }
    let fd = Darwin.openat(dir, parts[parts.count-1], O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { throw SpatialError.selection }; defer { Darwin.close(fd) }
    var before = stat(); guard fstat(fd,&before) == 0, (before.st_mode & mode_t(S_IFMT)) == mode_t(S_IFREG), before.st_size > 0, before.st_size <= Int64(maxInput) else { throw SpatialError.input }
    var data = Data(count:Int(before.st_size)); let n = data.count
    try data.withUnsafeMutableBytes { raw in
        guard let base = raw.baseAddress else { throw SpatialError.input }; var offset = 0
        while offset < n { let got = Darwin.read(fd,base.advanced(by:offset),n-offset); if got < 0 && errno == EINTR { continue }; guard got > 0 else { throw SpatialError.changed }; offset += got }
    }
    var extra: UInt8 = 0, after = stat()
    guard Darwin.read(fd,&extra,1) == 0, fstat(fd,&after) == 0, before.st_size == after.st_size, before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec, before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec, before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec, before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec else { throw SpatialError.changed }
    return try parse(data)
}
private final class Preview: NSView {
    var scene: Scene? { didSet { needsDisplay = true } }
    var yaw = 0.0, pitch = 0.0, zoom = 1.0, panX = 0.0, panY = 0.0
    var moving = false
    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { true }
    override func draw(_ rect: NSRect) {
        NSColor.black.setFill(); NSRectFill(bounds); guard let s = scene, bounds.width > 0, bounds.height > 0 else { return }
        let w = max(1,Int(min(CGFloat(maxDimension),bounds.width))), h = max(1,Int(min(CGFloat(maxDimension),bounds.height)))
        guard let image = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:w,pixelsHigh:h,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,colorSpaceName:.deviceRGB,bytesPerRow:w*4,bitsPerPixel:32), let pixels=image.bitmapData else { return }
        var depth=Array(repeating:-Float.infinity,count:w*h)
        pixels.initialize(repeating:0,count:w*h*4); for i in 0..<w*h { pixels[i*4+3]=255 }
        let cy=cos(yaw),sy=sin(yaw),cp=cos(pitch),sp=sin(pitch),scale=Double(min(w,h))*0.7*zoom/s.span
        let step=moving ? max(1,(s.count+19_999)/20_000) : 1
        for i in stride(from:0,to:s.count,by:step) {
            let p=s.point(i), dx=Double(p.x)-s.center.x,dy=Double(p.y)-s.center.y,dz=Double(p.z)-s.center.z
            let x=cy*dx+sy*dz,z = -sy*dx+cy*dz,y=cp*dy-sp*z,d=Float(sp*dy+cp*z)
            let u=Int((Double(w)/2+panX*Double(w)/2+scale*x).rounded()),v=Int((Double(h)/2+panY*Double(h)/2-scale*y).rounded())
            if u<0 || v<0 || u>=w || v>=h { continue }; let j=v*w+u
            if d<depth[j] { continue };depth[j]=d; pixels[j*4]=p.r;pixels[j*4+1]=p.g;pixels[j*4+2]=p.b
        }
        image.draw(in:bounds)
    }
    override func mouseDown(with event:NSEvent) { window?.makeFirstResponder(self); moving=true }
    override func mouseDragged(with event:NSEvent) {
        if event.modifierFlags.contains(.shift) { panX=max(-1,min(1,panX+Double(event.deltaX)/200));panY=max(-1,min(1,panY+Double(event.deltaY)/200)) }
        else { yaw=(yaw+Double(event.deltaX)*0.01).remainder(dividingBy:2*Double.pi);pitch=max(-Double.pi/2,min(Double.pi/2,pitch+Double(event.deltaY)*0.01)) }; needsDisplay=true
    }
    override func mouseUp(with event:NSEvent) { moving=false; needsDisplay=true }
    override func scrollWheel(with event:NSEvent) { zoom=max(0.25,min(4,zoom*exp(Double(event.scrollingDeltaY)*0.01)));needsDisplay=true }
    override func keyDown(with event:NSEvent) {
        switch event.keyCode { case 123:yaw-=0.1;case 124:yaw+=0.1;case 125:pitch=max(-Double.pi/2,pitch-0.1);case 126:pitch=min(Double.pi/2,pitch+0.1);case 49:yaw=0;pitch=0;zoom=1;panX=0;panY=0;default:super.keyDown(with:event);return };yaw=yaw.remainder(dividingBy:2*Double.pi);needsDisplay=true
    }
}
private final class QA: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let view=Preview(frame:NSRect(x:0,y:0,width:640,height:480)); var window:NSWindow?
    func applicationDidFinishLaunching(_ notification:Notification) {
        let w=NSWindow(contentRect:view.frame,styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false);w.title="Paradise spatial preview (QA)";w.delegate=self;w.contentView=view;w.center();w.makeKeyAndOrderFront(nil);window=w
        let picker=NSOpenPanel();picker.canChooseDirectories=false;picker.allowsMultipleSelection=false;picker.allowedFileTypes=["ply"]
        picker.beginSheetModal(for:w){ [weak self] result in
            guard let self=self, result == .OK, let url=picker.url else { return }
            // One selected import, away from AppKit; never requests another file.
            DispatchQueue.global(qos:.userInitiated).async { let scene=try? readSelected(url);DispatchQueue.main.async { [weak self] in guard let self=self,self.window?.isVisible==true else { return };self.view.scene=scene;self.window?.title=scene==nil ? "Unsupported or invalid point cloud" : "Paradise spatial preview (QA)" } }
        }
    }
    func windowWillClose(_ notification:Notification) { view.scene=nil;window=nil;NSApp.terminate(nil) }
}
private func selfTest() throws {
    let h=Data((headerPrefix+"1"+headerSuffix).utf8)
    var data=h; data.append(contentsOf:[0,0,128,63,0,0,0,0,0,0,128,191,255,2,3])
    let scene=try parse(data); let p=scene.point(0)
    guard scene.count==1,p.x==1,p.y==0,p.z == -1,p.r==255,p.g==2,p.b==3 else { throw SpatialError.coordinate }
    var bad=data;bad.append(0);guard (try? parse(bad))==nil else { throw SpatialError.length }
    bad=data;bad[h.count+2]=128;bad[h.count+3]=127;guard (try? parse(bad))==nil else { throw SpatialError.coordinate }
    print("native strict point parser self-test passed")
}
@main private struct Entry { static func main() {
    let args=Array(CommandLine.arguments.dropFirst());if args==["--self-test"] { do { try selfTest();return } catch { exit(1) } };guard args.isEmpty else { exit(2) }
    let app=NSApplication.shared;let delegate=QA();app.delegate=delegate;app.setActivationPolicy(.regular);app.activate(ignoringOtherApps:true);app.run();withExtendedLifetime(delegate){} } }
