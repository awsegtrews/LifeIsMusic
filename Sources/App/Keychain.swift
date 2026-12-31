import Foundation
import Security

/// The user's own YouTube key. The interface only learns whether there is one.
enum Keychain {
    private static let query: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "LifeIsMusic YouTube",
        kSecAttrAccount: "api",
    ]

    static var youtubeKey: String? {
        get {
            guard Paths.customHome == nil else { return nil }
            var result: CFTypeRef?
            let request = query.merging([kSecReturnData: true]) { $1 }
            guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
                  let data = result as? Data
            else { return nil }
            return String(data: data, encoding: .utf8)
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            let item = query.merging([kSecValueData: Data(newValue.utf8)]) { $1 }
            SecItemAdd(item as CFDictionary, nil)
        }
    }
}
