import AppKit
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    /// The interface is laid out for this size and scales with the window.
    private static let size = NSSize(width: 1240, height: 760)
    private static let background = NSColor(white: 0.02, alpha: 1)

    let library = MusicLibrary()
    let player = Player()
    private(set) var window: NSWindow!
    private(set) var webView: MainWebView!
    private(set) var bridge: Bridge!
    private var server: ResourceServer!

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = MainMenu.make()
        server = ResourceServer(library: library)
        bridge = Bridge(app: self, server: server)
        makeWebView()
        makeWindow()

        player.onEvent = { [weak self] event in self?.bridge.send(event) }
        player.embedInto(webView)
        library.onChange = { [weak self] in
            Task { @MainActor in self?.bridge.send(["event": "library"]) }
        }

        #if DEBUG
        if Harness.run(self) { return }
        #endif
        webView.load(URLRequest(url: ResourceServer.home))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        library.start()
    }

    private func makeWebView() {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(server, forURLScheme: ResourceServer.scheme)
        configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "native")
        configuration.suppressesIncrementalRendering = true

        webView = MainWebView(frame: NSRect(origin: .zero, size: Self.size), configuration: configuration)
        webView.navigationDelegate = self
        webView.underPageBackgroundColor = Self.background
        webView.registerForDraggedTypes([.fileURL])
        webView.onDrop = { [weak self] files in self?.library.add(files) }
    }

    private func makeWindow() {
        window = NSWindow(
            contentRect: webView.frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "LifeIsMusic"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.backgroundColor = Self.background
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentView = webView
        window.contentAspectRatio = Self.size
        window.contentMinSize = NSSize(width: 1122, height: 688)
        window.collectionBehavior = .fullScreenPrimary
        window.delegate = self

        if let screen = (window.screen ?? NSScreen.main)?.visibleFrame {
            let scale = min(1, (screen.width - 40) / Self.size.width, (screen.height - 40) / Self.size.height)
            window.setContentSize(NSSize(width: Self.size.width * scale, height: Self.size.height * scale))
        }
        window.center()
        if Paths.customHome == nil { window.setFrameAutosaveName("Main") }
    }

    // MARK: - Window

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { window.makeKeyAndOrderFront(nil) }
        return true
    }

    /// Own files keep playing in the background. Videos may only play while they can be seen.
    func windowWillClose(_ notification: Notification) {
        if player.isEmbedded { player.pause() }
    }

    func windowDidMiniaturize(_ notification: Notification) {
        if player.isEmbedded { player.pause() }
    }

    // MARK: - Page

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        let scheme = action.request.url?.scheme
        return scheme == ResourceServer.scheme || scheme == "about" ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: - Menu

    @objc func openSettings() { bridge.send(["event": "settings"]) }
    @objc func find() { bridge.send(["event": "find"]) }
    @objc func addMusic() { Task { await bridge.addMusic() } }
    @objc func togglePlay() { player.toggle() }
    @objc func playNext() { bridge.send(["event": "next"]) }
    @objc func playPrevious() { bridge.send(["event": "previous"]) }
}
