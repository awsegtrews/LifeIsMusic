import Foundation

enum Paths {
    /// Set LIFEISMUSIC_HOME to run a second copy with its own library and settings.
    static let customHome = ProcessInfo.processInfo.environment["LIFEISMUSIC_HOME"]
        .map { URL(fileURLWithPath: $0, isDirectory: true) }

    static let data = folder(
        customHome?.appending(path: "Data") ?? URL.applicationSupportDirectory.appending(path: "LifeIsMusic"))
    static let caches = folder(
        customHome?.appending(path: "Caches") ?? URL.cachesDirectory.appending(path: "LifeIsMusic"))

    static let songs = folder(caches.appending(path: "Songs"))
    static let covers = folder(caches.appending(path: "Covers"))
    static let network = folder(caches.appending(path: "Network"))

    private static func folder(_ url: URL) -> URL {
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}
