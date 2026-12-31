import Foundation

/// The language can be changed while the app is running, so the strings are read
/// from the chosen .lproj folder instead of letting the bundle decide.
@MainActor
enum Localization {
    static let available = ["en", "uk"]
    private(set) static var language = systemChoice()
    private static var bundle = strings(for: language)

    /// Takes "auto", "en" or "uk" and returns the language that is used from now on.
    static func choose(_ choice: String) -> String {
        // macOS reads this key at launch, so its own panels and questions follow the choice too.
        if Paths.customHome == nil {
            if available.contains(choice) {
                UserDefaults.standard.set([choice], forKey: "AppleLanguages")
            } else {
                UserDefaults.standard.removeObject(forKey: "AppleLanguages")
            }
        }
        language = available.contains(choice) ? choice : systemChoice()
        bundle = strings(for: language)
        return language
    }

    static func string(_ key: String) -> String {
        bundle.localizedString(forKey: key, value: key, table: nil)
    }

    private static func systemChoice() -> String {
        let preferred = UserDefaults.standard.stringArray(forKey: "AppleLanguages") ?? Locale.preferredLanguages
        return Bundle.preferredLocalizations(from: available, forPreferences: preferred).first ?? "en"
    }

    private static func strings(for language: String) -> Bundle {
        Bundle.main.url(forResource: language, withExtension: "lproj").flatMap(Bundle.init(url:)) ?? .main
    }
}

@MainActor
func localized(_ key: String, _ arguments: CVarArg...) -> String {
    String(format: Localization.string(key), arguments: arguments)
}

/// An error with a text for the user.
struct UserFacingError: LocalizedError {
    let message: String
    var errorDescription: String? { message }

    init(_ message: String) {
        self.message = message
    }
}
