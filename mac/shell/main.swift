// Özkaya PDKS — Mac pencere programı.
// Paketin içindeki veri sunucusunu (ozkaya-pdks-sunucu, .NET) başlatır ve arayüzü WebKit ile gösterir.
// Pencere kapanınca program ve sunucu tamamen kapanır; arka planda çalışmaz.
import Cocoa
import WebKit
import UniformTypeIdentifiers

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var port = 0
    var key = ""
    var dataDir = ""
    var printer: WKWebView?
    var printDelegate: PrintLoader?
    var quitting = false
    var restarts = 0

    static let bg = NSColor(srgbRed: 251/255, green: 247/255, blue: 243/255, alpha: 1)

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Personel Takibi"
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .aqua)
        window.backgroundColor = AppDelegate.bg
        window.minSize = NSSize(width: 900, height: 600)
        window.delegate = self
        window.setFrameAutosaveName("AnaPencere")
        if !window.setFrameUsingName("AnaPencere") { window.center() }

        let cfg = WKWebViewConfiguration()
        let uc = WKUserContentController()
        uc.add(self, name: "host")
        // Windows sürümündeki chrome.webview köprüsünün aynısı: arayüz kodu değişmeden çalışır
        let shim = """
        (function(){ var ls=[]; window.chrome = window.chrome || {};
          window.chrome.webview = { postMessage: function(m){ window.webkit.messageHandlers.host.postMessage(m); },
            addEventListener: function(t,f){ if(t==='message') ls.push(f); } };
          window.__hostReply = function(m){ ls.forEach(function(f){ try{ f({data:m}); }catch(e){} }); };
          document.documentElement.classList.add('mac'); })();
        """
        uc.addUserScript(WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // Pencere başlığının altında kalmasın diye içerik üstten boşluk alır
        let css = "html.mac .side{padding-top:40px!important} html.mac main{padding-top:44px} @media (max-width:760px){html.mac .side{padding-top:30px!important}}"
        uc.addUserScript(WKUserScript(source: "var s=document.createElement('style');s.textContent=\(jsString(css));document.documentElement.appendChild(s);", injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        cfg.userContentController = uc
        web = WKWebView(frame: window.contentView!.bounds, configuration: cfg)
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        window.contentView?.addSubview(web)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        web.loadHTMLString("<html style='background:#fbf7f3;color:#8b7868;font:14px -apple-system;display:grid;place-items:center;height:100%'><body>Açılıyor…</body></html>", baseURL: nil)
        startServer()
    }

    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Personel Takibi Hakkında", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Gizle", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Çıkış", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Düzen")
        edit.addItem(withTitle: "Geri al", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Yinele", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Kes", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Yapıştır", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Tümünü seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        let winItem = NSMenuItem(); main.addItem(winItem)
        let win = NSMenu(title: "Pencere")
        win.addItem(withTitle: "Küçült", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Kapat", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = win
        NSApp.mainMenu = main
    }

    // MARK: veri sunucusu
    func startServer() {
        #if arch(arm64)
        let arch = "arm64"
        #else
        let arch = "x64"
        #endif
        guard let res = Bundle.main.resourcePath else { return fail("Program paketi bozuk.") }
        let exe = res + "/sunucu-\(arch)/ozkaya-pdks-sunucu"
        let p = Process()
        p.executableURL = URL(fileURLWithPath: exe)
        p.currentDirectoryURL = URL(fileURLWithPath: res + "/sunucu-\(arch)")
        p.arguments = ["--parent", String(ProcessInfo.processInfo.processIdentifier)]
        let out = Pipe()
        p.standardOutput = out; p.standardInput = FileHandle.nullDevice
        // Sunucunun hata çıktısı: ~/Library/Application Support/OzkayaPDKS/sunucu-hata.log
        let logDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/OzkayaPDKS")
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        let errURL = logDir.appendingPathComponent("sunucu-hata.log")
        if !FileManager.default.fileExists(atPath: errURL.path) { FileManager.default.createFile(atPath: errURL.path, contents: nil) }
        if let eh = try? FileHandle(forWritingTo: errURL) { eh.seekToEndOfFile(); p.standardError = eh } else { p.standardError = FileHandle.nullDevice }
        var buf = ""
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            buf += String(decoding: d, as: UTF8.self)
            while let r = buf.range(of: "\n") {
                let line = String(buf[..<r.lowerBound]); buf.removeSubrange(..<r.upperBound)
                DispatchQueue.main.async { self?.serverLine(line) }
            }
        }
        p.terminationHandler = { [weak self] pr in
            DispatchQueue.main.async {
                guard let self = self, !self.quitting else { return }
                if self.port == 0 && self.restarts >= 3 { self.fail("Veri sunucusu başlatılamadı (kod \(pr.terminationStatus)).") ; return }
                // Beklenmedik kapanış: sunucuyu yeniden başlat, sayfa yeni adresle yeniden yüklenir
                self.restarts += 1
                self.port = 0
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.startServer() }
            }
        }
        do { try p.run(); server = p } catch { fail("Veri sunucusu başlatılamadı: \(error.localizedDescription)") }
    }

    func serverLine(_ line: String) {
        if line.hasPrefix("PORT=") { port = Int(line.dropFirst(5)) ?? 0 }
        else if line.hasPrefix("KEY=") { key = String(line.dropFirst(4)) }
        else if line.hasPrefix("DATA=") {
            dataDir = String(line.dropFirst(5))
            if port > 0, let u = URL(string: "http://127.0.0.1:\(port)/#today") { web.load(URLRequest(url: u)) }
        } else if line.hasPrefix("HATA=") { fail(String(line.dropFirst(5))) }
    }

    func fail(_ msg: String) {
        quitting = true
        let a = NSAlert(); a.messageText = "Personel Takibi"; a.informativeText = msg; a.alertStyle = .critical
        a.runModal(); NSApp.terminate(nil)
    }

    func stopServer() {
        quitting = true
        if let s = server, s.isRunning { s.terminate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ n: Notification) { quitting = true; stopServer() }

    // MARK: arayüzden gelen istekler
    func reply(_ obj: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__hostReply(\(s))", completionHandler: nil)
    }

    func hostOp(_ body: [String: Any], _ done: @escaping ([String: Any]) -> Void) {
        guard let u = URL(string: "http://127.0.0.1:\(port)/api/host") else { return done(["ok": false]) }
        var r = URLRequest(url: u); r.httpMethod = "POST"; r.timeoutInterval = 600
        r.setValue(key, forHTTPHeaderField: "X-Host-Key")
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: r) { d, _, e in
            var o: [String: Any] = ["ok": false, "error": e?.localizedDescription ?? "Yanıt yok"]
            if let d = d, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { o = j }
            DispatchQueue.main.async { done(o) }
        }.resume()
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let type = m["type"] as? String else { return }
        switch type {
        case "backup":
            let kind = (m["kind"] as? String) ?? "month"
            hostOp(["op": "backupName", "kind": kind]) { info in
                let p = NSSavePanel()
                p.title = "Yedeği kaydet"
                p.message = (info["title"] as? String) ?? ""
                p.nameFieldStringValue = (info["name"] as? String) ?? "Ozkaya-PDKS-Yedek.zip"
                p.allowedContentTypes = [.zip]
                p.canCreateDirectories = true
                p.beginSheetModal(for: self.window) { r in
                    guard r == .OK, let url = p.url else { return self.reply(["type": "backup", "ok": false, "cancel": true]) }
                    self.hostOp(["op": "backup", "kind": kind, "path": url.path]) { o in var o = o; o["type"] = "backup"; self.reply(o) }
                }
            }
        case "restore":
            let p = NSOpenPanel()
            p.title = "Geri yüklenecek yedeği seçin"
            p.allowedContentTypes = [.zip]
            p.allowsMultipleSelection = false
            p.beginSheetModal(for: window) { r in
                guard r == .OK, let url = p.url else { return self.reply(["type": "restore", "ok": false, "cancel": true]) }
                self.hostOp(["op": "restore", "path": url.path]) { o in var o = o; o["type"] = "restore"; self.reply(o) }
            }
        case "openData":
            if !dataDir.isEmpty { NSWorkspace.shared.open(URL(fileURLWithPath: dataDir)) }
        case "update":
            hostOp(["op": "update"]) { o in
                guard (o["ok"] as? Bool) == true, let app = o["app"] as? String else {
                    var e = o; e["type"] = "update"; e["ok"] = false; return self.reply(e)
                }
                self.reply(["type": "update", "ok": true])
                self.installUpdate(from: app)
            }
        case "saveFile":
            let p = NSSavePanel()
            p.nameFieldStringValue = (m["name"] as? String) ?? "dosya.csv"
            p.canCreateDirectories = true
            p.beginSheetModal(for: window) { r in
                guard r == .OK, let url = p.url else { return }
                try? ((m["content"] as? String) ?? "").write(to: url, atomically: true, encoding: .utf8)
            }
        case "print":
            printHTML((m["html"] as? String) ?? "", title: (m["title"] as? String) ?? "Rapor")
        case "theme":
            let dark = (m["dark"] as? Bool) ?? false
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            window.backgroundColor = dark ? NSColor(srgbRed: 10/255, green: 8/255, blue: 7/255, alpha: 1) : AppDelegate.bg
        default: break
        }
    }

    // Yeni sürümü yerine koyar: bu program kapanınca eski paketin yerine yenisini kopyalar ve açar
    func installUpdate(from newApp: String) {
        let dest = Bundle.main.bundlePath
        let pid = ProcessInfo.processInfo.processIdentifier
        let script = """
        while kill -0 \(pid) 2>/dev/null; do sleep 0.3; done
        D=\(shq(dest)); N=\(shq(newApp))
        rm -rf "$D.eski"
        if mv "$D" "$D.eski" && /usr/bin/ditto "$N" "$D"; then rm -rf "$D.eski"; else rm -rf "$D"; mv "$D.eski" "$D"; fi
        /usr/bin/xattr -dr com.apple.quarantine "$D" 2>/dev/null
        /usr/bin/open "$D"
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", script]
        try? p.run()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
    }

    // MARK: yazdırma / PDF
    func printHTML(_ html: String, title: String) {
        let pv = WKWebView(frame: NSRect(x: 0, y: 0, width: 794, height: 1123))
        let d = PrintLoader { [weak self] v in self?.runPrint(v, title: title) }
        pv.navigationDelegate = d
        printer = pv; printDelegate = d
        pv.loadHTMLString(html, baseURL: URL(string: "http://127.0.0.1:\(port)/"))
    }

    func runPrint(_ v: WKWebView, title: String) {
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.paperSize = NSSize(width: 595.28, height: 841.89)
        info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
        info.horizontalPagination = .fit; info.verticalPagination = .automatic
        info.jobDisposition = .spool
        let op = v.printOperation(with: info)
        op.jobTitle = title
        op.showsPrintPanel = true; op.showsProgressPanel = true
        op.view?.frame = v.bounds
        op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    // Yeni pencere açma isteklerini engelle
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.runModal(); completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "Tamam"); a.addButton(withTitle: "Vazgeç")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
}

final class PrintLoader: NSObject, WKNavigationDelegate {
    let done: (WKWebView) -> Void
    init(_ done: @escaping (WKWebView) -> Void) { self.done = done }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Logo gibi görsellerin yüklenmesi için kısa bekleme
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.done(webView) }
    }
}

func jsString(_ s: String) -> String {
    let d = try! JSONSerialization.data(withJSONObject: [s]); let a = String(data: d, encoding: .utf8)!
    return String(a.dropFirst().dropLast())
}
func shq(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
