import Foundation

/// What one message says about a send, where it is written in one of the few ways this app reads. They are English sentences, word for word, with nothing in them that isn't in its place:
///
///     send 25 usdc on base to 0x...     the whole send, with the recipient
///     make it 30, on arbitrum, 0x...    a change to the card that is there
///     send 25 usdc to my mom            how much of what, and nothing else
///
/// Any other sentence says nothing here, and its parts stay open on the card. So what isn't understood costs a tap, and never fills in a wrong one.
struct PlainWords {
    enum Form { case send, change, sum }

    private(set) var form: Form?
    /// The parts it speaks of. One that is in here without a value can't be read in one way only: "1.500".
    private(set) var says: Set<CardPart> = []
    private(set) var amount: OwnWords.Amount?, coin: WalletCoin?, network: Network?, address: String?
    /// "No, send 25 ..."
    private(set) var takesBack = false
    /// Nothing but a greeting, a thanks, a yes or a no.
    private(set) var isSmallTalk = false
    /// There is an address in it, or something as long as one that is none.
    private(set) var hasAddress = false, hasBadAddress = false
    /// It has a word in it for an amount, a coin or a network, wherever that stands.
    private(set) var hasValues = false

    /// `card` is what a change would be about. A part that is open on it can be filled in by its value alone.
    init(_ message: String, _ coins: [WalletCoin], on card: SendDraft? = nil, _ networks: (String) -> [WalletNetwork] = Network.networks(of:)) {
        let words = Self.words(message, coins, networks), all = String(words.map(\.code))
        let front = all.prefix { "FKZ.?".contains($0) }, rest = all.dropFirst(front.count), core = String(rest.dropLast(rest.reversed().prefix { "FK.?".contains($0) }.count))
        (takesBack, isSmallTalk) = (front.contains("Z"), core.isEmpty && !all.isEmpty)
        (hasAddress, hasBadAddress, hasValues) = (all.contains("A"), all.contains("Y"), all.contains(#/[NDULqCBEG]/#))
        // "Can you send ...?" is a wish. Anything else with a question mark asks.
        guard !core.isEmpty, !all.contains("?") || all.contains("K") else { return }

        var read = front.count..<(front.count + core.count)
        if core.wholeMatch(of: #/(?:S?(?:N[CE]?|D(?:J?[CE])?|L[CE])|S[CE])(?:O[BE]G?)?TA\.?(?:O[BE]G?)?|SA(?:N[CE]?|D(?:J?[CE])?|L[CE])(?:O[BE]G?)?/#) != nil { form = .send }
        else if let card, core.wholeMatch(of: #/M(?:N[CE]?|D(?:J?[CE])?)(?:O[BE]G?)?I?|(?:N[CE]?|D(?:J?[CE])?)I|[MP]?O[BE]G?I?|M?BG?I|MBG?|W[BE]G?|(?:P?T|V)?A(?:O[BE]G?)?I?/#) != nil
            || card.amount == nil && core.wholeMatch(of: #/(?:N[CE]?|D(?:J?[CE])?)(?:O[BE]G?)?/#) != nil || card.network == nil && card.coin != nil && core.wholeMatch(of: #/[BE]G?/#) != nil { form = .change }
        // How much stands right behind the verb, or behind a short name, and what comes next can't make another amount of it. It is the only number and the only coin. Somebody's whole sentence
        // with more behind it can be taken back in there, so it says nothing, unless it is what the money is for.
        else if let sum = rest.prefixMatch(of: #/(?:S(?:m?X|mXX|A)?(?:N[CE]|DJ?[CE])(?![^.?TORF])|(?:N[CE]|DJ?[CE])(?=[TOR]))/#), !all.contains(#/[UL]|[ND].*[ND]/#), all.replacing(#/O[BE]/#, with: "").filter("CE".contains).count == 1,
                !all.contains(#/(?:TA|SA(?>DJ?.|N.))(?>(?:O[BE]G?)?)(?!R|[FK.?]*$)/#) { (form, read) = (.sum, front.count..<(front.count + sum.output.count)) }
        guard let form else { return }

        var places: Set<Network> = []
        for index in read {
            let word = words[index], before = index > read.lowerBound ? words[index - 1].code : " "
            switch word.code {
            case "A" where form != .sum: (address, says) = (word.text, says.union([.address]))
            case "N", "D": (amount, says) = (word.number.map { word.code == "D" ? .dollars($0) : .coins($0) }, says.union([.amount]))
            case "L": (amount, says) = (.share(1), says.union([.amount]))
            case "B", "E" where "OW".contains(before) || core.first == "E": places.insert(word.network!)
            case "C", "E": (coin, says) = (word.coin, says.union([.coin]))
            default: break
            }
        }
        if !places.isEmpty { (network, says) = (places.count == 1 ? places.first : nil, says.union([.network])) }
    }

    /// Only how much of what, of a send that was said before.
    var sum: PlainWords {
        var sum = self
        (sum.form, sum.says, sum.network, sum.address) = (form == nil ? nil : .sum, says.intersection([.amount, .coin]), nil, nil)
        return sum
    }

    // MARK: Word by word

    /// One of them, with the letter the sentences above are written in:
    /// - `A` an address, `Y` something like one, `N` a number, `D` one with a dollar sign, `U` whatever else counts, `C` a coin, `B` a network, `E` both
    /// - `.` and `?` the marks behind a word, `X` a word that is in none of the sentences, and the rest in `english`
    private struct Word {
        var code: Character, text = "", number: Decimal? = nil, coin: WalletCoin? = nil, network: Network? = nil
    }

    /// All the English it knows. The first three lines may stand in front, and the first two behind.
    private static let english: [String: Character] = {
        let lists: [Character: [String]] = [
            "F": ["hey", "hi", "hello", "ok", "okay", "yes", "and", "now", "also", "just", "please", "pls", "thanks", "thank you", "thx", "i want to", "i need to", "i'd like to"],
            "K": ["can you", "could you", "can i"],
            "Z": ["no", "sorry", "actually"],
            "S": ["send", "pay", "transfer"], "T": ["to", "to this address", "to the address"], "O": ["on", "on the", "over", "via", "using"], "G": ["network"], "J": ["of", "in"], "L": ["all my", "all of my"], "R": ["for"], "m": ["my", "our", "the"],
            "M": ["make it", "change it to", "change the amount to"], "W": ["change the network to"], "V": ["change the address to"], "P": ["send it"], "I": ["instead"], "Q": ["me", "us"],
            "U": ["half", "quarter", "third", "double", "twice", "all", "everything", "rest", "percent", "cents", "k", "m"] + Digits.spellings.keys, "q": ["some", "more", "less"],
        ]
        return Dictionary(uniqueKeysWithValues: lists.flatMap { code, words in words.map { ($0, code) } })
    }()

    private static func words(_ message: String, _ coins: [WalletCoin], _ networks: (String) -> [WalletNetwork]) -> [Word] {
        var pieces: [Word] = []
        for piece in message.replacing("\u{2019}", with: "'").split(whereSeparator: \.isWhitespace) {
            let core = String(piece.dropLast(piece.reversed().prefix { ".,!?:;\u{2026}".contains($0) }.count)), marks = piece.dropFirst(core.count)
            if !core.isEmpty { pieces += read(core, networks) }
            // A colon is only a way to write "to this address: ...".
            if marks.contains(where: { $0 != ":" }) { pieces.append(Word(code: marks.contains("?") ? "?" : ".")) }
        }
        // Names and phrases of up to four words, the longest first.
        let named = names(coins)
        var words: [Word] = [], index = 0
        while index < pieces.count {
            let open = pieces[index...].prefix(4).prefix { $0.code == "X" || $0.code == "U" }
            let found = (1...max(1, open.count)).reversed().lazy.compactMap { length -> (Int, Word)? in
                let text = open.prefix(length).map(\.text).joined(separator: " ")
                if let name = named[text] { return (length, Word(code: name.coin == nil ? "B" : name.network == nil ? "C" : "E", text: text, coin: name.coin, network: name.network)) }
                return english[text].map { (length, Word(code: $0, text: text)) }
            }.first
            words.append(found?.1 ?? pieces[index])
            index += found?.0 ?? 1
        }
        return words
    }

    private static func read(_ core: String, _ networks: (String) -> [WalletNetwork]) -> [Word] {
        // Quotes and brackets right around an address are only a way to write it.
        let bare = core.wholeMatch(of: #/["'`]([^"'`]+)["'`]|<([^<>]+)>|\(([^()]+)\)|[\u{201C}]([^\u{201D}]+)[\u{201D}]/#).flatMap { $0.1 ?? $0.2 ?? $0.3 ?? $0.4 }.map(String.init) ?? core
        if bare.count >= 25 || bare.hasPrefix("0x") || bare.hasSuffix(".near") || bare.hasSuffix(".tg") {
            // Sixty-four hex digits are a transaction first.
            if Toolbox.isHash(bare) != true, !networks(bare).isEmpty { return [Word(code: "A", text: bare)] }
            if bare.contains(where: \.isNumber) { return [Word(code: "Y", text: bare)] }
        }
        let text = core.lowercased()
        if let match = text.wholeMatch(of: #/(\$)?([0-9][0-9.,]*|\.[0-9]+)(k)?([a-z]{2,})?/#) {
            let number = Word(code: match.1 == nil ? "N" : "D", number: Digits.value(String(match.2)).map { match.3 == nil ? $0 : $0 * 1000 })
            return [number] + (match.4.map { [Word(code: "X", text: String($0))] } ?? [])
        }
        return [Word(code: text.contains { $0.isNumber || $0.isCurrencySymbol || $0 == "%" } ? "U" : "X", text: text)]
    }

    private static func names(_ coins: [WalletCoin]) -> [String: (coin: WalletCoin?, network: Network?)] {
        var named: [String: (coin: WalletCoin?, network: Network?)] = [:]
        for network in Network.allCases { for name in [network.rawValue, network.name.lowercased()] + (network == .eth ? [] : OwnWords.places[network.rawValue] ?? []) { named[name] = (nil, network) } }
        // "Dollars" are no coin, and a token that somebody called USDC is not that one.
        for coin in coins.filter({ !$0.isOffered }) + coins.filter(\.isOffered) { for name in [coin.symbol, coin.name].map({ $0.lowercased() }) + (coin.isDollar ? [] : OwnWords.nicknames[coin.symbol] ?? []) { named[name] = (coin, named[name]?.network) } }
        return named
    }

    // MARK: Other things it can tell

    /// Whether it is about sending at all.
    static func isAboutSending(_ message: String) -> Bool { message.contains(#/(?i)\b(?:send|pay|transfer)\b/#) }

    /// Whether a message can be a text of somebody else, by what was said right before it: "is this message real?", or the agent's "Paste it here". Its words alone don't tell.
    static func canBeATextOfOthers(after last: String?, _ offer: String?) -> Bool { last.map(isAboutAText) == true || offer?.contains(#/(?i)\bpaste\b/#) == true && offer?.contains(#/(?i)\baddress/#) == false }

    /// Whether it speaks of something that somebody has written.
    static func isAboutAText(_ message: String) -> Bool { message.contains(#/(?i)\b(?:messages?|texts?|e?-?mails?|dm(?:s|ed)?|letter|wrote|says|translate)\b/#) }

    /// The networks that are named for money to come in over: "on Base", "my Base address", or the name and nothing else. The message may hold any other words.
    static func places(in message: String, _ coins: [WalletCoin]) -> Set<Network> {
        let own = words(String(message.prefix { !"\"\u{201C}".contains($0) }), coins) { _ in [] }.filter { !".?".contains($0.code) }
        if own.count == 1, let place = own[0].network { return [place] }
        let named = own.indices.filter { index in
            let before = own[..<index].suffix(3), isTheirs = own[index].coin == nil && index + 1 < own.count && ["address", "network", "wallet"].contains(own[index + 1].text)
            return own[index].network != nil && (before.last?.code == "O" || before.last?.text == "or" || isTheirs) && !before.contains { ["not", "no", "never", "except", "without", "don't"].contains($0.text) }
        }
        if named.isEmpty, message.contains(#/(?i)\berc-?20\b/#), !own.contains(where: { $0.code == "B" }) { return [.eth] }
        return Set(named.compactMap { own[$0].network })
    }
}
