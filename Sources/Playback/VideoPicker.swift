import WebKit

/// YouTube search over the window. The user clicks the right video once and the app remembers it.
@MainActor
final class VideoPicker: NSObject, WKNavigationDelegate {
    private static let headerHeight: CGFloat = 52

    private let box = NSView()
    private let webView: WKWebView
    private var completion: ((String?) -> Void)?
    private var addressObserver: NSKeyValueObservation?

    init(over view: NSView, query: String, completion: @escaping (String?) -> Void) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: .zero, configuration: configuration)
        self.completion = completion
        super.init()

        layOut(over: view)
        webView.navigationDelegate = self
        webView.setAllMediaPlaybackSuspended(true)
        addressObserver = webView.observe(\.url) { [weak self] webView, _ in
            Task { @MainActor in self?.check(webView.url) }
        }
        var search = URLComponents(string: "https://www.youtube.com/results")!
        search.queryItems = [URLQueryItem(name: "search_query", value: query)]
        webView.load(URLRequest(url: search.url!))
    }

    private func layOut(over view: NSView) {
        box.wantsLayer = true
        box.layer?.backgroundColor = NSColor(white: 0.07, alpha: 1).cgColor
        box.frame = view.bounds
        box.autoresizingMask = [.width, .height]

        let title = NSTextField(
            labelWithString: localized("Click the video with this song. LifeIsMusic will remember it."))
        title.font = .systemFont(ofSize: 14, weight: .medium)
        title.textColor = .white
        let cancel = NSButton(title: localized("Cancel"), target: self, action: #selector(cancel))
        cancel.keyEquivalent = "\u{1b}"

        for subview in [webView, title, cancel] {
            subview.translatesAutoresizingMaskIntoConstraints = false
            box.addSubview(subview)
        }
        let middle = box.topAnchor.anchorWithOffset(to: title.centerYAnchor)
        NSLayoutConstraint.activate([
            middle.constraint(equalToConstant: Self.headerHeight / 2),
            title.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 96), // window buttons
            cancel.centerYAnchor.constraint(equalTo: title.centerYAnchor),
            cancel.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -16),
            webView.topAnchor.constraint(equalTo: box.topAnchor, constant: Self.headerHeight),
            webView.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: box.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: box.trailingAnchor),
        ])
        view.addSubview(box)
    }

    private func check(_ url: URL?) {
        guard let url, url.host?.hasSuffix("youtube.com") == true, url.path == "/watch" else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        guard let video = items?.first(where: { $0.name == "v" })?.value, video.count == 11 else { return }
        close(with: video)
    }

    @objc private func cancel() {
        close(with: nil)
    }

    func close(with video: String?) {
        guard let completion else { return }
        self.completion = nil
        addressObserver = nil
        webView.stopLoading()
        webView.loadHTMLString("", baseURL: nil)
        box.removeFromSuperview()
        completion(video)
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        if action.targetFrame?.isMainFrame == true { check(action.request.url) }
        return completion == nil ? .cancel : .allow
    }
}
