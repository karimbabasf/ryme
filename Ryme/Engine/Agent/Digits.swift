import Foundation

/// A number as people write one. Nil when it can be read in two ways: "1.500" is fifteen hundred in half of Europe, and one and a half elsewhere.
enum Digits {
    static func value(_ text: String) -> Decimal? {
        let plain: String
        if text.contains(#/^[1-9]\d{0,2}(?:,\d{3})*,000$|^[1-9]\d{0,2}(?:,\d{3})+\.\d+$|^[1-9]\d{0,2}(?:,\d{3}){2,}$/#) { plain = text.replacing(",", with: "") }
        else if text.contains(#/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$|^[1-9]\d{0,2}(?:\.\d{3}){2,}$/#) { plain = text.replacing(".", with: "").replacing(",", with: ".") }
        else if text.contains(#/^(?:0|[1-9]\d*)?(?:[.,]\d+)?$/#), !text.contains(#/^[1-9]\d{0,2}[.,]\d{3}$/#) { plain = "0" + text.replacing(",", with: ".") }
        else { return nil }
        return Decimal(string: plain, locale: Locale(identifier: "en_US_POSIX")).flatMap { $0 > 0 ? $0 : nil }
    }

    static let spellings: [String: Decimal] = Dictionary(uniqueKeysWithValues: zip(
        "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand".split(separator: " ").map(String.init),
        Array(1...20).map { Decimal($0) } + [30, 40, 50, 60, 70, 80, 90, 100, 1000]
    ))

    /// "Twenty five" and "two hundred and fifty". Nil for "two fifty", which nobody can be sure of.
    static func spelled(_ words: [String]) -> Decimal? {
        var sum: Decimal = 0, part: Decimal = 0, room: Decimal = 1000
        for value in words.compactMap({ spellings[$0] }) {
            switch value {
            case 100:
                guard part < 100, room >= 1000 || part > 0 else { return nil }
                (part, room) = (max(part, 1) * 100, 100)
            case 1000:
                guard sum == 0 else { return nil }
                (sum, part, room) = (max(part, 1) * 1000, 0, 1000)
            default:
                guard value < room else { return nil }
                (part, room) = (part + value, value >= 20 ? 10 : 1)
            }
        }
        return sum + part > 0 ? sum + part : nil
    }
}
