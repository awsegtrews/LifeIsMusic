import AVFoundation
import CryptoKit

struct Track: Codable, Sendable {
    let id: String
    let path: String
    let modified: Double // to notice changed files
    var title = ""
    var artist = ""
    var album = ""
    var number = 0
    var format: String // "FLAC 24/96", "AAC 256"
    var length = 0.0

    static func id(for path: String) -> String {
        let hash = SHA256.hash(data: Data(path.utf8)).prefix(8)
        return "f" + hash.map { String(format: "%02x", $0) }.joined()
    }

    /// Returns nil if the file is not music that macOS can play.
    init?(path: String, modified: Double) async {
        let url = URL(fileURLWithPath: path)
        self.id = Self.id(for: path)
        self.path = path
        self.modified = modified
        format = url.pathExtension.uppercased()

        if format == "FLAC", let file = FlacFile(url) {
            title = file.tags["TITLE"] ?? ""
            artist = file.tags["ARTIST"] ?? ""
            album = file.tags["ALBUM"] ?? ""
            number = Int((file.tags["TRACKNUMBER"] ?? "").prefix(while: \.isNumber)) ?? 0
            length = file.length
            format = "FLAC \(file.bitDepth)/\(Self.kilohertz(Double(file.sampleRate)))"
        } else {
            await readAsset(at: url)
        }
        guard length > 1 else { return nil }
        if title.isEmpty { useFileName(url.deletingPathExtension().lastPathComponent) }
    }

    private mutating func readAsset(at url: URL) async {
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let duration = try? await asset.load(.duration).seconds, duration.isFinite else { return }
        length = duration

        for item in (try? await asset.load(.commonMetadata)) ?? [] {
            guard let key = item.commonKey, let value = try? await item.load(.stringValue) else { continue }
            switch key {
            case .commonKeyTitle: title = value
            case .commonKeyArtist: artist = value
            case .commonKeyAlbumName: album = value
            default: break
            }
        }
        guard let audio = try? await asset.loadTracks(withMediaType: .audio).first,
              let description = try? await audio.load(.formatDescriptions).first,
              let stream = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee
        else { return }

        let rate = Self.kilohertz(stream.mSampleRate)
        // Lossless formats keep the bit depth as a number from 1 to 4.
        let bitDepth = [1: 16, 2: 20, 3: 24, 4: 32][Int(stream.mFormatFlags)] ?? 0
        switch stream.mFormatID {
        case kAudioFormatAppleLossless:
            format = "ALAC \(bitDepth)/\(rate)"
        case kAudioFormatFLAC:
            format = "FLAC \(bitDepth)/\(rate)"
        case kAudioFormatLinearPCM:
            format += " \(stream.mBitsPerChannel)/\(rate)"
        default:
            guard let bitRate = try? await audio.load(.estimatedDataRate), bitRate > 0 else { return }
            let name = stream.mFormatID == kAudioFormatMPEGLayer3 ? "MP3" : "AAC"
            format = "\(name) \(Int((bitRate / 1000).rounded()))"
        }
    }

    /// "Artist - Title.mp3"
    private mutating func useFileName(_ name: String) {
        let parts = name.components(separatedBy: " - ")
        guard parts.count > 1 else {
            title = name
            return
        }
        if artist.isEmpty { artist = parts[0].trimmingCharacters(in: .whitespaces) }
        title = parts.dropFirst().joined(separator: " - ")
    }

    private static func kilohertz(_ rate: Double) -> String {
        let value = rate / 1000
        return value == value.rounded() ? String(Int(value)) : String(format: "%.1f", value)
    }
}
