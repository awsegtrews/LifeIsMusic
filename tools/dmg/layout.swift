// Writes the .DS_Store of the disk image: size of the window, background and places of the icons.
// Finder can only do this with a script that opens windows and asks for permissions, so the file
// is put together here.
//
//     swift tools/dmg/layout.swift /Volumes/LifeIsMusic
import Foundation

let volume = URL(fileURLWithPath: CommandLine.arguments[1])
let background = volume.appending(path: ".background/background.png")
let window = CGSize(width: 640, height: 400)
let icons = ["LifeIsMusic.app": (x: 160, y: 205), "Applications": (x: 480, y: 205)]

extension Data {
    mutating func append(_ number: some FixedWidthInteger) {
        Swift.withUnsafeBytes(of: number.bigEndian) { append(contentsOf: $0) }
    }

    mutating func append(ascii text: String) { append(Data(text.utf8)) }

    mutating func append(pascal text: String, size: Int) {
        let bytes = Data(text.utf8).prefix(size - 1)
        append(UInt8(bytes.count))
        append(bytes)
        append(Data(count: size - 1 - bytes.count))
    }

    func padded(to size: Int) -> Data { self + Data(count: size - count) }
}

// MARK: - Background picture

/// Old kind of reference to a file, the only one that the "icvp" record understands.
func alias(to file: URL) throws -> Data {
    let folder = file.deletingLastPathComponent()
    let name = volume.lastPathComponent
    let manager = FileManager.default
    func number(_ url: URL) throws -> UInt32 {
        try manager.attributesOfItem(atPath: url.path)[.systemFileNumber] as! UInt32? ?? 0
    }
    func created(_ url: URL) throws -> UInt32 {
        let date = try manager.attributesOfItem(atPath: url.path)[.creationDate] as? Date ?? .now
        return UInt32(date.timeIntervalSince1970 + 2_082_844_800) // seconds since 1904
    }

    var record = Data()
    record.append(UInt16(0)) // a file
    record.append(pascal: name, size: 28)
    record.append(try created(volume))
    record.append(ascii: "H+")
    record.append(UInt16(5)) // an ejectable disk
    record.append(try number(folder))
    record.append(pascal: file.lastPathComponent, size: 64)
    record.append(try number(file))
    record.append(try created(file))
    record.append(Data(count: 8)) // type and creator
    record.append(Int16(-1))
    record.append(Int16(-1))
    record.append(Data(count: 16))

    func tag(_ id: Int16, _ value: Data) {
        record.append(id)
        record.append(UInt16(value.count))
        record.append(value)
        if value.count % 2 == 1 { record.append(UInt8(0)) }
    }
    func unicode(_ text: String) -> Data {
        var value = Data()
        value.append(UInt16(text.utf16.count))
        text.utf16.forEach { value.append($0) }
        return value
    }
    tag(0, Data(folder.lastPathComponent.utf8))
    tag(2, Data("\(name):\(folder.lastPathComponent):\(file.lastPathComponent)".utf8))
    tag(14, unicode(file.lastPathComponent))
    tag(15, unicode(name))
    tag(18, Data("/\(folder.lastPathComponent)/\(file.lastPathComponent)".utf8))
    tag(19, Data(volume.path.utf8))
    record.append(Int16(-1))
    record.append(UInt16(0))

    var result = Data(count: 4)
    result.append(UInt16(record.count + 8))
    result.append(UInt16(2))
    return result + record
}

// MARK: - Records

struct Record {
    let file: String
    let id: String
    let value: Data

    static func blob(_ file: String, _ id: String, _ content: Data) -> Record {
        var value = Data("blob".utf8)
        value.append(UInt32(content.count))
        return Record(file: file, id: id, value: value + content)
    }

    static func plist(_ id: String, _ content: [String: Any]) throws -> Record {
        blob(".", id, try PropertyListSerialization.data(fromPropertyList: content, format: .binary, options: 0))
    }

    var data: Data {
        var data = Data()
        data.append(UInt32(file.utf16.count))
        file.utf16.forEach { data.append($0) }
        data.append(ascii: id)
        return data + value
    }
}

var records = [
    try Record.plist("bwsp", [
        "WindowBounds": "{{200, 200}, {\(Int(window.width)), \(Int(window.height) + 28)}}", // with the title bar
        "ShowSidebar": false, "ContainerShowSidebar": false, "ShowToolbar": false,
        "ShowTabView": false, "ShowStatusBar": false, "ShowPathbar": false,
    ]),
    try Record.plist("icvp", [
        "viewOptionsVersion": 1, "arrangeBy": "none", "iconSize": 112.0, "textSize": 13.0,
        "gridSpacing": 100.0, "gridOffsetX": 0.0, "gridOffsetY": 0.0,
        "labelOnBottom": true, "showIconPreview": false, "showItemInfo": false,
        "backgroundType": 2, "backgroundImageAlias": try alias(to: background),
        "backgroundColorRed": 0.05, "backgroundColorGreen": 0.05, "backgroundColorBlue": 0.05,
    ]),
    Record.blob(".", "pBBk", try background.bookmarkData()),
    Record(file: ".", id: "icvl", value: Data("typeicnv".utf8)),
    Record(file: ".", id: "vSrn", value: Data("long".utf8) + [0, 0, 0, 1]),
]
for (file, place) in icons {
    var position = Data()
    position.append(UInt32(place.x))
    position.append(UInt32(place.y))
    position.append(UInt64(0xFFFF_FFFF_FFFF_0000))
    records.append(.blob(file, "Iloc", position))
}
records.sort { ($0.file.lowercased(), $0.id) < ($1.file.lowercased(), $1.id) }

// MARK: - The file: a tree with a single leaf in blocks whose sizes are powers of two

let leafSize = 8192
var leaf = Data()
leaf.append(UInt32(0))
leaf.append(UInt32(records.count))
records.forEach { leaf.append($0.data) }
precondition(leaf.count <= leafSize)

var tree = Data()
for number in [2, 0, records.count, 1, 4096] { tree.append(UInt32(number)) } // root, depth, records, nodes, page

let treeOffset = 32
let bookOffset = 2048
let leafOffset = 8192

var book = Data()
book.append(UInt32(3))
book.append(UInt32(0))
// The low bits of an address keep the size of the block.
for address in [bookOffset | 11, treeOffset | 5, leafOffset | 13] { book.append(UInt32(address)) }
book.append(Data(count: 4 * 253))
book.append(UInt32(1))
book.append(UInt8(4))
book.append(ascii: "DSDB")
book.append(UInt32(1))
for power in 0..<32 { // free blocks of every size
    let isFree = (6...10).contains(power) || power == 12 || (14...30).contains(power)
    book.append(UInt32(isFree ? 1 : 0))
    if isFree { book.append(UInt32(1 << power)) }
}

var header = Data("Bud1".utf8)
for number in [bookOffset, 2048, bookOffset] { header.append(UInt32(number)) }

var file = Data([0, 0, 0, 1])
file.append(header.padded(to: treeOffset))
file.append(tree.padded(to: bookOffset - treeOffset))
file.append(book.padded(to: leafOffset - bookOffset))
file.append(leaf.padded(to: leafSize))
try file.write(to: volume.appending(path: ".DS_Store"))
