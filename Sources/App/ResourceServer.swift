import WebKit

/// Answers requests of the interface: its own files, fonts of macOS and covers.
/// Nothing else can be loaded from the page.
@MainActor
final class ResourceServer: NSObject, WKURLSchemeHandler {
    static let scheme = "lifeismusic"
    static let home = URL(string: "\(scheme)://app/index.html")!

    struct Resource {
        let data: Data
        let type: String
    }

    private static let types = [
        "html": "text/html; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
    ]
    private static let fonts = ["SFNS.ttf", "NewYork.ttf"]
    private static let coverSizes = [96, 320, 1000]
    private static let imageHosts = ["dzcdn.net", "sndcdn.com", "archive.org"]
    private static let policy = """
        default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; \
        worker-src 'self'; connect-src 'self'
        """

    private let library: MusicLibrary
    private var active = Set<ObjectIdentifier>()

    init(library: MusicLibrary) {
        self.library = library
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task as AnyObject)
        let url = task.request.url!
        active.insert(id)
        Task {
            let resource = await resource(at: url)
            guard active.remove(id) != nil else { return } // the page does not need it any more
            guard let resource else {
                task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!)
                task.didFinish()
                return
            }
            let canBeCached = resource.type.hasPrefix("image") || resource.type.hasPrefix("font")
            let headers = [
                "Content-Type": resource.type,
                "Content-Length": String(resource.data.count),
                "Cache-Control": canBeCached ? "max-age=86400" : "no-store",
                "Content-Security-Policy": Self.policy,
            ]
            task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: headers)!)
            task.didReceive(resource.data)
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        active.remove(ObjectIdentifier(task as AnyObject))
    }

    func resource(at url: URL) async -> Resource? {
        let parts = url.path.split(separator: "/").map(String.init)
        switch parts.first {
        case "fonts":
            return font(named: parts.last!)
        case "cover":
            return await cover(parts)
        case "image":
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            return await image(items?.first { $0.name == "url" }?.value)
        default:
            return interfaceFile(parts.joined(separator: "/"))
        }
    }

    private func interfaceFile(_ path: String) -> Resource? {
        let folder = Bundle.main.resourceURL!.appending(path: "web").standardizedFileURL
        let file = folder.appending(path: path).standardizedFileURL
        guard file.path.hasPrefix(folder.path + "/"),
              let type = Self.types[file.pathExtension],
              let data = try? Data(contentsOf: file)
        else { return nil }
        return Resource(data: data, type: type)
    }

    private func font(named name: String) -> Resource? {
        let file = URL(fileURLWithPath: "/System/Library/Fonts/").appending(path: name)
        guard Self.fonts.contains(name), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return nil
        }
        return Resource(data: data, type: "font/ttf")
    }

    /// /cover/<size>/<track id>
    private func cover(_ parts: [String]) async -> Resource? {
        guard parts.count == 3, let size = Int(parts[1]), Self.coverSizes.contains(size),
              let data = await library.cover(of: parts[2], size: size)
        else { return nil }
        return Resource(data: data, type: "image/jpeg")
    }

    /// /image?url=<address of a cover in the catalogue>
    private func image(_ address: String?) async -> Resource? {
        guard let url = address.flatMap(URL.init(string:)), url.scheme == "https", let host = url.host,
              Self.imageHosts.contains(where: { host == $0 || host.hasSuffix("." + $0) }),
              let (data, response) = try? await Network.session.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let type = response.mimeType, type.hasPrefix("image/")
        else { return nil }
        return Resource(data: data, type: type)
    }
}
