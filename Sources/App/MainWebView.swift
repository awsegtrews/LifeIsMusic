import WebKit

/// The web view with the interface. Files and folders can be dropped onto it.
@MainActor
final class MainWebView: WKWebView {
    var onDrop: ([URL]) -> Void = { _ in }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    private func files(in info: NSDraggingInfo) -> [URL] {
        let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        return info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: options) as? [URL] ?? []
    }

    override func draggingEntered(_ info: NSDraggingInfo) -> NSDragOperation {
        files(in: info).isEmpty ? [] : .copy
    }

    override func draggingUpdated(_ info: NSDraggingInfo) -> NSDragOperation {
        files(in: info).isEmpty ? [] : .copy
    }

    override func performDragOperation(_ info: NSDraggingInfo) -> Bool {
        let files = files(in: info)
        guard !files.isEmpty else { return false }
        onDrop(files)
        return true
    }
}
