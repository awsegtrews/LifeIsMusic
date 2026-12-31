import Foundation

/// Hears what the app itself is playing and tells which words were sung.
@MainActor
final class Ear {
    struct Excerpt: Encodable {
        var start = 0.0 // milliseconds since 1970
        var own: [[HeardWord]] = []
        var foreign: [[HeardWord]] = []
        var ended = false // the last second is silent
        var silent = false
    }

    private let tap = SystemAudioTap()
    private var language = ""

    func start(language: String) async throws {
        self.language = language
        let muteSpeakers = Player.isMuted
        try await Task.detached { [tap] in try tap.start(muteSpeakers: muteSpeakers) }.value
    }

    func stop() {
        tap.stop()
    }

    /// Returns nil until there are a few seconds of new sound.
    func takeExcerpt(speed: Double, ownOnly: Bool) async throws -> Excerpt? {
        guard let recording = tap.take() else { return nil }
        guard recording.left.contains(where: { abs($0) > 0.0005 }) else { return Excerpt(silent: true) }

        let ended = recording.left.suffix(Int(recording.rate)).allSatisfy { abs($0) < 0.00002 }
        let heard = try await Task.detached(priority: .utility) { [language] in
            let sound = StereoSound(
                left: try StereoSound.resample(recording.left, from: recording.rate),
                right: try StereoSound.resample(recording.right, from: recording.rate))
            return try await Transcriber.hear(sound, language: language, speed: speed, ownOnly: ownOnly)
        }.value
        return Excerpt(start: recording.start * 1000, own: heard.own, foreign: heard.foreign, ended: ended)
    }
}
