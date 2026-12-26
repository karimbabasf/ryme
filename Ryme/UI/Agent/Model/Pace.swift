import Foundation

/// How fast words come out, however they arrive. The numbers are from vercel/aix (MIT).
enum Pace {
    static let tick = Duration.milliseconds(32)
    /// Once the brain is done, the rest is out within 300 ms.
    static let lastTicks = 9

    static func words(waiting: Int, ticksLeft: Int? = nil) -> Int {
        let steady = switch waiting {
        case ...0: 0
        case ...5: 1
        case ...10: 2
        default: min(5, (waiting + 3) / 4)
        }
        guard let ticksLeft else { return steady }
        return max(steady, ticksLeft > 0 ? (waiting + ticksLeft - 1) / ticksLeft : waiting)
    }
}

/// Cuts what arrives into words, each with the space after it. Half a word waits for its other half.
struct WordCutter {
    private var half = ""

    mutating func feed(_ chunk: String) -> [String] {
        var words: [String] = []
        for letter in chunk {
            if letter.isWhitespace {
                half.append(letter)
                // A line break ends the word before it, and the spaces that start the next line go with the next word.
                words.append(half)
                half = ""
            } else if letter.isWithoutSpaces {
                half.append(letter)
                words.append(half)
                half = ""
            } else {
                half.append(letter)
                if half.count > 80 {
                    words.append(half)
                    half = ""
                }
            }
        }
        return words
    }

    mutating func rest() -> String? {
        defer { half = "" }
        return half.isEmpty ? nil : half
    }
}

private extension Character {
    /// Chinese and Japanese write without spaces, so every sign is a word.
    var isWithoutSpaces: Bool {
        guard let code = unicodeScalars.first?.value else { return false }
        return (0x3000...0x30FF).contains(code) || (0x3400...0x9FFF).contains(code) || (0xFF00...0xFF60).contains(code) || code >= 0x20000 && code < 0x30000
    }
}
