import CryptoKit
import Foundation

/// A private key looks just like the hash of a transaction, so only their own words tell them apart: in the message itself, in the one before or in the one after. What they called
/// a key is never sent to the model, and never to the public services that look up a hash. Beside such words every doubt is a key, until they say that it is a transaction.
enum KeyTalk {
    /// Which one it is, without keeping it: there is no way back from this to the key.
    struct Key: Hashable, Sendable {
        private let digest: SHA256Digest
        fileprivate init(_ spelled: some StringProtocol) { digest = SHA256.hash(data: Data(spelled.utf8)) }
    }

    /// Stands in a chat where a key was, for the model to read and for the words before the next message.
    static let mark = "(a private key, taken out)"

    /// The key in this message, or the one in the message before when they only now say what it was. `known` is what was called one earlier.
    static func key(in message: String, after turns: [SavedChat.Turn], known: Set<Key>) -> Key? {
        let last = turns.lastIndex(where: \.isMine)
        if let key = find(in: message) {
            if names(message) || hints(message) { return key }
            return !saysTransaction(message) && (known.contains(key) || last.map { names(turns[$0].text) } == true) ? key : nil
        }
        guard names(message), let last, let key = find(in: turns[last].text), !saysTransaction(turns[last].text) else { return nil }
        // What a chain knows is no key, and then they mean another one. Nobody has ever used the address that a key would be.
        let isPublic = turns[last...].flatMap(\.cards).contains { card in
            switch card.card {
            case .story: true
            case .address(let story): !story.isUnused
            default: false
            }
        }
        return isPublic ? nil : key
    }

    // MARK: By its looks

    /// Sixty-four hex digits or more, however they were written: with a 0x or without, in capitals, in groups, over several lines. Or the long form of Solana, which looks like a
    /// signature there.
    static func find(in message: String) -> Key? {
        guard message.utf8.count >= 64 else { return nil }
        if let long = message.firstMatch(of: #/\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/#) { return Key(long.output) }
        // What can't be seen is left out, such as the mark for a line break in a word.
        let plain = String(String.UnicodeScalarView(message.lowercased().unicodeScalars.filter { !$0.properties.isDefaultIgnorableCodePoint }))
        if let whole = plain.firstMatch(of: #/[0-9a-f]{64,}/#) { return Key(whole.output) }
        var runs = [""]
        for word in plain.split(whereSeparator: { !$0.isASCII || !$0.isLetter && !$0.isNumber }) {
            let isStart = word.hasPrefix("0x"), digits = isStart ? word.dropFirst(2) : word, isHex = digits.allSatisfy(\.isHexDigit)
            // A 0x starts over, so two addresses in a row are no key.
            if isStart || !isHex { runs.append("") }
            if isHex { runs[runs.count - 1] += digits }
        }
        return runs.first { $0.count >= 64 }.map { Key($0) }
    }

    /// For a text that stays: the same without what can be a key.
    static func cut(_ text: String) -> String { text.replacing(#/(?i)(?:0x)?[0-9a-f]{64,}|\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/#, with: mark) }

    // MARK: By their words

    /// Whether they speak of a key that opens a wallet. A public key is what everybody may see.
    static func names(_ message: String) -> Bool {
        message.contains(#/(?i)\b(?:private?|priv|pvt|secret)[\s_\-]*keys?\b|\b(?:my|our|his|her|their)\s+(?:(?!public\b)[\w'\-]+\s+){0,2}?keys?\b/#) || message.contains(elsewhere)
    }

    /// Enough when the key stands right beside it: "key: 0x...", "my wallet's secret is 0x...". "The key point" is no key.
    private static func hints(_ message: String) -> Bool {
        message.replacing(#/(?i)\bpublic[\s_\-]*keys?\b/#, with: " ")
            .contains(#/(?i)\bkeys?\b(?!\s+(?:points?|things?|parts?|facts?|details?|info|information|takeaways?|reasons?|levels?|ideas?|questions?|differences?|numbers?|figures?|events?|changes?|risks?|steps?|features?)\b)|\b(?:pk|pkey|privkey|seckey|secret|seed|password)\b/#)
    }

    /// The word for it in the languages most people here write in.
    private static var elsewhere: Regex<Substring> {
        #/(?i)\b(?:claves?|llaves?|chaves?|cl\u{E9}s?|clefs?|cles?|chiav[ei]|\w*schl(?:\u{FC}|ue)ssel\w*|\w*sleutels?|anahtar\w*|klucz\w*|ключ\w*)\b|[\u{94A5}\u{9470}\u{9375}]|개인\s?키|비밀\s?키/#
    }

    /// Nobody calls a key a transaction. Right before it, also as the link of an explorer, the word settles it.
    static func saysTransaction(_ message: String) -> Bool {
        message.contains(#/(?i)(?:\btx(?:s|n|ns|id)?|transa\w+|транзакц\w+|\u{4EA4}\u{6613})\W{0,3}(?:(?:hash|id|is|this|here|link|please|pls)\W{0,3}){0,2}(?:(?:0x)?[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{86,88}\b)/#)
    }
}
