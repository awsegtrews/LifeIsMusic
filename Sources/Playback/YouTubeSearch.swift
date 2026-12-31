import Foundation

/// The official search of YouTube, used with the user's own free key.
struct YouTubeSearch {
    let key: String

    private struct SearchAnswer: Decodable {
        struct Item: Decodable {
            struct ID: Decodable { let videoId: String? }
            let id: ID
        }
        let items: [Item]
    }

    private struct VideosAnswer: Decodable {
        struct Item: Decodable {
            struct Details: Decodable { let duration: String }
            let id: String
            let contentDetails: Details
        }
        let items: [Item]
    }

    /// The video whose length is closest to the song. Higher results are preferred a little.
    func video(for query: String, length: Double) async throws -> String? {
        let search: SearchAnswer = try await request("search", [
            "part": "id", "type": "video", "videoEmbeddable": "true", "videoCategoryId": "10",
            "maxResults": "8", "q": query,
        ])
        let ids = search.items.compactMap(\.id.videoId)
        guard !ids.isEmpty else { return nil }

        let videos: VideosAnswer = try await request(
            "videos", ["part": "contentDetails", "id": ids.joined(separator: ",")])
        func distance(_ video: VideosAnswer.Item) -> Double {
            let place = Double(ids.firstIndex(of: video.id) ?? ids.count)
            return abs(Self.seconds(video.contentDetails.duration) - length) + place * 1.5
        }
        return videos.items.min { distance($0) < distance($1) }?.id ?? ids[0]
    }

    private func request<Answer: Decodable>(_ method: String, _ parameters: [String: String]) async throws -> Answer {
        var address = URLComponents(string: "https://www.googleapis.com/youtube/v3/" + method)!
        address.queryItems = parameters.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = URLRequest(url: address.url!)
        request.setValue(key, forHTTPHeaderField: "X-goog-api-key")

        let (data, response) = try await Network.session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            throw UserFacingError(await localized(
                "YouTube answered with error %d: the key is wrong or its daily limit is used up", status))
        }
        return try JSONDecoder().decode(Answer.self, from: data)
    }

    /// "PT4M13S" -> 253
    private static func seconds(_ duration: String) -> Double {
        let units: [Character: Double] = ["H": 3600, "M": 60, "S": 1]
        var total = 0.0
        var number = 0.0
        for character in duration {
            if let digit = character.wholeNumberValue {
                number = number * 10 + Double(digit)
            } else {
                total += number * (units[character] ?? 0)
                number = 0
            }
        }
        return total
    }
}
