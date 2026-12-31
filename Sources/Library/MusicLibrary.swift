import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// Songs from the folders the user has added. New and changed files are noticed by themselves.
final class MusicLibrary: @unchecked Sendable {
    struct Contents: Codable {
        var folders: [String]
        var tracks: [Track]
    }

    private static let extensions: Set = ["flac", "m4a", "mp3", "wav", "aiff", "aif", "aac", "alac", "caf"]
    private static let coverFiles = ["cover.jpg", "folder.jpg", "cover.png", "Cover.jpg", "Folder.jpg"]

    var onChange: (@Sendable () -> Void)?

    private let file = Paths.data.appending(path: "library.json")
    private let queue = DispatchQueue(label: "library") // guards the two properties below
    private var folders: [String]
    private var tracks: [String: Track] = [:]
    private var stream: FSEventStreamRef?

    init() {
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode(Contents.self, from: data) {
            folders = saved.folders
            tracks = Dictionary(saved.tracks.map { ($0.id, $0) }) { $1 }
        } else {
            folders = Paths.customHome == nil ? [URL.musicDirectory.path] : []
        }
    }

    func start() {
        watchFolders()
        scan()
    }

    func track(_ id: String) -> Track? {
        queue.sync { tracks[id] }
    }

    func contents() -> Contents {
        queue.sync {
            let sorted = tracks.values.sorted {
                ($0.artist, $0.album, $0.number, $0.title) < ($1.artist, $1.album, $1.number, $1.title)
            }
            return Contents(folders: folders, tracks: sorted)
        }
    }

    func add(_ urls: [URL]) {
        queue.sync {
            for path in urls.map(\.path) where !folders.contains(where: { path == $0 || path.hasPrefix($0 + "/") }) {
                folders.append(path)
            }
        }
        start()
    }

    func remove(_ folder: String) {
        queue.sync { folders.removeAll { $0 == folder } }
        start()
    }

    // MARK: - Scanning

    private func scan() {
        Task.detached(priority: .utility) { [self] in
            let (folders, known) = queue.sync { (self.folders, tracks) }
            var found: [String: Track] = [:]
            var hasChanged = false
            for (path, modified) in folders.flatMap(Self.songs) {
                let id = Track.id(for: path)
                if let track = known[id], track.modified == modified {
                    found[id] = track
                } else if let track = await Track(path: path, modified: modified) {
                    found[id] = track
                    hasChanged = true
                }
            }
            hasChanged = hasChanged || found.count != known.count

            queue.sync {
                tracks = found
                let contents = Contents(folders: self.folders, tracks: Array(found.values))
                try? JSONEncoder().encode(contents).write(to: file, options: .atomic)
            }
            if hasChanged || self.folders != folders { onChange?() }
        }
    }

    private static func songs(in path: String) -> [(path: String, modified: Double)] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .contentModificationDateKey]
        let root = URL(fileURLWithPath: path)
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isFolder) else { return [] }
        let files = isFolder.boolValue
            ? FileManager.default.enumerator(
                at: root, includingPropertiesForKeys: Array(keys),
                options: [.skipsHiddenFiles, .skipsPackageDescendants])?.compactMap { $0 as? URL } ?? []
            : [root]
        return files.compactMap { url in
            guard extensions.contains(url.pathExtension.lowercased()),
                  let values = try? url.resourceValues(forKeys: keys), values.isRegularFile == true
            else { return nil }
            return (url.path, values.contentModificationDate?.timeIntervalSince1970 ?? 0)
        }
    }

    private func watchFolders() {
        if let stream {
            FSEventStreamStop(stream)
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
        }
        stream = nil
        let folders = queue.sync { self.folders }
        guard !folders.isEmpty else { return }

        var context = FSEventStreamContext(
            version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil,
            copyDescription: nil)
        let callback: FSEventStreamCallback = { _, info, _, _, _, _ in
            Unmanaged<MusicLibrary>.fromOpaque(info!).takeUnretainedValue().scan()
        }
        stream = FSEventStreamCreate(
            nil, callback, &context, folders as CFArray, FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 2, 0)
        guard let stream else { return }
        FSEventStreamSetDispatchQueue(stream, .global(qos: .utility))
        FSEventStreamStart(stream)
    }

    // MARK: - Covers

    /// A small JPEG of the cover. Only these are cached, never the original pictures.
    func cover(of id: String, size: Int) async -> Data? {
        guard let track = track(id) else { return nil }
        let cached = Paths.covers.appending(path: "\(id)-\(size)-\(Int(track.modified)).jpg")
        if let data = try? Data(contentsOf: cached) { return data }

        guard let original = await originalCover(of: URL(fileURLWithPath: track.path)),
              let small = Self.jpeg(from: original, size: size)
        else { return nil }
        try? small.write(to: cached)
        return small
    }

    private func originalCover(of song: URL) async -> Data? {
        if song.pathExtension.lowercased() == "flac" {
            if let picture = FlacFile(song, withPicture: true)?.picture { return picture }
        } else {
            let metadata = try? await AVURLAsset(url: song).load(.commonMetadata)
            let artwork = metadata?.first { $0.commonKey == .commonKeyArtwork }
            if let data = try? await artwork?.load(.dataValue) { return data }
        }
        let folder = song.deletingLastPathComponent()
        return Self.coverFiles.lazy.compactMap { try? Data(contentsOf: folder.appending(path: $0)) }.first
    }

    private static func jpeg(from data: Data, size: Int) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: size,
        ]
        let result = NSMutableData()
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let destination = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(
            destination, image, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? result as Data : nil
    }
}
