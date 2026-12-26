import Foundation

/// Goes over the model's words before anybody reads them. A model can be talked into things by a page it has read, so what
/// could cost somebody money is taken out here and not asked of it nicely: whole addresses and links that its person
/// never typed. It also keeps the app's own habit of writing without long dashes.
struct AnswerFilter {
    /// What the person typed themselves, which may be said back to them in full.
    let typed: String
    /// The model's short names for addresses. Nobody else knows what "A1" is.
    let names: [String: String]
    /// Everything strangers wrote that the model has read for this answer.
    var outside = ""
    private var held = ""
    /// Nobody writes a word this long. Looking through thousands of letters for an address would hold up the screen, so only its start is shown.
    private static let longest = 200
    /// Letters since the last blank. Writing without blanks, such as Chinese, starts over with each of its letters.
    private var run = 0

    init(typed: [String], names: [String: String] = [:]) { (self.typed, self.names) = (typed.joined(separator: " ").lowercased(), names) }

    /// The part of it that is safe to show by now. The last word waits until it is whole.
    mutating func take(_ piece: String) -> String {
        for letter in piece {
            run = letter.isASCII && !letter.isWhitespace ? run + 1 : 0
            if run < Self.longest { held.append(letter) } else if run == Self.longest { held += "... " }
        }
        // Writing without spaces can't wait for one.
        if let last = held.last, !last.isASCII, last != "\u{2014}", last != "\u{2013}", !last.isWhitespace { return flush(held.endIndex) }
        guard let cut = held.lastIndex(where: \.isWhitespace) else { return "" }
        // A space stays behind with the word after it, in case that is a dash, and so does a dash with what it leads to.
        let start = held[..<cut].lastIndex { !$0.isWhitespace && $0 != "\u{2014}" && $0 != "\u{2013}" }.map { held.index(after: $0) } ?? held.startIndex
        return flush(start)
    }

    mutating func finish() -> String { flush(held.endIndex) }

    private mutating func flush(_ end: String.Index) -> String {
        let part = String(held[..<end])
        held = String(held[end...])
        return part.isEmpty ? "" : clean(part)
    }

    private func clean(_ text: String) -> String {
        text.replacing(#/\bA\d\b/#) { names[String($0.output)] ?? String($0.output) }.replacing(#/\]\([^)\s]*\)?/#, with: "").replacing(#/[\[\]]/#, with: "")
            .replacing(#/(?i)(?:https?:\/\/|www\.)[^\s)]+/#) { match in typed.contains(match.output.lowercased()) ? String(match.output) : "" }
            .replacing(#/(?i)\b[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.[a-z]{2,12}\b(?:\/\S*)?/#) { match in
                let name = match.output.lowercased()
                return outside.contains(name) && !typed.contains(name) ? String(localized: "a website") : String(match.output)
            }
            .replacing(#/(?:0x[0-9a-fA-F]{40,}|(?:bc1|ltc1|addr1|bitcoincash:)[a-z0-9]{20,}|\b[A-Za-z0-9_\-]{32,}\b)/#) { match in
                let id = String(match.output)
                // A long word of letters only is a word, however odd.
                guard id.contains(where: \.isNumber), !typed.contains(id.lowercased()) else { return id }
                return "\(id.prefix(6))...\(id.suffix(4))"
            }
            .replacing(#/(\d)\s*[\u{2013}\u{2014}]\s*(?=\d)/#) { "\($0.1)-" }
            .replacing(#/\s*[\u{2013}\u{2014}]\s*/#, with: ", ")
    }
}
