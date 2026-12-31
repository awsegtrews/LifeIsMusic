import AVFoundation
import Speech

struct HeardWord: Codable, Sendable {
    var word: String
    var from: Double
    var to: Double
    /// How it sounds, if it is written neither in Latin nor in Cyrillic letters.
    var reading: String?
}

/// Finds out when each word is sung. Everything happens on this Mac.
enum Transcriber {
    /// "own" was heard by the model of the song's language. The "foreign" models do not know
    /// the words, but they write down the sounds, which helps with any language.
    struct Heard: Encodable, Sendable {
        var own: [[HeardWord]] = []
        var foreign: [[HeardWord]] = []
    }

    private static let foreignLanguages = ["en", "de"]

    /// The same sound prepared in three ways. Each of them makes other words clear.
    private struct Versions {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        var whole: URL { folder.appending(path: "whole.wav") }
        var voice: URL { folder.appending(path: "voice.wav") }
        var center: URL { folder.appending(path: "center.wav") }

        init(_ sound: StereoSound) throws {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Transcriber.write(sound.mono, to: whole)
            try Transcriber.write(sound.voiceBand(), to: voice)
            try Transcriber.write(sound.center(), to: center)
        }

        func delete() {
            try? FileManager.default.removeItem(at: folder)
        }
    }

    /// A whole song with the model of its language.
    static func transcribe(
        _ sound: StereoSound, with model: SpeechModel, speed: Double = 1
    ) async throws -> [[HeardWord]] {
        let versions = try Versions(sound.atSpeed(speed))
        defer { versions.delete() }
        async let whole = words(in: versions.whole, model)
        async let voice = words(in: versions.voice, model)
        async let center = words(in: versions.center, model)
        return try await [whole, voice, center].map { stretch($0, by: speed) }
    }

    /// A short excerpt, also in languages without a model of their own.
    static func hear(
        _ sound: StereoSound, language: String, speed: Double = 1, ownOnly: Bool = false
    ) async throws -> Heard {
        let versions = try Versions(sound.atSpeed(speed))
        defer { versions.delete() }
        var heard = Heard()

        if let model = await SpeechModel.installed(for: language) {
            async let whole = try? words(in: versions.whole, model)
            async let voice = try? words(in: versions.voice, model)
            async let center = try? words(in: versions.center, model)
            heard.own = await [whole, voice, center].map { addReadings(stretch($0 ?? [], by: speed), language) }
        }
        let heardLittle = heard.own.allSatisfy { $0.count < 4 }
        guard !ownOnly || heardLittle else { return heard }
        for foreign in foreignLanguages where foreign != language {
            guard let model = await SpeechModel.installed(for: foreign) else { continue }
            async let whole = try? words(in: versions.whole, model)
            async let center = try? words(in: versions.center, model)
            heard.foreign += await [whole, center].map { stretch($0 ?? [], by: speed) }
        }
        return heard
    }

    /// Times in sound that was sped up have to be brought back.
    private static func stretch(_ words: [HeardWord], by speed: Double) -> [HeardWord] {
        words.map { HeardWord(word: $0.word, from: $0.from * speed, to: $0.to * speed) }
    }

    private static func addReadings(_ words: [HeardWord], _ language: String) -> [HeardWord] {
        let lastCyrillic: UInt32 = 0x52F
        return words.map { word in
            let needsReading = word.word.unicodeScalars.contains {
                $0.value > lastCyrillic && $0.properties.isAlphabetic
            }
            guard needsReading else { return word }
            var word = word
            word.reading = LyricsLanguage.readings(of: [word.word], language: language)[0]
            return word
        }
    }

    // MARK: - Recognition

    private static func words(in url: URL, _ model: SpeechModel) async throws -> [HeardWord] {
        let file = try AVAudioFile(forReading: url)
        if model.isDictation {
            let transcriber = model.makeDictationTranscriber()
            async let texts = transcriber.results.reduce(into: []) { $0.append($1.text) }
            try await analyze(file, with: transcriber)
            return try await texts.flatMap(words)
        }
        let transcriber = model.makeTranscriber()
        async let texts = transcriber.results.reduce(into: []) { $0.append($1.text) }
        try await analyze(file, with: transcriber)
        return try await texts.flatMap(words)
    }

    private static func analyze(_ file: AVAudioFile, with module: any SpeechModule) async throws {
        let analyzer = SpeechAnalyzer(modules: [module])
        if let end = try await analyzer.analyzeSequence(from: file) {
            try await analyzer.finalizeAndFinish(through: end)
        } else {
            await analyzer.cancelAndFinishNow()
        }
    }

    /// Several words may share one time range, then it is divided evenly.
    private static func words(in text: AttributedString) -> [HeardWord] {
        text.runs.flatMap { run -> [HeardWord] in
            guard let range = run.audioTimeRange else { return [] }
            let words = String(text[run.range].characters).split(whereSeparator: \.isWhitespace)
            let start = range.start.seconds
            let length = (range.end.seconds - start) / Double(max(1, words.count))
            return words.enumerated().map { index, word in
                HeardWord(
                    word: String(word), from: start + length * Double(index), to: start + length * Double(index + 1))
            }
        }
    }

    private static func write(_ samples: [Float], to url: URL) throws {
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: StereoSound.rate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
        ]
        let file = try AVAudioFile(
            forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 65536) else { return }
        for start in stride(from: 0, to: samples.count, by: 65536) {
            let count = min(65536, samples.count - start)
            samples.withUnsafeBufferPointer {
                buffer.floatChannelData![0].update(from: $0.baseAddress! + start, count: count)
            }
            buffer.frameLength = AVAudioFrameCount(count)
            try file.write(from: buffer)
        }
    }
}
