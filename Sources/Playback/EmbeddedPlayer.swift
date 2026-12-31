import WebKit

/// The official web player of YouTube or SoundCloud in a view of its own above the interface.
/// The pages are in web/embed.
@MainActor
final class EmbeddedPlayer: NSObject {
    enum Service: String {
        case youtube, soundcloud

        var idPattern: String { self == .youtube ? "^[A-Za-z0-9_-]{11}$" : "^[0-9]{1,16}$" }
    }

    private struct Request {
        let id: String
        var time: Double
        let play: Bool
    }

    /// YouTube wants to know which app shows the video, so the page needs an address.
    private static let origin = URL(string: "https://lifeismusic.local/")!

    var onEvent: ([String: Any]) -> Void = { _ in }
    weak var container: NSView?
    private(set) var webView: WKWebView?
    private(set) var isPlaying = false

    /// SoundCloud may play without its player on screen.
    var isHidden = false {
        didSet { updateVisibility() }
    }
    var frame = CGRect(x: 0, y: 0, width: 320, height: 200) {
        didSet { webView?.frame = frame }
    }

    private let service: Service
    private var isReady = false
    private var isLoaded = false
    private var pending: Request?

    init(_ service: Service) {
        self.service = service
        super.init()
    }

    // MARK: - Controls

    func load(_ id: String, at time: Double, play: Bool) {
        guard isValid(id) else { return }
        pending = Request(id: id, time: time, play: play)
        isLoaded = true
        if webView == nil { open() } else if isReady { loadPending() }
        updateVisibility()
    }

    func play() { call("play()") }
    func pause() { call("pause()") }
    func unmute() { call("unmute()") }

    func seek(to time: Double) {
        if pending != nil { pending?.time = time } else { call("seek(\(time))") }
    }

    func stop() {
        isPlaying = false
        isLoaded = false
        pending = nil
        call("stop()")
        updateVisibility()
    }

    /// Frees the memory of the page.
    func close() {
        guard let webView else { return }
        stop()
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
        webView.removeFromSuperview()
        self.webView = nil
        isReady = false
    }

    private func isValid(_ id: String) -> Bool {
        id.range(of: service.idPattern, options: .regularExpression) != nil
    }

    private func call(_ command: String) {
        guard isReady else { return }
        webView?.evaluateJavaScript("embed.\(command); 0")
    }

    private func loadPending() {
        guard let request = pending else { return }
        pending = nil
        call("load('\(request.id)', \(request.time), \(request.play))")
    }

    private func updateVisibility() {
        webView?.isHidden = isHidden || !isLoaded
    }

    // MARK: - Page

    private func open() {
        let configuration = WKWebViewConfiguration()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "embed")
        if Player.isMuted {
            configuration.userContentController.addUserScript(WKUserScript(
                source: "window.startMuted = true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        let view = WKWebView(frame: frame, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.wantsLayer = true
        view.layer?.cornerRadius = 6
        view.layer?.masksToBounds = true
        view.setAccessibilityLabel(localized(service == .youtube ? "YouTube video" : "SoundCloud player"))
        container?.addSubview(view)
        webView = view

        let page = Bundle.main.url(
            forResource: service.rawValue, withExtension: "html", subdirectory: "web/embed")
        guard let html = page.flatMap({ try? String(contentsOf: $0, encoding: .utf8) }) else { return }
        view.loadHTMLString(html, baseURL: Self.origin)
    }

    /// Reads the public likes of a profile in a hidden page that is closed afterwards.
    func likes(of user: String) async throws -> String? {
        guard service == .soundcloud, isValid(user) else { return nil }
        let reader = EmbeddedPlayer(service)
        reader.container = container
        reader.open()
        reader.webView?.frame = CGRect(x: 0, y: 0, width: 400, height: 300)
        reader.updateVisibility()
        defer { reader.close() }

        for _ in 0..<60 where !reader.isReady { try await Task.sleep(for: .milliseconds(200)) }
        guard reader.isReady else { throw UserFacingError(localized("SoundCloud didn’t answer")) }
        return try await reader.webView?.callAsyncJavaScript(
            "return await readLikes(user)", arguments: ["user": user], contentWorld: .page) as? String
    }
}

extension EmbeddedPlayer: WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let event = message.body as? [String: Any], let name = event["event"] as? String else { return }
        switch name {
        case "pageReady":
            isReady = true
            loadPending()
        case "time":
            isPlaying = event["active"] as? Bool ?? false
            onEvent(event)
        default:
            onEvent(event)
        }
    }

    /// Links in the player open in the browser.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, let url = action.request.url,
              url.host != Self.origin.host, url.scheme != "about"
        else { return .allow }
        if action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
        return .cancel
    }
}
