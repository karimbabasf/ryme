import Foundation

/// How much of the model's attention a text takes.
enum Budget {
    /// Close enough without the model's own dictionary: it errs on the high side for numbers, for blanks and for other alphabets.
    static func tokens(_ text: String) -> Int {
        let words = text.split(whereSeparator: \.isWhitespace)
        // One blank goes with each word. A pasted page can be mostly the others.
        var count = Double(max(0, text.count(where: \.isWhitespace) - words.count)) / 2.5
        for word in words {
            let digits = word.filter(\.isNumber).count, others = word.unicodeScalars.filter { !$0.isASCII }.count, marks = word.filter { $0.isPunctuation || $0.isSymbol }.count
            let letters = max(0, word.count - digits - marks - others)
            count += max(1, Double(letters) / 4.5 + Double(digits) / 2.5 + Double(marks) * 0.7 + Double(others) * 1.1)
        }
        return Int(count.rounded(.up))
    }

    /// As many whole lines as fit, and a word about the rest.
    static func cut(_ text: String, to most: Int) -> String {
        guard tokens(text) > most else { return text }
        var kept: [Substring] = [], spent = 6
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let cost = tokens(String(line)) + 1
            if spent + cost > most { break }
            spent += cost
            kept.append(line)
        }
        if kept.isEmpty { return String(text.prefix(most * 2)) + "..." }
        return kept.joined(separator: "\n") + "\n(cut here)"
    }
}
