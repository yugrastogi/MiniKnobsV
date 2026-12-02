import AppKit
import CoreImage
import Darwin

final class StudioApp: NSObject, NSApplicationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var process: Process?
    var log: FileHandle?
    var logURL: URL?
    var timer: Timer?
    var polling = false
    var exiting = false
    var port = 3000
    var address = ""
    let status = NSTextField(labelWithString: "Starting MIDI bridge…")
    let detail = NSTextField(wrappingLabelWithString: "Preparing your connection")
    let addressField = NSTextField(labelWithString: "")
    let qr = NSImageView()
    let ink = NSColor(srgbRed: 0.12, green: 0.14, blue: 0.10, alpha: 1)
    let dim = NSColor(srgbRed: 0.32, green: 0.36, blue: 0.27, alpha: 1)

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let raw = ProcessInfo.processInfo.environment["PORT"], let p = Int(raw), (1...65535).contains(p) { port = p }
        address = "http://\(lanAddress()):\(port)"
        makeMenu()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 710, height: 510), styleMask: [.titled,.closable,.miniaturizable], backing: .buffered, defer: false)
        window.title = "MiniKnobsV"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = NSColor(srgbRed: 0.79, green: 0.79, blue: 0.74, alpha: 1)
        window.appearance = NSAppearance(named: .aqua)
        window.delegate = self; window.isReleasedWhenClosed = false; window.center()
        buildUI()
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        startBridge()
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.poll() }
        poll()
    }
    func label(_ text: String, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ size: CGFloat = 12, _ strong: Bool = false) {
        let l = NSTextField(wrappingLabelWithString: text)
        l.frame = NSRect(x:x,y:y,width:w,height:h); l.font = .systemFont(ofSize:size,weight:strong ? .medium : .regular)
        l.textColor = strong ? ink : dim; window.contentView!.addSubview(l)
    }
    @discardableResult func button(_ title: String, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ action: Selector) -> NSButton {
        let b = NSButton(title:title,target:self,action:action)
        b.frame = NSRect(x:x,y:y,width:width,height:38); b.bezelStyle = .rounded
        b.font = .systemFont(ofSize:12,weight:.medium); window.contentView!.addSubview(b); return b
    }
    func buildUI() {
        let logo = NSImageView(frame:NSRect(x:28,y:389,width:76,height:76))
        logo.image = NSImage(contentsOf:Bundle.main.resourceURL!.appendingPathComponent("app/public/icons/logo.png"));logo.imageScaling = .scaleProportionallyUpOrDown
        window.contentView!.addSubview(logo)
        label("MiniKnobsV",118,424,430,35,29,true)
        label("WIRELESS INSTRUMENT CONTROLLER",120,401,430,18,10)
        label("Your studio. Within reach.",30,348,630,30,23,true)
        let card = NSView(frame:NSRect(x:28,y:222,width:435,height:110));card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(srgbRed:0.19,green:0.22,blue:0.16,alpha:1).cgColor;card.layer?.cornerRadius = 5
        card.layer?.borderColor = ink.cgColor;card.layer?.borderWidth = 2
        window.contentView!.addSubview(card)
        status.frame = NSRect(x:16,y:72,width:403,height:23);status.font = .systemFont(ofSize:14,weight:.medium);status.textColor = .white;card.addSubview(status)
        detail.frame = NSRect(x:16,y:36,width:403,height:32);detail.font = .systemFont(ofSize:11);detail.textColor = NSColor(white:0.8,alpha:1);card.addSubview(detail)
        addressField.frame = NSRect(x:16,y:10,width:403,height:22);addressField.font = .monospacedSystemFont(ofSize:14,weight:.regular)
        addressField.textColor = NSColor(srgbRed:0.88,green:0.71,blue:0.40,alpha:1);addressField.isSelectable = true;addressField.stringValue = address;card.addSubview(addressField)
        qr.frame = NSRect(x:505,y:215,width:160,height:160);qr.imageScaling = .scaleProportionallyUpOrDown;window.contentView!.addSubview(qr);updateQR()
        label("SCAN WITH YOUR PHONE",500,195,185,18,9,true)
        button("Copy address",26,173,130,#selector(copyAddress));button("Open controller",164,173,150,#selector(openController));button("View log",322,173,110,#selector(openLog))
        label("01   OPEN THE PHONE APP",30,133,330,20,10,true)
        label("Keep both devices on the same Wi-Fi. Android finds this computer automatically; iPhone can scan the code.",30,84,325,47)
        label("02   ENABLE MIDI IN YOUR DAW",385,133,300,20,10,true)
        label("Enable MiniKnobsV as a MIDI input. Match your track and phone channels, then use MIDI Learn.",385,84,295,47)
        label("Minimize keeps the MIDI bridge running.",30,34,390,20,11)
        button("Minimize",446,23,110,#selector(minimize));button("Quit",570,23,110,#selector(quit))
    }
    func makeMenu() {
        let bar = NSMenu(), item = NSMenuItem(), menu = NSMenu()
        let mini = NSMenuItem(title:"Minimize",action:#selector(minimize),keyEquivalent:"m");mini.target = self
        let quit = NSMenuItem(title:"Quit MiniKnobsV",action:#selector(quit),keyEquivalent:"q");quit.target = self
        menu.addItem(mini);menu.addItem(.separator());menu.addItem(quit);item.submenu = menu;bar.addItem(item);NSApp.mainMenu = bar
    }
    func startBridge() {
        do {
            let support = try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("MiniKnobsV")
            try FileManager.default.createDirectory(at:support,withIntermediateDirectories:true)
            let file = support.appendingPathComponent("log.txt");logURL = file
            FileManager.default.createFile(atPath:file.path,contents:nil);log = try FileHandle(forWritingTo:file)
            let p = Process();p.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("node")
            p.currentDirectoryURL = Bundle.main.resourceURL!.appendingPathComponent("app");p.arguments = ["server.js"]
            var env = ProcessInfo.processInfo.environment;env["PK_DATA_DIR"] = support.path;env["PORT"] = String(port);p.environment = env
            p.standardOutput = log;p.standardError = log;process = p;try p.run()
        } catch { status.stringValue = "Couldn't start the MIDI bridge";detail.stringValue = error.localizedDescription }
    }
    func poll() {
        guard !polling, !exiting else { return };polling = true
        var req = URLRequest(url:URL(string:"http://127.0.0.1:\(port)/__miniknobsv")!);req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with:req) { [weak self] data,_,_ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] }
            DispatchQueue.main.async {
                guard let self = self, !self.exiting else { return };self.polling = false
                guard let value = json, value["app"] as? String == "MiniKnobsV" else {
                    self.status.stringValue = self.process?.isRunning == true ? "Starting the connection…" : "Bridge stopped · check the log"
                    self.detail.stringValue = "If the port is busy, close the other bridge and reopen this app.";return
                }
                let live = value["live"] as? Bool ?? false, clients = value["clients"] as? Int ?? 0
                self.status.stringValue = live ? (clients > 0 ? "Connected · \(clients) controller\(clients == 1 ? "" : "s")" : "Ready for your phone") : "Preview mode · MIDI unavailable"
                self.detail.stringValue = live ? ((value["feedback"] as? Bool ?? false) ? "MIDI output and feedback are ready." : "MIDI output is ready. Feedback is not connected.") : "Check the log for MIDI setup details."
                if self.process?.isRunning != true { self.detail.stringValue += " Using an existing bridge; Quit closes this window only." }
                let address = "http://\(self.lanAddress()):\(self.port)"
                if address != self.address { self.address = address;self.addressField.stringValue = address;self.updateQR() }
            }
        }.resume()
    }
    func updateQR() {
        guard let f = CIFilter(name:"CIQRCodeGenerator") else { return }
        f.setValue(Data(address.utf8),forKey:"inputMessage");f.setValue("M",forKey:"inputCorrectionLevel")
        guard let output = f.outputImage else { return }
        let rep = NSCIImageRep(ciImage:output.transformed(by:CGAffineTransform(scaleX:8,y:8)))
        let raw = NSImage(size:rep.size);raw.addRepresentation(rep)
        let framed = NSImage(size:NSSize(width:rep.size.width+64,height:rep.size.height+64))
        framed.lockFocus();NSColor.white.setFill();NSRect(origin:.zero,size:framed.size).fill();NSGraphicsContext.current?.imageInterpolation = .none
        raw.draw(at:NSPoint(x:32,y:32),from:.zero,operation:.sourceOver,fraction:1);framed.unlockFocus();qr.image = framed
    }
    func lanAddress() -> String {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return "miniknobsv.local" };defer { freeifaddrs(list) }
        var results: [(String,String)] = [];var p: UnsafeMutablePointer<ifaddrs>? = first
        while let item = p {
            let r = item.pointee
            if let a = r.ifa_addr, a.pointee.sa_family == UInt8(AF_INET), (r.ifa_flags & UInt32(IFF_UP)) != 0, (r.ifa_flags & UInt32(IFF_LOOPBACK)) == 0 {
                let name = String(cString:r.ifa_name);var host = [CChar](repeating:0,count:Int(NI_MAXHOST))
                if name.hasPrefix("en"), getnameinfo(a,socklen_t(a.pointee.sa_len),&host,socklen_t(host.count),nil,0,NI_NUMERICHOST) == 0 { results.append((name,String(cString:host))) }
            };p = r.ifa_next
        };return results.sorted { $0.0 < $1.0 }.first?.1 ?? "miniknobsv.local"
    }
    @objc func copyAddress() { NSPasteboard.general.clearContents();NSPasteboard.general.setString(address,forType:.string) }
    @objc func openController() { if let url = URL(string:address) { NSWorkspace.shared.open(url) } }
    @objc func openLog() { if let url = logURL { NSWorkspace.shared.open(url) } }
    @objc func minimize() { window.miniaturize(nil) }
    @objc func quit() { NSApp.terminate(nil) }
    func windowShouldClose(_ sender: NSWindow) -> Bool { sender.miniaturize(nil);return false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { window.deminiaturize(nil);window.makeKeyAndOrderFront(nil);return true }
    func applicationWillTerminate(_ notification: Notification) { exiting = true;timer?.invalidate();if let p = process,p.isRunning { p.terminate();p.waitUntilExit() };try? log?.close() }
}
let app = NSApplication.shared
let delegate = StudioApp()
app.delegate = delegate
app.run()
