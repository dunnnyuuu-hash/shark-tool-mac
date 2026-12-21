import Cocoa
import WebKit
import Network

// ============================================================
//  Shark Tool 0.51 · macOS 原生壳（WKWebView 版）
//  左侧为面板（复用 Android 版的 HTML/JS），右侧为微博网页 WKWebView
// ============================================================

func jsQuote(_ s: String) -> String {
    if let d = try? JSONSerialization.data(withJSONObject: s, options: .fragmentsAllowed),
       let r = String(data: d, encoding: .utf8) {
        return r
    }
    return "\"\""
}

func jsonText(_ obj: Any) -> String {
    if obj is NSNull { return "null" }
    if let d = try? JSONSerialization.data(withJSONObject: obj, options: .fragmentsAllowed),
       let r = String(data: d, encoding: .utf8) {
        return r
    }
    return "null"
}

func allowedURL(_ url: URL?) -> Bool {
    guard let url = url else { return false }
    if url.scheme == "about" { return true }
    guard url.scheme == "https", let host = url.host?.lowercased() else { return false }
    if host == "weibo.cn" || host.hasSuffix(".weibo.cn") { return true }
    if host == "weibo.com" || host.hasSuffix(".weibo.com") { return true }
    if host == "sina.com.cn" || host.hasSuffix(".sina.com.cn") { return true }
    if host == "weixin.qq.com" || host.hasSuffix(".weixin.qq.com") { return true }
    return false
}

// ---------------- 本地 HTTP 服务（给面板提供稳定的 http://127.0.0.1 来源，localStorage 才能持久化） ----------------
final class UIServer {
    let dir: URL
    let port: UInt16
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "shark.ui.server")
    init(dir: URL, port: UInt16) { self.dir = dir; self.port = port }

    func start(onFail: @escaping () -> Void) {
        guard let p = NWEndpoint.Port(rawValue: port) else { onFail(); return }
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: NWEndpoint.Host("127.0.0.1"), port: p)
        do {
            let l = try NWListener(using: params)
            l.newConnectionHandler = { [weak self] conn in self?.handle(conn) }
            l.stateUpdateHandler = { [weak self] state in
                switch state {
                case .failed, .waiting:
                    self?.listener?.cancel()
                    self?.listener = nil
                    DispatchQueue.main.async { onFail() }
                default:
                    break
                }
            }
            self.listener = l
            l.start(queue: queue)
        } catch {
            onFail()
        }
    }

    private func handle(_ conn: NWConnection) {
        conn.start(queue: queue)
        receive(conn, data: Data())
    }

    private func receive(_ conn: NWConnection, data: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] chunk, _, isComplete, err in
            guard let self = self else { conn.cancel(); return }
            var buf = data
            if let c = chunk { buf.append(c) }
            if let range = buf.range(of: Data("\r\n\r\n".utf8)) {
                let headData = buf.subdata(in: 0..<range.lowerBound)
                let head = String(data: headData, encoding: .utf8) ?? ""
                self.respond(conn, head: head)
            } else if err != nil || isComplete || buf.count > 131072 {
                conn.cancel()
            } else {
                self.receive(conn, data: buf)
            }
        }
    }

    private func respond(_ conn: NWConnection, head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let parts = (lines.first ?? "").split(separator: " ")
        var path = parts.count > 1 ? String(parts[1]) : "/"
        if let q = path.firstIndex(of: "?") { path = String(path[..<q]) }
        if let h = path.firstIndex(of: "#") { path = String(path[..<h]) }
        if path == "/" { path = "/index.html" }
        path = path.removingPercentEncoding ?? path
        let name = (path as NSString).lastPathComponent.replacingOccurrences(of: "..", with: "")
        var status = "200 OK"
        var body = Data()
        var mime = "application/octet-stream"
        let f = dir.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: f.path), let d = try? Data(contentsOf: f) {
            body = d
            mime = UIServer.mimeFor(name)
        } else {
            status = "404 Not Found"
            body = Data("not found".utf8)
            mime = "text/plain; charset=utf-8"
        }
        let hdr = "HTTP/1.1 \(status)\r\nContent-Type: \(mime)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        var out = Data(hdr.utf8)
        out.append(body)
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }

    static func mimeFor(_ n: String) -> String {
        switch (n as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "js": return "application/javascript; charset=utf-8"
        case "png": return "image/png"
        case "svg": return "image/svg+xml"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }
}

// ---------------- AppDelegate ----------------
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    let DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15"
    let BASE_PORT: UInt16 = 47913
    let PANEL_WIDTH: CGFloat = 384

    var window: NSWindow!
    var container: NSView!
    var uiView: WKWebView!
    var webView: WKWebView!
    var overlayBar: NSView!
    var barAddr: NSTextField!
    var barPause: NSButton!
    var barEnd: NSButton!
    var statusBar: NSView!
    var statusLabel: NSTextField!
    var addrBar: NSView!
    var addrLabel: NSTextField!

    var webShown = false
    var group = false
    var paused = false
    var currentSlot = ""
    var pageZoom: CGFloat = 1.0
    var lastWebURL = ""
    var server: UIServer?
    var portTry: UInt16 = 0

    var dataDir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent("SharkTool", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        startUIServer()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // ---------- 菜单 ----------
    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 Shark Tool", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏 Shark Tool", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "退出 Shark Tool", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        NSApp.mainMenu = main
    }

    // ---------- 窗口 ----------
    func buildWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1150, height: 860)
        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Shark Tool"
        window.minSize = NSSize(width: 850, height: 650)
        window.tabbingMode = .disallowed
        window.delegate = self
        window.center()
        container = NSView(frame: NSRect(origin: .zero, size: rect.size))
        container.autoresizingMask = [.width, .height]
        window.contentView = container

        // 面板 WKWebView
        let ucfg = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        ucc.add(self, name: "native")
        let shim = "window.__PLATFORM = 'mac'; window.Android = { call: function(method, args, id) { try { window.webkit.messageHandlers.native.postMessage({ id: id, method: method, args: args || '[]' }); } catch (e) {} } };"
        ucc.addUserScript(WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucfg.userContentController = ucc
        uiView = WKWebView(frame: .zero, configuration: ucfg)
        uiView.uiDelegate = self
        container.addSubview(uiView)

        // 微博网页 WKWebView
        let wcfg = WKWebViewConfiguration()
        wcfg.websiteDataStore = .default()
        wcfg.preferences.javaScriptCanOpenWindowsAutomatically = true
        webView = WKWebView(frame: .zero, configuration: wcfg)
        webView.customUserAgent = DESKTOP_UA
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        container.addSubview(webView)

        // 右侧顶部：状态条 + 地址条（Windows 版同款）
        statusBar = NSView(frame: .zero)
        statusBar.wantsLayer = true
        statusBar.layer?.backgroundColor = NSColor(calibratedRed: 0.855, green: 0.937, blue: 1.0, alpha: 1).cgColor
        statusLabel = NSTextField(labelWithString: "")
        statusLabel.font = NSFont.systemFont(ofSize: 13)
        statusLabel.textColor = NSColor(calibratedRed: 0.09, green: 0.22, blue: 0.36, alpha: 1)
        statusLabel.lineBreakMode = .byTruncatingTail
        statusBar.addSubview(statusLabel)
        container.addSubview(statusBar)

        addrBar = NSView(frame: .zero)
        addrBar.wantsLayer = true
        addrBar.layer?.backgroundColor = NSColor.white.cgColor
        addrLabel = NSTextField(labelWithString: "正在加载独立会话…")
        addrLabel.font = NSFont.systemFont(ofSize: 12.5)
        addrLabel.textColor = NSColor(calibratedRed: 0.09, green: 0.22, blue: 0.36, alpha: 1)
        addrLabel.lineBreakMode = .byTruncatingTail
        addrBar.addSubview(addrLabel)
        container.addSubview(addrBar)

        buildOverlayBar()
        layout()
        window.makeKeyAndOrderFront(nil)
    }

    func buildOverlayBar() {
        overlayBar = NSView(frame: .zero)
        overlayBar.wantsLayer = true
        overlayBar.layer?.backgroundColor = NSColor(calibratedRed: 0.855, green: 0.937, blue: 1.0, alpha: 1).cgColor

        let back = NSButton(title: "‹ 面板", target: self, action: #selector(backClicked))
        back.bezelStyle = .rounded
        back.frame = NSRect(x: 8, y: 6, width: 70, height: 28)
        overlayBar.addSubview(back)

        barAddr = NSTextField(labelWithString: "微博网页")
        barAddr.font = NSFont.systemFont(ofSize: 12)
        barAddr.textColor = NSColor(calibratedRed: 0.09, green: 0.22, blue: 0.36, alpha: 1)
        barAddr.lineBreakMode = .byTruncatingMiddle
        overlayBar.addSubview(barAddr)

        barPause = NSButton(title: "暂停后续", target: self, action: #selector(pauseClicked))
        barPause.bezelStyle = .rounded
        barPause.isHidden = true
        overlayBar.addSubview(barPause)

        barEnd = NSButton(title: "结束本组", target: self, action: #selector(endClicked))
        barEnd.bezelStyle = .rounded
        barEnd.isHidden = true
        overlayBar.addSubview(barEnd)
    }

    func layout() {
        guard container != nil, uiView != nil, webView != nil, statusBar != nil, addrBar != nil, overlayBar != nil else { return }
        let b = container.bounds
        let W = b.width
        let H = b.height
        if webShown {
            uiView.frame = NSRect(x: 0, y: 0, width: PANEL_WIDTH, height: H)
            webView.frame = NSRect(x: 0, y: 0, width: W, height: H)
            statusBar.isHidden = true
            addrBar.isHidden = true
            overlayBar.frame = NSRect(x: 0, y: H - 40, width: W, height: 40)
            container.addSubview(overlayBar, positioned: .above, relativeTo: webView)
            // 工具条内控件排布
            var right: CGFloat = W - 8
            if group {
                barEnd.isHidden = false
                barEnd.frame = NSRect(x: right - 84, y: 6, width: 84, height: 28)
                right -= 90
                barPause.isHidden = false
                barPause.title = paused ? "继续" : "暂停后续"
                barPause.frame = NSRect(x: right - 84, y: 6, width: 84, height: 28)
                right -= 90
            } else {
                barEnd.isHidden = true
                barPause.isHidden = true
            }
            barAddr.frame = NSRect(x: 84, y: 11, width: max(60, right - 92), height: 18)
        } else {
            uiView.frame = NSRect(x: 0, y: 0, width: PANEL_WIDTH, height: H)
            if overlayBar.superview != nil { overlayBar.removeFromSuperview() }
            statusBar.isHidden = false
            addrBar.isHidden = false
            let rightW = max(100, W - PANEL_WIDTH)
            let statusH: CGFloat = 32
            let addrH: CGFloat = 28
            statusBar.frame = NSRect(x: PANEL_WIDTH, y: H - statusH, width: rightW, height: statusH)
            statusLabel.frame = NSRect(x: 12, y: 7, width: rightW - 24, height: 18)
            addrBar.frame = NSRect(x: PANEL_WIDTH, y: H - statusH - addrH, width: rightW, height: addrH)
            addrLabel.frame = NSRect(x: 12, y: 5, width: rightW - 24, height: 18)
            webView.frame = NSRect(x: PANEL_WIDTH, y: 0, width: rightW, height: max(100, H - statusH - addrH))
        }
    }

    func windowDidResize(_ notification: Notification) {
        layout()
    }

    func applyWebZoom() {
        // pageZoom 是 macOS 11 才有的；10.14/10.15 上不缩放（保持 100%）
        if #available(macOS 11.0, *) {
            webView.pageZoom = pageZoom
        }
    }

    func currentWebZoom() -> CGFloat {
        if #available(macOS 11.0, *) {
            return webView.pageZoom
        }
        return pageZoom
    }

    func setWebShown(_ show: Bool) {
        webShown = show
        layout()
        if show {
            applyWebZoom()
        }
        notifyUi("window.__onWebShown && window.__onWebShown(\(show ? "true" : "false"))")
    }

    @objc func backClicked() { setWebShown(false) }
    @objc func pauseClicked() { notifyUi("window.__pauseToggle && window.__pauseToggle()") }
    @objc func endClicked() { notifyUi("window.__endGroup && window.__endGroup()") }

    // ---------- 面板本地服务 ----------
    func startUIServer() {
        guard let res = Bundle.main.resourceURL else { return }
        let uiDir = res.appendingPathComponent("ui", isDirectory: true)
        portTry = portTry == 0 ? BASE_PORT : portTry + 1
        if portTry > BASE_PORT + 9 {
            let a = NSAlert()
            a.messageText = "面板启动失败"
            a.informativeText = "本地端口被占用，请重启电脑后再试。"
            a.runModal()
            return
        }
        let s = UIServer(dir: uiDir, port: portTry)
        server = s
        s.start { [weak self] in
            DispatchQueue.main.async { self?.startUIServer() }
        }
        // 稍微延迟再加载，给 listener 一点就绪时间
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            guard let self = self, self.portTry == s.port else { return }
            if let u = URL(string: "http://127.0.0.1:\(s.port)/index.html") {
                self.uiView.load(URLRequest(url: u))
            }
        }
    }

    // ---------- 与面板 JS 的桥 ----------
    func notifyUi(_ js: String) {
        DispatchQueue.main.async { [weak self] in
            self?.uiView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func respond(_ id: Int, _ payloadJson: String) {
        let js = "window.__native && window.__native(\(id), \(jsQuote(payloadJson)))"
        notifyUi(js)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let method = body["method"] as? String else { return }
        let argsStr = (body["args"] as? String) ?? "[]"
        var args: [Any] = []
        if let d = argsStr.data(using: .utf8), let arr = try? JSONSerialization.jsonObject(with: d) as? [Any] {
            args = arr
        }
        DispatchQueue.main.async { [weak self] in
            self?.handle(id, method, args)
        }
    }

    func handle(_ id: Int, _ method: String, _ args: [Any]) {
        switch method {
        case "url":
            let u = webView.url?.absoluteString ?? lastWebURL
            respond(id, jsQuote(u))
        case "nav":
            let u = (args.first as? String) ?? ""
            if let url = URL(string: u), allowedURL(url) {
                webView.load(URLRequest(url: url))
            }
            respond(id, jsQuote(""))
        case "js":
            let code = (args.first as? String) ?? ""
            webView.evaluateJavaScript(code) { [weak self] result, err in
                if err != nil || result == nil {
                    self?.respond(id, "null")
                } else if let r = result {
                    self?.respond(id, jsonText(r))
                } else {
                    self?.respond(id, "null")
                }
            }
        case "show":
            let b = (args.first as? Bool) ?? true
            setWebShown(b)
            respond(id, jsQuote(""))
        case "setZoom":
            let z = (args.first as? Double) ?? 1.0
            pageZoom = CGFloat(max(0.5, min(1.5, z)))
            applyWebZoom()
            respond(id, jsQuote(""))
        case "info":
            let scale = window?.backingScaleFactor ?? 2.0
            let dict: [String: Any] = ["densityDpi": Int(96.0 * Double(scale)), "zoom": Double(currentWebZoom())]
            respond(id, jsonText(dict))
        case "profileSwitch":
            let slot = (args.first as? String) ?? ""
            saveCookies(currentSlot) { [weak self] in
                guard let self = self else { return }
                if slot == self.currentSlot {
                    self.respond(id, jsQuote(""))
                    return
                }
                self.clearCookies { [weak self] in
                    guard let self = self else { return }
                    self.currentSlot = slot
                    self.restoreCookies(slot) { [weak self] in
                        self?.respond(id, jsQuote(""))
                    }
                }
            }
        case "profileClear":
            let slot = (args.first as? String) ?? ""
            try? FileManager.default.removeItem(at: cookieFile(slot))
            if slot == currentSlot {
                clearCookies { [weak self] in self?.respond(id, jsQuote("")) }
            } else {
                respond(id, jsQuote(""))
            }
        case "clearCookies":
            removeAllCookieFiles()
            currentSlot = ""
            clearCookies { [weak self] in self?.respond(id, jsQuote("")) }
        case "runState":
            group = (args.first as? Bool) ?? false
            paused = (args.count > 1 ? (args[1] as? Bool) : false) ?? false
            layout()
            respond(id, jsQuote(""))
        case "status":
            let t = (args.first as? String) ?? ""
            statusLabel.stringValue = t
            barAddr.stringValue = t
            respond(id, jsQuote(""))
        case "addr":
            let t = (args.first as? String) ?? ""
            let show = t.isEmpty ? "微博网页" : t
            addrLabel.stringValue = show
            barAddr.stringValue = show
            respond(id, jsQuote(""))
        default:
            respond(id, jsQuote(""))
        }
    }

    // ---------- Cookie 存档（按账号独立，存到 Application Support） ----------
    func cookieFile(_ slot: String) -> URL {
        dataDir.appendingPathComponent("cookies_\(slot).json")
    }

    func saveCookies(_ slot: String, done: @escaping () -> Void) {
        if slot.isEmpty { done(); return }
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { done(); return }
            var out: [[String: Any]] = []
            for c in cookies {
                let d = c.domain.lowercased()
                if !(d.contains("weibo") || d.contains("sina")) { continue }
                var o: [String: Any] = ["name": c.name, "value": c.value, "domain": c.domain, "path": c.path, "secure": c.isSecure, "httpOnly": c.isHTTPOnly]
                if let e = c.expiresDate { o["expires"] = e.timeIntervalSince1970 }
                out.append(o)
            }
            if let data = try? JSONSerialization.data(withJSONObject: out, options: []),
               let text = String(data: data, encoding: .utf8) {
                try? text.write(to: self.cookieFile(slot), atomically: true, encoding: .utf8)
            }
            done()
        }
    }

    func restoreCookies(_ slot: String, done: @escaping () -> Void) {
        guard let text = try? String(contentsOf: cookieFile(slot), encoding: .utf8),
              let data = text.data(using: .utf8),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              !arr.isEmpty else { done(); return }
        let store = webView.configuration.websiteDataStore.httpCookieStore
        let group = DispatchGroup()
        for o in arr {
            guard let name = o["name"] as? String, let value = o["value"] as? String,
                  let domain = o["domain"] as? String, let path = o["path"] as? String else { continue }
            var props: [HTTPCookiePropertyKey: Any] = [
                .name: name, .value: value, .domain: domain, .path: path
            ]
            if (o["secure"] as? Bool) == true { props[.secure] = "TRUE" }
            if (o["httpOnly"] as? Bool) == true { props[HTTPCookiePropertyKey("HttpOnly")] = "TRUE" }
            if let exp = o["expires"] as? Double { props[.expires] = Date(timeIntervalSince1970: exp) }
            if let c = HTTPCookie(properties: props) {
                group.enter()
                store.setCookie(c) { group.leave() }
            }
        }
        group.notify(queue: .main) { done() }
    }

    func clearCookies(_ done: @escaping () -> Void) {
        let store = webView.configuration.websiteDataStore
        store.removeData(ofTypes: [WKWebsiteDataTypeCookies], modifiedSince: .distantPast) { done() }
    }

    func removeAllCookieFiles() {
        if let files = try? FileManager.default.contentsOfDirectory(at: dataDir, includingPropertiesForKeys: nil) {
            for f in files where f.lastPathComponent.hasPrefix("cookies_") {
                try? FileManager.default.removeItem(at: f)
            }
        }
    }

    // ---------- 微博网页导航 ----------
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = navigationAction.request.url
        if webView === self.webView {
            if allowedURL(u) {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
            }
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === self.webView, let u = webView.url?.absoluteString {
            lastWebURL = u
            notifyUi("window.__onWebUrl && window.__onWebUrl(\(jsQuote(u)))")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === self.webView {
            let u = webView.url?.absoluteString ?? ""
            lastWebURL = u
            notifyUi("window.__onWebUrl && window.__onWebUrl(\(jsQuote(u)))")
            if webShown { applyWebZoom() }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === self.webView, let u = webView.url?.absoluteString {
            if u != lastWebURL {
                lastWebURL = u
                notifyUi("window.__onWebUrl && window.__onWebUrl(\(jsQuote(u)))")
            }
        }
    }

    // 右键/中键 target=_blank 在新窗口打开：改为在当前网页里加载
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if webView === self.webView, let u = navigationAction.request.url, allowedURL(u) {
            webView.load(URLRequest(url: u))
        }
        return nil
    }

    // 网页 alert / confirm 弹窗
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "确定")
        a.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "确定")
        a.addButton(withTitle: "取消")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
}

// ---------------- 启动 ----------------
let app = NSApplication.shared
let appDelegate = AppDelegate()
app.delegate = appDelegate
app.setActivationPolicy(.regular)
app.run()
