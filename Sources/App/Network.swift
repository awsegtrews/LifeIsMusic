import Foundation

enum Network {
    /// Open services the interface may ask. SoundCloud is only asked about profiles and links.
    private static let hosts: Set = [
        "api.deezer.com", "lrclib.net", "archive.org", "www.wikidata.org", "soundcloud.com",
    ]
    private static let shortLinkHosts: Set = ["on.soundcloud.com", "soundcloud.app.goo.gl"]

    static let session: URLSession = {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = URLCache(
            memoryCapacity: 8 << 20, diskCapacity: 120 << 20, directory: Paths.network)
        configuration.httpAdditionalHeaders = ["User-Agent": "LifeIsMusic/\(version) (macOS)"]
        configuration.timeoutIntervalForRequest = 15
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpShouldSetCookies = false
        return URLSession(configuration: configuration)
    }()

    static func text(from address: String) async throws -> String? {
        guard let url = URL(string: address), url.scheme == "https", hosts.contains(url.host ?? ""),
              url.host != "soundcloud.com" || url.path == "/oembed"
        else { throw URLError(.unsupportedURL) }
        return String(data: try await data(from: url), encoding: .utf8)
    }

    static func data(from url: URL) async throws -> Data {
        let (data, response) = try await session.data(from: url)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw UserFacingError("HTTP \(status)") }
        return data
    }

    /// Finds out where a short link of the "Share" button leads, without opening that page.
    static func resolveShortLink(_ address: String) async throws -> String {
        guard var url = URL(string: address) else { throw URLError(.badURL) }
        for _ in 0..<4 {
            guard url.scheme == "https", let host = url.host else { break }
            if host == "soundcloud.com" || host.hasSuffix(".soundcloud.com"), !shortLinkHosts.contains(host) {
                return url.absoluteString
            }
            guard shortLinkHosts.contains(host) else { break }
            let (_, response) = try await session.data(from: url, delegate: RedirectStopper())
            guard let location = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location"),
                  let next = URL(string: location, relativeTo: url)
            else { break }
            url = next.absoluteURL
        }
        throw URLError(.badServerResponse)
    }
}

private final class RedirectStopper: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
