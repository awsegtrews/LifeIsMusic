import Foundation

/// Reads the beginning of a FLAC file: AVFoundation does not give its tags and real bit depth.
struct FlacFile {
    private(set) var bitDepth = 0
    private(set) var sampleRate = 0
    private(set) var length = 0.0
    private(set) var tags: [String: String] = [:]
    private(set) var picture: Data?

    private enum Block {
        static let streamInfo: UInt8 = 0
        static let comments: UInt8 = 4
        static let picture: UInt8 = 6
    }

    init?(_ url: URL, withPicture: Bool = false) {
        guard let file = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? file.close() }
        func read(_ count: Int) -> [UInt8]? {
            guard let data = try? file.read(upToCount: count), data.count == count else { return nil }
            return [UInt8](data)
        }

        guard var marker = read(4) else { return nil }
        if marker.starts(with: Array("ID3".utf8)) {
            // Some programs put an ID3 tag in front. Its size has 7 bits in every byte.
            guard let header = read(6) else { return nil }
            let size = header[2...].reduce(UInt64(0)) { $0 << 7 | UInt64($1) }
            try? file.seek(toOffset: 10 + size)
            marker = read(4) ?? []
        }
        guard marker == Array("fLaC".utf8) else { return nil }

        while let header = read(4) {
            let isLast = header[0] & 0x80 != 0
            let type = header[0] & 0x7F
            let size = Int(header[1]) << 16 | Int(header[2]) << 8 | Int(header[3])
            let isNeeded = type == Block.streamInfo || type == Block.comments
                || (type == Block.picture && withPicture && picture == nil)
            if isNeeded {
                guard let bytes = read(size) else { return }
                var block = ByteReader(bytes)
                switch type {
                case Block.streamInfo: parseStreamInfo(bytes)
                case Block.comments: parseComments(&block)
                default: parsePicture(&block)
                }
            } else {
                guard let offset = try? file.offset() else { return }
                try? file.seek(toOffset: offset + UInt64(size))
            }
            if isLast { break }
        }
    }

    private mutating func parseStreamInfo(_ bytes: [UInt8]) {
        guard bytes.count >= 18 else { return }
        sampleRate = Int(bytes[10]) << 12 | Int(bytes[11]) << 4 | Int(bytes[12]) >> 4
        bitDepth = (Int(bytes[12] & 1) << 4 | Int(bytes[13]) >> 4) + 1
        let samples = bytes[14..<18].reduce(Int(bytes[13] & 0x0F)) { $0 << 8 | Int($1) }
        if sampleRate > 0 { length = Double(samples) / Double(sampleRate) }
    }

    private mutating func parseComments(_ block: inout ByteReader) {
        guard let vendorSize = block.littleEndian(), block.skip(vendorSize), let count = block.littleEndian() else {
            return
        }
        for _ in 0..<min(count, 500) {
            guard let size = block.littleEndian(), let bytes = block.bytes(size) else { return }
            let comment = String(decoding: bytes, as: UTF8.self)
            guard let separator = comment.firstIndex(of: "=") else { continue }
            let key = comment[..<separator].uppercased()
            if tags[key] == nil { tags[key] = String(comment[comment.index(after: separator)...]) }
        }
    }

    private mutating func parsePicture(_ block: inout ByteReader) {
        // Type, MIME type, description, then width, height, depth and number of colours.
        guard block.skip(4), let typeSize = block.bigEndian(), block.skip(typeSize),
              let textSize = block.bigEndian(), block.skip(textSize), block.skip(16),
              let size = block.bigEndian(), size > 0, let bytes = block.bytes(size)
        else { return }
        picture = Data(bytes)
    }
}

private struct ByteReader {
    private let content: [UInt8]
    private var position = 0

    init(_ content: [UInt8]) {
        self.content = content
    }

    mutating func bytes(_ count: Int) -> ArraySlice<UInt8>? {
        guard count >= 0, position + count <= content.count else { return nil }
        defer { position += count }
        return content[position..<position + count]
    }

    mutating func skip(_ count: Int) -> Bool { bytes(count) != nil }
    mutating func bigEndian() -> Int? { bytes(4)?.reduce(0) { $0 << 8 | Int($1) } }
    mutating func littleEndian() -> Int? { bytes(4)?.reversed().reduce(0) { $0 << 8 | Int($1) } }
}
