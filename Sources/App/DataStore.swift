import Foundation

/// Small JSON files the interface keeps between launches. Everything about single songs
/// (keys that start with "song-") can be made again, so it lives in the caches.
enum DataStore {
    private static let cacheLimit = 75 << 20 // bytes in each folder

    static func read(_ key: String) throws -> String? {
        try? String(contentsOf: file(for: key), encoding: .utf8)
    }

    static func write(_ key: String, _ value: String) throws {
        try value.write(to: file(for: key), atomically: true, encoding: .utf8)
        if key.hasPrefix("song-") {
            Task.detached(priority: .background) { trimCaches() }
        }
    }

    static func delete(_ key: String) throws {
        try? FileManager.default.removeItem(at: file(for: key))
    }

    private static func file(for key: String) throws -> URL {
        guard key.range(of: "^[A-Za-z0-9_-]{1,80}$", options: .regularExpression) != nil else {
            throw CocoaError(.fileNoSuchFile)
        }
        let folder = key.hasPrefix("song-") ? Paths.songs : Paths.data
        return folder.appending(path: key + ".json")
    }

    /// Removes the oldest files when a cache folder gets too large.
    private static func trimCaches() {
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
        for folder in [Paths.songs, Paths.covers] {
            let urls = try? FileManager.default.contentsOfDirectory(
                at: folder, includingPropertiesForKeys: Array(keys))
            let files = (urls ?? []).compactMap { url -> (url: URL, size: Int, date: Date)? in
                guard let values = try? url.resourceValues(forKeys: keys) else { return nil }
                return (url, values.fileSize ?? 0, values.contentModificationDate ?? .distantPast)
            }
            var total = files.reduce(0) { $0 + $1.size }
            for file in files.sorted(by: { $0.date < $1.date }) where total > cacheLimit {
                try? FileManager.default.removeItem(at: file.url)
                total -= file.size
            }
        }
    }
}
