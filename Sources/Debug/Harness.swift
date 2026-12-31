#if DEBUG
import AppKit
import WebKit

/// Runs a file with JavaScript against the real app without sound and without coming to the front:
///
///     LIFEISMUSIC_HOME=/tmp/test LIFEISMUSIC_SCRIPT=check.js LifeIsMusic.app/Contents/MacOS/LifeIsMusic
///
/// The parts of the file are separated by "//---". A part "//shot <path>" saves a picture of the window.
@MainActor
enum Harness {
    static func run(_ app: AppDelegate) -> Bool {
        let environment = ProcessInfo.processInfo.environment
        guard Paths.customHome != nil, let path = environment["LIFEISMUSIC_SCRIPT"],
              let script = try? String(contentsOfFile: path, encoding: .utf8)
        else { return false }

        setlinebuf(stdout)
        Player.isMuted = true
        // Otherwise WebKit stops drawing in a window that is behind others.
        let selector = Selector(("_setWindowOcclusionDetectionEnabled:"))
        if app.webView.responds(to: selector) { app.webView.perform(selector, with: nil) }
        app.webView.load(URLRequest(url: ResourceServer.home))
        app.window.orderBack(nil)
        app.library.start()
        Task {
            await waitForPage(in: app)
            for part in script.components(separatedBy: "\n//---\n") { await run(part, in: app) }
            exit(0)
        }
        return true
    }

    private static func waitForPage(in app: AppDelegate) async {
        for _ in 0..<100 {
            let type = try? await app.webView.evaluateJavaScript("typeof window.onNative")
            if type as? String == "function" { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
        print("The page did not start")
    }

    private static func run(_ part: String, in app: AppDelegate) async {
        if part.hasPrefix("//shot ") {
            let path = part.prefix { !$0.isNewline }.dropFirst(7)
            await takePicture(of: app).map { save($0, to: String(path)) }
            return
        }
        do {
            let result = try await app.webView.callAsyncJavaScript(part, contentWorld: .page)
            print(result ?? "nil")
        } catch {
            print("ERROR", (error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)
        }
    }

    private static func takePicture(of app: AppDelegate) async -> NSImage? {
        guard let page = try? await app.webView.takeSnapshot(configuration: nil) else { return nil }
        let video = [app.player.youtube, app.player.soundcloud].compactMap(\.webView).first { !$0.isHidden }
        guard let video, let videoPicture = try? await video.takeSnapshot(configuration: nil) else { return page }
        let bounds = app.webView.bounds
        var frame = video.frame
        if app.webView.isFlipped { frame.origin.y = bounds.height - frame.maxY }
        return NSImage(size: page.size, flipped: false) { rect in
            page.draw(in: rect)
            videoPicture.draw(in: frame)
            return true
        }
    }

    private static func save(_ image: NSImage, to path: String) {
        guard let data = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: data) else { return }
        let isPng = path.hasSuffix(".png")
        let file = bitmap.representation(
            using: isPng ? .png : .jpeg, properties: isPng ? [:] : [.compressionFactor: 0.88])
        try? file?.write(to: URL(fileURLWithPath: path))
    }
}
#endif
