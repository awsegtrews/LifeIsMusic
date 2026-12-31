import Speech

/// A speech model of macOS for one language. Newer models know fewer languages,
/// for the others there is the one macOS uses for dictation.
struct SpeechModel: Sendable {
    let locale: Locale
    let isDictation: Bool

    private static let mainRegions = [
        "en": "US", "es": "ES", "pt": "BR", "zh": "CN", "fr": "FR", "de": "DE", "it": "IT", "ar": "SA", "nl": "NL",
    ]

    func makeTranscriber() -> SpeechTranscriber {
        SpeechTranscriber(
            locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
    }

    func makeDictationTranscriber() -> DictationTranscriber {
        DictationTranscriber(
            locale: locale, contentHints: [], transcriptionOptions: [], reportingOptions: [],
            attributeOptions: [.audioTimeRange])
    }

    // MARK: - Installed models

    static func installedLanguages() async -> [String] {
        let locales = await SpeechTranscriber.installedLocales + DictationTranscriber.installedLocales
        return Set(locales.compactMap(\.languageCode)).sorted()
    }

    static func installed(for language: String) async -> SpeechModel? {
        if let locale = best(await SpeechTranscriber.installedLocales, for: language) {
            return SpeechModel(locale: locale, isDictation: false)
        }
        if let locale = best(await DictationTranscriber.installedLocales, for: language) {
            return SpeechModel(locale: locale, isDictation: true)
        }
        return nil
    }

    // MARK: - Installing

    static func isAvailable(for language: String) async -> Bool {
        await available(for: language) != nil
    }

    private static func available(for language: String) async -> SpeechModel? {
        if let locale = best(await SpeechTranscriber.supportedLocales, for: language) {
            return SpeechModel(locale: locale, isDictation: false)
        }
        if let locale = best(await DictationTranscriber.supportedLocales, for: language) {
            return SpeechModel(locale: locale, isDictation: true)
        }
        return nil
    }

    /// Downloads the free model from Apple.
    static func install(_ language: String) async throws -> Bool {
        if await installed(for: language) != nil { return true }
        guard let model = await available(for: language) else { return false }

        // An app may only keep a few languages, so the oldest one makes room.
        let reserved = await AssetInventory.reservedLocales
        if reserved.count >= AssetInventory.maximumReservedLocales,
           let oldest = reserved.first(where: { !["en", "de", language].contains($0.languageCode) }) {
            _ = await AssetInventory.release(reservedLocale: oldest)
        }
        let module: any SpeechModule =
            model.isDictation ? model.makeDictationTranscriber() : model.makeTranscriber()
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
            try await request.downloadAndInstall()
        }
        return await installed(for: language) != nil
    }

    private static func best(_ locales: [Locale], for language: String) -> Locale? {
        let matching = locales.filter { $0.languageCode == language }
        return matching.first { $0.region?.identifier == mainRegions[language] } ?? matching.first
    }
}

private extension Locale {
    var languageCode: String? { language.languageCode?.identifier }
}
