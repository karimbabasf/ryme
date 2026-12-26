import WalletCore

/// The words a wallet can be made of, for finishing one that is being typed.
enum WordList {
    static func finish(_ start: String, most: Int = 3) -> [String] {
        guard !start.isEmpty else { return [] }
        return Mnemonic.suggest(prefix: start.lowercased()).split(separator: " ").prefix(most).map(String.init)
    }

    static func has(_ word: String) -> Bool { Mnemonic.isValidWord(word: word) }

    /// What is wrong with a seed phrase, in lower case. Nil when a wallet can be made of it. All of it is worked out on this phone.
    static func problem(_ words: [String]) -> WordsProblem? {
        guard [12, 15, 18, 21, 24].contains(words.count) else { return .count }
        if let stranger = words.first(where: { !has($0) }) { return .unknown(stranger) }
        return Mnemonic.isValid(mnemonic: words.joined(separator: " ")) ? nil : .checksum
    }
}
