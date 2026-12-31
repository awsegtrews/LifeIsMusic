import Foundation
import NaturalLanguage

enum LyricsLanguage {
    // Short lines that repeat confuse the recognizer, so English is also told by its commonest words.
    private static let englishWords: Set = [
        "the", "you", "i", "to", "and", "my", "it", "is", "of", "i'm", "don't", "go", "wanna", "what", "are",
        "your", "that", "we", "it's", "this", "with", "be",
    ]

    /// "en", "uk", "ja" and so on, or an empty string.
    static func detect(_ text: String) -> String {
        let words = text.lowercased().replacingOccurrences(of: "’", with: "'")
            .split { !($0.isLetter || $0 == "'") }
            .map(String.init)
        let english = words.filter(englishWords.contains).count
        if words.count > 5, Double(english) / Double(words.count) > 0.15 { return "en" }

        let recognizer = NLLanguageRecognizer()
        recognizer.processString(text)
        let language = recognizer.dominantLanguage?.rawValue.split(separator: "-").first
        return language.map(String.init) ?? ""
    }

    /// Certain enough to download a speech model.
    static func isCertain(_ text: String) -> Bool {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(text)
        let best = recognizer.languageHypotheses(withMaximum: 1).first
        return text.count > 150 && (best?.value ?? 0) > 0.85
    }

    /// How words sound, in Latin letters.
    static func readings(of words: [String], language: String) -> [String] {
        words.map { word in
            if ["ja", "zh"].contains(language), let reading = dictionaryReading(of: word, language: language) {
                return reading.applyingTransform(.stripDiacritics, reverse: false) ?? reading
            }
            let latin = word.applyingTransform(.toLatin, reverse: false) ?? word
            return latin.applyingTransform(.stripDiacritics, reverse: false) ?? word
        }
    }

    /// A character can be read in several ways, so macOS looks at the whole word.
    private static func dictionaryReading(of word: String, language: String) -> String? {
        let text = word as CFString
        let tokenizer = CFStringTokenizerCreate(
            nil, text, CFRangeMake(0, CFStringGetLength(text)), kCFStringTokenizerUnitWord,
            Locale(identifier: language) as CFLocale)
        var reading = ""
        while !CFStringTokenizerAdvanceToNextToken(tokenizer).isEmpty {
            let part = CFStringTokenizerCopyCurrentTokenAttribute(
                tokenizer, kCFStringTokenizerAttributeLatinTranscription)
            reading += part as? String ?? ""
        }
        return reading.isEmpty ? nil : reading
    }
}
