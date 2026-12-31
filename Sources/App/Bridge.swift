import AppKit
import WebKit

/// Commands the interface can send to the app. See web/js/bridge.js for the other side.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    struct Arguments {
        let values: [String: Any]

        func string(_ key: String) -> String { values[key] as? String ?? "" }
        func strings(_ key: String) -> [String] { values[key] as? [String] ?? [] }
        func number(_ key: String) -> Double { (values[key] as? NSNumber)?.doubleValue ?? 0 }
        func bool(_ key: String) -> Bool { (values[key] as? NSNumber)?.boolValue ?? false }
    }

    typealias Command = @MainActor (Arguments) async throws -> Any?

    private static let youtubeKeyPage =
        URL(string: "https://console.cloud.google.com/apis/library/youtube.googleapis.com")!

    private unowned let app: AppDelegate
    private let server: ResourceServer
    private let ear = Ear()
    private var commands: [String: Command] = [:]
    private var videoPicker: VideoPicker?

    private var player: Player { app.player }
    private var library: MusicLibrary { app.library }

    init(app: AppDelegate, server: ResourceServer) {
        self.app = app
        self.server = server
        super.init()
        addAppCommands()
        addLibraryCommands()
        addPlaybackCommands()
        addVideoCommands()
        addListeningCommands()
    }

    /// Calls window.onNative(event) in the interface.
    func send(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8)
        else { return }
        app.webView.evaluateJavaScript("window.onNative?.(\(json)); 0")
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame,
              let values = message.body as? [String: Any],
              let name = values["command"] as? String,
              let command = commands[name]
        else { return (nil, "Unknown command") }
        do {
            return (try await command(Arguments(values: values)), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }

    private func json(_ value: some Encodable) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }

    // MARK: - App

    private func addAppCommands() {
        commands["fetch"] = { try await Network.text(from: $0.string("url")) }
        commands["resolveLink"] = { try await Network.resolveShortLink($0.string("url")) }
        commands["read"] = { try DataStore.read($0.string("key")) }
        commands["write"] = { try DataStore.write($0.string("key"), $0.string("value")); return nil }
        commands["delete"] = { try DataStore.delete($0.string("key")); return nil }
        commands["country"] = { _ in Locale.current.region?.identifier ?? "" }
        commands["setLanguage"] = { arguments in
            let language = Localization.choose(arguments.string("language"))
            NSApp.mainMenu = MainMenu.make()
            return language
        }
        commands["dragWindow"] = { [app] _ in
            if let event = NSApp.currentEvent { app.window.performDrag(with: event) }
            return nil
        }
        commands["zoomWindow"] = { [app] _ in app.window.performZoom(nil); return nil }
        commands["toggleFullScreen"] = { [app] _ in app.window.toggleFullScreen(nil); return nil }
    }

    // MARK: - Library

    private func addLibraryCommands() {
        commands["library"] = { [unowned self] _ in try json(library.contents()) }
        commands["addMusic"] = { [unowned self] _ in await addMusic(); return nil }
        commands["removeFolder"] = { [unowned self] in library.remove($0.string("path")); return nil }
    }

    func addMusic() async {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = true
        panel.allowedContentTypes = [.audio, .folder]
        panel.message = localized("Choose a folder with music or single songs")
        panel.prompt = localized("Add")
        if await panel.beginSheetModal(for: app.window) == .OK { library.add(panel.urls) }
    }

    // MARK: - Playback

    private func addPlaybackCommands() {
        commands["loadFile"] = { [unowned self] arguments in
            player.load(
                try songURL(arguments), at: arguments.number("at"), play: arguments.bool("play"))
            return nil
        }
        commands["loadEmbed"] = { [player] arguments in
            guard let service = EmbeddedPlayer.Service(rawValue: arguments.string("service")) else { return nil }
            player.loadEmbedded(
                service, id: arguments.string("id"), at: arguments.number("at"), play: arguments.bool("play"))
            return nil
        }
        commands["play"] = { [player] _ in player.play(); return nil }
        commands["pause"] = { [player] _ in player.pause(); return nil }
        commands["seek"] = { [player] in player.seek(to: $0.number("time")); return nil }
        commands["setSpatial"] = { [player] in player.isSpatial = $0.bool("on"); return nil }
        commands["nowPlaying"] = { [player, server] arguments in
            var picture: Data?
            if let url = URL(string: arguments.string("picture"), relativeTo: ResourceServer.home) {
                picture = await server.resource(at: url.absoluteURL)?.data
            }
            player.setNowPlaying(
                title: arguments.string("title"), artist: arguments.string("artist"),
                album: arguments.string("album"), length: arguments.number("length"), picture: picture)
            return nil
        }
    }

    private func songURL(_ arguments: Arguments) throws -> URL {
        if let track = library.track(arguments.string("id")) {
            guard FileManager.default.isReadableFile(atPath: track.path) else {
                throw UserFacingError(localized("The file “%@” is gone", (track.path as NSString).lastPathComponent))
            }
            return URL(fileURLWithPath: track.path)
        }
        guard let url = URL(string: arguments.string("url")), url.scheme == "https", url.host == "archive.org" else {
            throw URLError(.unsupportedURL)
        }
        return url
    }

    // MARK: - YouTube and SoundCloud

    private func addVideoCommands() {
        commands["placeVideo"] = { [unowned self] arguments in
            let height = arguments.number("height")
            let y = arguments.number("y")
            let rect = CGRect(
                x: arguments.number("x"), y: app.webView.isFlipped ? y : app.webView.frame.height - y - height,
                width: arguments.number("width"), height: height)
            player.youtube.frame = rect
            player.soundcloud.frame = rect
            player.soundcloud.isHidden = arguments.bool("hideSoundCloud")
            return nil
        }
        commands["pickVideo"] = { [unowned self] arguments in
            videoPicker?.close(with: nil)
            return await withCheckedContinuation { continuation in
                videoPicker = VideoPicker(over: app.webView, query: arguments.string("query")) { [weak self] video in
                    self?.videoPicker = nil
                    continuation.resume(returning: video)
                }
            }
        }
        commands["findVideo"] = { arguments in
            guard let key = Keychain.youtubeKey else { return nil }
            return try await YouTubeSearch(key: key).video(
                for: arguments.string("query"), length: arguments.number("length"))
        }
        commands["hasYouTubeKey"] = { _ in Keychain.youtubeKey != nil }
        commands["askYouTubeKey"] = { [unowned self] _ in await askYouTubeKey() }
        commands["openKeyPage"] = { _ in NSWorkspace.shared.open(Self.youtubeKeyPage); return nil }
        commands["soundcloudLikes"] = { [player] in try await player.soundcloud.likes(of: $0.string("id")) }
    }

    private func askYouTubeKey() async -> Bool {
        let hasKey = Keychain.youtubeKey != nil
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.placeholderString = localized(hasKey ? "Paste a new key" : "Key")

        let alert = NSAlert()
        alert.messageText = localized("YouTube key")
        alert.informativeText = localized(
            "Paste your free YouTube Data API key. It is only stored in the keychain of this Mac.")
        alert.accessoryView = field
        alert.addButton(withTitle: localized("Save"))
        alert.addButton(withTitle: localized("Cancel"))
        if hasKey { alert.addButton(withTitle: localized("Delete Key")) }
        alert.window.initialFirstResponder = field

        switch await alert.beginSheetModal(for: app.window) {
        case .alertFirstButtonReturn:
            let key = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !key.isEmpty { Keychain.youtubeKey = key }
        case .alertThirdButtonReturn:
            Keychain.youtubeKey = nil
        default:
            break
        }
        return Keychain.youtubeKey != nil
    }

    // MARK: - Listening

    private func addListeningCommands() {
        commands["beats"] = { [library] arguments in
            guard let track = library.track(arguments.string("id")), track.length < 1200 else { return nil }
            return try await Task.detached(priority: .userInitiated) {
                let sound = try StereoSound(contentsOf: URL(fileURLWithPath: track.path))
                return Data(sound.beats()).base64EncodedString()
            }.value
        }
        commands["transcribeFile"] = { [unowned self] arguments in
            guard let track = library.track(arguments.string("id")), track.length < 900,
                  let model = await SpeechModel.installed(for: LyricsLanguage.detect(arguments.string("text")))
            else { return nil }
            let speed = playbackSpeed(arguments)
            let words = try await Task.detached(priority: .userInitiated) {
                let sound = try StereoSound(contentsOf: URL(fileURLWithPath: track.path))
                return try await Transcriber.transcribe(sound, with: model, speed: speed)
            }.value
            return try json(words)
        }
        commands["transcribePreview"] = { [unowned self] arguments in
            guard let data = try await previewSound(of: arguments.string("id")) else { return nil }
            let language = LyricsLanguage.detect(arguments.string("text"))
            let heard = try await Task.detached(priority: .userInitiated) {
                let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + ".mp3")
                defer { try? FileManager.default.removeItem(at: file) }
                try data.write(to: file)
                return try await Transcriber.hear(StereoSound(contentsOf: file), language: language)
            }.value
            return try json(heard)
        }
        commands["readings"] = { arguments in
            LyricsLanguage.readings(
                of: arguments.strings("words"), language: LyricsLanguage.detect(arguments.string("text")))
        }

        commands["speechLanguages"] = { _ in await SpeechModel.installedLanguages() }
        // The language to download, or an empty string if there is nothing to do.
        commands["missingSpeechModel"] = { arguments in
            let text = arguments.string("text")
            let language = LyricsLanguage.detect(text)
            guard LyricsLanguage.isCertain(text), await SpeechModel.installed(for: language) == nil,
                  await SpeechModel.isAvailable(for: language)
            else { return "" }
            return language
        }
        commands["installSpeechModel"] = { try await SpeechModel.install($0.string("language")) }

        commands["startListening"] = { [ear, player] arguments in
            guard await !SpeechModel.installedLanguages().isEmpty else { return "noModel" }
            try await ear.start(language: LyricsLanguage.detect(arguments.string("text")))
            player.didStartListening()
            return "ok"
        }
        commands["stopListening"] = { [ear] _ in ear.stop(); return nil }
        commands["takeHeard"] = { [unowned self] arguments in
            let excerpt = try await ear.takeExcerpt(
                speed: playbackSpeed(arguments), ownOnly: arguments.bool("ownOnly"))
            return try excerpt.map { try json($0) }
        }
    }

    private func playbackSpeed(_ arguments: Arguments) -> Double {
        let speed = arguments.number("speed")
        return speed > 0.5 && speed < 2 ? speed : 1
    }

    /// The official 30 second preview of a song in the catalogue.
    private func previewSound(of id: String) async throws -> Data? {
        guard let number = Int(id), let url = URL(string: "https://api.deezer.com/track/\(number)") else { return nil }
        let info = try JSONSerialization.jsonObject(with: try await Network.data(from: url)) as? [String: Any]
        guard let preview = (info?["preview"] as? String).flatMap(URL.init(string:)),
              preview.scheme == "https", preview.host?.hasSuffix(".dzcdn.net") == true
        else { return nil }
        let data = try await Network.data(from: preview)
        return (100_000..<4_000_000).contains(data.count) ? data : nil
    }
}
