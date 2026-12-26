import Foundation
import WalletCore

/// What a person said themselves, told apart from what they pasted, quoted or only asked about. The money rules go by
/// this and by nothing else, so every doubt here ends in a question to the person and never in a card.
struct OwnWords: Equatable, Sendable {
    /// Their own part of the message.
    let text: String
    /// They want to know something. Amounts and addresses in here are what the question is about, and not a wish.
    let isAsking: Bool
    /// There was more in it: a quote, a pasted text, a link or code.
    let hasOthers: Bool

    init(_ message: String) {
        // Curly quotes and straight ones mean the same.
        var own = message.trimmingCharacters(in: .whitespacesAndNewlines).replacing(#/[\u{201C}\u{201D}\u{201E}\u{00AB}\u{00BB}]/#, with: "\"").replacing(#/[\u{2018}\u{2019}]/#, with: "'")
        let whole = own
        // Code blocks, quotes and forwarded lines are somebody else's.
        own = own.replacing(#/```[\s\S]*?(?:```|$)/#, with: " ").replacing(#/"[^"]{3,}"/#, with: " ").replacing(#/(?:^|\s)'[^'\n]{12,}'(?=\s|$|[.,!?])/#, with: " ")
        let lines = own.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix(">") }
        own = lines.joined(separator: "\n")
        let first = lines.first ?? "", asks = Self.isQuestion(first)
        // "What does this mean:" and then a text: the text is what it is about. A wall of text is nobody's own words.
        if lines.count > 1, asks || own.count > 400 { own = first } else if own.count > 400 { own = String(own.prefix { !".?!\n".contains($0) }) } else if asks, let cut = own.firstRange(of: #/[:?](?:\s|$)/#) {
            own = String(own[..<cut.lowerBound])
        }
        own = own.replacing(#/(?i)https?:\/\/\S+/#, with: " ")
        text = own.trimmingCharacters(in: .whitespacesAndNewlines)
        isAsking = asks || text.isEmpty
        hasOthers = text.count + 2 < whole.split(whereSeparator: \.isWhitespace).joined(separator: " ").count
    }

    /// What the agent suggested itself, without anything it repeated from others.
    static func suggested(_ text: String) -> OwnWords {
        let marks = "\"\u{201C}\u{201D}\u{201E}\u{00AB}\u{00BB}\u{2039}\u{203A}"
        // Every second part stands between two marks.
        let own = text.split(omittingEmptySubsequences: false, whereSeparator: marks.contains).enumerated().filter { $0.offset.isMultiple(of: 2) }.map { String($0.element) }
        return OwnWords(text: own.joined(separator: " ").replacing("*", with: ""), isAsking: false)
    }

    init(text: String, isAsking: Bool) { (self.text, self.isAsking, hasOthers) = (text, isAsking, false) }

    // MARK: Answers to a suggestion

    private var plain: String { text.lowercased().trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)) }

    /// Whether this says yes to what was just suggested, picks from it, or wishes for something of its own. Whatever asks, declines or only thanks doesn't.
    var isYes: Bool { !isAsking && !isNo && !isSmallTalk }

    var isNo: Bool {
        plain.firstMatch(of: #/^(?:(?:hmm+|um+|uh|well|oh|sorry|actually|ok|okay|and),?\s+)*(?:no|nope|nah|not|don't|dont|do not|never|stop|cancel|wait|hold on|later|maybe later|forget|skip|leave it|neither|none|nein|non|nej|nee|нет|不)\b/#) != nil
    }

    private var isSmallTalk: Bool {
        // A thumb says yes.
        if plain.isEmpty { return !text.contains("\u{1F44D}") }
        return plain.firstMatch(of: #/^(?:(?:ok|okay|oh|cool|great|nice|perfect|got it|alright),?\s+)*(?:thanks|thank you|thx|ty|cheers|bye|hi|hey|hello|yo|lol|haha|hmm+|wow|interesting|i see|got it|gracias|merci|danke)(?:\s+(?:you|man|bro|a lot|so much|anyway))*$/#) != nil
    }

    /// A yes that can't mean anything else, for what can't be taken back.
    var isClearYes: Bool {
        guard isYes else { return false }
        // "Yes, that one." "Yep, that's hers."
        let words = plain.split { !$0.isLetter && $0 != "'" }.map(String.init)
        if let first = words.first, Self.yeses.contains(first), words.allSatisfy({ Self.yeses.contains($0) || Self.afterYes.contains($0) }) { return true }
        return plain.wholeMatch(of: #/(?:(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|exactly|confirmed?|perfect|sounds good|please|please do|go ahead|go for it|do it|do that|send it|let's do it|that's right|si|sí|claro|dale|hazlo|oui|vas-y|ja|genau|mach das|sim|da|да|давай|好|好的|可以|是的?|👍)[\s,.!]*)+/#) != nil
    }

    private static let yeses: Set<String> = ["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "correct", "right", "exactly", "si", "s\u{ED}", "oui", "ja", "sim", "da", "да"]
    private static let afterYes: Set<String> = ["that", "that's", "thats", "it", "it's", "its", "this", "is", "the", "one", "same", "address", "wallet", "hers", "his", "her", "him", "theirs", "mine", "my", "please", "send", "there", "to", "go", "do", "mom's", "mom", "dad's", "dad"]

    /// For a question: whether it is about moving money from one coin to another.
    var isAboutMoving: Bool {
        plain.contains(#/\b(?:swap|buy|sell|trade|convert|exchange|put|move|turn|split|divide|spread|invest|spend|get|change|switch|rebalance|into|comprar?|vender?|cambiar?|acheter|vendre|kaufen|verkaufen|tauschen)\b/#)
    }

    /// Whether this coin is what they want to have: "to ETH", "into some ETH", "buy $50 of ETH".
    func aims(at coin: WalletCoin) -> Bool {
        let words = text.lowercased()
        return spoken(coin).contains { name in
            words.ranges(of: name).contains { range in
                guard range.upperBound == words.endIndex || !words[range.upperBound].isLetter else { return false }
                let before = words[..<range.lowerBound].split(whereSeparator: \.isWhitespace).reversed().drop { ["some", "more", "a", "bit", "of", "the", "my", "little"].contains($0) || $0.contains(where: \.isNumber) }
                // "For 90 dollars" is the price, and "for ether" the goal.
                let isPrice = words[..<range.lowerBound].split(whereSeparator: \.isWhitespace).last?.contains(where: \.isNumber) == true
                return before.first.map { ["to", "into", "buy", "buying", "get", "getting", "->", "=>", "\u{2192}"].contains($0) || !isPrice && ["for", "in"].contains($0) } ?? false
            }
        }
    }

    /// The coins they name, as something to have or to give. In "100 dollars of eth" nobody speaks of a dollar coin, and "not doge" and "instead of ETH" are about none.
    func named(_ coins: [WalletCoin]) -> [WalletCoin] {
        let words = OwnWords(text: text.lowercased().replacing(#/\$\s?[\d.,]+k?|(?:\d|\b(?:ten|twenty|thirty|forty|fifty|hundred|thousand))k?\s*(?:dollars?|bucks|usd)\b|\b(?:dollars?|bucks|usd)\s+(?=(?:worth\s+)?(?:of|in)\b)/#, with: " ").replacing(#/\b(?:not|no|except|but|without|than|instead\s+of)\s+(?:the\s+|my\s+|any\s+)?[\w\-]+/#) { $0.output.contains(where: \.isNumber) ? String($0.output) : " " }, isAsking: false)
        return coins.filter(words.names).map { coin in (coin, words.place(of: coin)) }.sorted { $0.1 < $1.1 }.map(\.0)
    }

    func namesAny(_ coins: [WalletCoin]) -> Bool { !named(coins).isEmpty }

    private func place(of coin: WalletCoin) -> String.Index { let plain = text.lowercased(); return spoken(coin).compactMap { plain.firstRange(of: $0)?.lowerBound }.min() ?? plain.endIndex }

    /// The coin they pay with, where they say so: "with my usdc", or the first one after "swap" or "sell".
    func payer(_ named: [WalletCoin]) -> WalletCoin? {
        let plain = text.lowercased()
        if let coin = named.first(where: { coin in spoken(coin).contains { name in plain.ranges(of: #/\b(?:with|from|using)\s+(?:my\s+|some\s+|the\s+|all\s+|\$?\d[\d.,]*k?\s+)*/#).contains { plain[$0.upperBound...].hasPrefix(name) } } }) { return coin }
        guard let verb = plain.firstRange(of: #/\b(?:swap|sell|convert|exchange|trade|turn|change|put|move|split|dump|spend|invest|pay)\b/#) else { return nil }
        return named.first { coin in spoken(coin).contains { plain[verb.upperBound...].contains($0) } }
    }

    var isSelling: Bool { text.lowercased().contains(#/\b(?:sell|selling|dump|cash\s+out)\b/#) }
    /// "Half of that".
    var isOfThat: Bool { text.lowercased().contains(#/\bof\s+(?:that|it|this)\b/#) }

    func counts(_ amount: Amount, in coin: WalletCoin) -> Bool { if case .coins(let value) = amount { MoneyRules.counts(value, in: coin, text) } else { false } }

    /// The amounts that can't be anything else. "Three coins", "3 ways" and "the top 2" count things, and a number in letters only counts as money with a
    /// coin behind it.
    func clearAmounts(_ coins: [WalletCoin]) -> [Amount] {
        let words = text.lowercased(), things = #/\b(?:top|first|last|next|best|biggest|these|those|other)\s+(\d+)\b|\b(\d+)\s*(?:coins?|tokens?|assets?|ways?|parts?|pieces?|things?|options?|choices?|times?|h|hours?|days?|weeks?|months?|years?|others?|different|equal|steps?|of\s+(?:them|those|these))\b/#
        let counted = words.matches(of: things).compactMap { ($0.1 ?? $0.2).flatMap { Decimal(string: String($0)) } }
        let digits = words.matches(of: #/\d[\d.,]*/#).compactMap { Digits.value(String($0.output).trimmingCharacters(in: .punctuationCharacters)) }
        return amounts.filter { amount in
            guard case .coins(let value) = amount else { return true }
            return coins.contains { counts(amount, in: $0) } || !counted.contains(value) && digits.contains { value == $0 || value == $0 * 1000 || value == $0 * 1_000_000 || value == $0 * 100 }
        }
    }

    /// "100 each".
    var isForEach: Bool { text.lowercased().contains(#/\b(?:each|apiece|a piece|per|every one|same|also|as well|another|jeweils|cada uno|chacun)\b/#) }
    /// "Split it three ways".
    var isSplit: Bool { text.lowercased().contains(#/\b(?:split|divide|spread|part|some\s+of|evenly|equally|equal parts|between|among|half and half|fifty fifty|50\/50|teile|reparte|divise)\b/#) }

    /// "Should I sell?" is one. "Can you sell half my ETH?" is a wish with good manners.
    private static func isQuestion(_ line: String) -> Bool {
        let plain = line.lowercased()
        let polite = #/^(?:(?:hey|hi|ok|okay|yo|so|and|now|then|well|please|pls|yes|yeah|sure),?\s+)*(?:(?:can|could|would|will) (?:you|u|we)(?: please| pls| just)?\s+|(?:please|pls|just|go ahead and|let's|lets|i want to|i wanna|i'd like to|i would like to|i need to|help me(?: to)?)\s+)?(?:swap|send|buy|sell|convert|exchange|trade|transfer|pay|withdraw|move|turn|change|put|set up|make|get me|switch)\b/#
        if plain.firstMatch(of: polite) != nil { return false }
        if plain.contains("?") { return true }
        let start = #/^(?:(?:hey|hi|ok|okay|yo|so|and|but|well|please|pls|um|uh),?\s+)*(?:what|whats|what's|why|how|who|whos|who's|when|where|which|is|are|was|were|does|do(?!\s+(?:it|that|this|the|both|all|half|one|so|\$?\d))|did|should|explain|tell me|look at|check|read|translate|summari[sz]e|analy[sz]e|describe|thoughts|any news|show me|can i|could i|got this|i got|i received|someone|somebody|this says|it says|they say|he says|she says)\b/#
        return plain.firstMatch(of: start) != nil
    }

    // MARK: Amounts

    enum Amount: Equatable, Sendable {
        case coins(Decimal)
        case dollars(Decimal)
        /// 0.5 is half of what they hold.
        case share(Decimal)
    }

    /// Every amount that is in the words. "1,000", "1k", "$50", "50 bucks", "ten", "half my sol", "25%", "all of it".
    var amounts: [Amount] { read.amounts }

    /// There is an amount in here that isn't for sure, or something that makes it another one: "1.500", "half a sol", "all but 5", "50 cents", "10 more". Then nobody guesses.
    var isUnclear: Bool { read.isUnclear }

    private var read: (amounts: [Amount], isUnclear: Bool) {
        // Digits inside an address or a hash are no amount.
        // And a list starts its lines with numbers, which "I'd only do 50. Want me to?" doesn't.
        var bare = text.replacing(#/(^|\n)[\s*\-]*\d{1,2}[.)](?=\s)/#) { String($0.1) }.split(whereSeparator: \.isWhitespace).filter { $0.count < 26 }.joined(separator: " ").lowercased()
        // A cap is an amount like any other.
        bare = bare.replacing(#/\b(?:no|not)\s+more\s+than\b|\bat\s+(?:most|least)\b|\bup\s+to\b/#, with: " ")
        var isUnclear = bare.contains(#/\b(?:half|quarter|third)\s+(?:an?|of\s+an?|\d)\b|\band\s+a\s+half\b|\d\s*\/\s*\d|\b(?:but|except|minus|without|leave|keep)\s+(?:for\s+)?\$?\d|\b\d[\d.,]*\s*(?:%\s*|usdc\s*)?(?:more|less|fewer)\b|\b(?:more|less)\s+than\b|\b(?:except|besides|double|twice|triple)\b|\b(?:but|keep|leave)\s+(?:for\s+)?(?:one|two|three|four|five|ten|half|some)\b|\b(?:below|under|above|hits|reaches|(?:falls|drops|goes)\s+(?:to|below|above))\s+\$?\d|\d(?:kk|o)\b|\d\s*(?:cents?|grand|pesos?|euros?|yen|reais|pounds?)\b|\d\s?[€£¥]|[€£¥]\s?\d/#)
        // A third is an amount, and the third is not.
        let thirds = bare.matches(of: #/\b(?:a|one|two)[ \-]thirds?\b/#).map { Amount.share(Decimal($0.output.hasPrefix("two") ? 2 : 1) / 3) }
        bare = bare.replacing(#/\b(?:a|one|two)[ \-]thirds?\b/#, with: " ")
        // "The second one", "option 2" and "all three" pick something. They are no amounts, and neither are "that's all" and "all your help".
        bare = bare.replacing(#/\b(?:first|second|third|fourth|last|other|next|that|this|which|the|another|top|bottom|middle|cheaper|safer|\d+(?:st|nd|rd|th))\s+ones?\b|\b\d+(?:st|nd|rd|th)\b|(?:\b(?:option|number|choice|plan)\s*|#)\d+\b|\ball\s+(?:of\s+(?:them|those|these)|two|three|four|five|\d)\b|\bboth(?:\s+of\s+them)?\b|\bthat's\s+(?:all|everything)\b|\b(?:all|everything)\s+(?:your|you|good|right|set)\b|\bfor\s+everything\b/#, with: " ")
        var found = thirds
        for match in bare.matches(of: #/(?:^|[\s(~=+\u{4E00}-\u{9FFF}])(\$|usd ?)?\s?(\d[\d.,]*\d|\d|\.\d+)\s?(?:(k|m|mil|million|thousand|hundred)\b)?(?![a-z]*\d)(\s?%| percent)?(\s?\$| ?(?:dollars?|bucks|usd)\b)?/#) {
            guard var value = Digits.value(String(match.2)) else { isUnclear = true; continue }
            switch match.3 {
            case "k", "thousand": value *= 1000
            case "m", "mil", "million": value *= 1_000_000
            case "hundred": value *= 100
            default: break
            }
            if match.4 != nil { found.append(.share(value / 100)) } else if match.1 != nil || match.5 != nil { found.append(.dollars(value)) } else { found.append(.coins(value)) }
        }
        for match in bare.matches(of: #/\b((?:(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\b[ \-]?)+)(dollars?|bucks|percent)?\b/#) {
            let words = match.1.split(whereSeparator: { " -".contains($0) }).map(String.init).filter { $0 != "a" }
            guard !words.isEmpty else { continue }
            guard let value = words == ["one"] ? 1 : Digits.spelled(words) else { isUnclear = true; continue }
            found.append(match.2 == "percent" ? .share(value / 100) : match.2 != nil ? .dollars(value) : .coins(value))
        }
        for word in bare.split(whereSeparator: { !$0.isLetter }).map(String.init) { if let share = Self.shares.first(where: { $0.0.contains(word) })?.1 { found.append(.share(share)) } }
        return (found, isUnclear)
    }

    /// In the languages most people here write in. A word that is missing only means one more question.
    private static let shares: [(Set<String>, Decimal)] = [
        (["all", "everything", "max", "maximum", "whole", "entire", "rest", "remaining", "todo", "toda", "todos", "tout", "toute", "tous", "alles", "tudo", "tutto", "всё", "все", "全部"], 1),
        (["half", "mitad", "moitié", "moitie", "hälfte", "halbe", "metade", "metà", "половину", "一半"], Decimal(string: "0.5")!), (["quarter", "cuarto", "quart", "viertel", "quarto"], Decimal(string: "0.25")!),
    ]

    // MARK: Names

    /// Whether they named this coin, by its ticker, its name or what people call it.
    func names(_ coin: WalletCoin) -> Bool { says(spoken(coin)) }
    private func spoken(_ coin: WalletCoin) -> [String] { ([coin.symbol, coin.name] + (Self.nicknames[coin.symbol] ?? [])).map { $0.lowercased() } }
    private func says(_ names: [String]) -> Bool {
        let plain = text.lowercased()
        return names.contains { name in
            !name.isEmpty && plain.ranges(of: name).contains { range in
                // Chinese goes on without a space: "25 USDC\u{5230}".
                func isWord(_ character: Character?) -> Bool { character.map { $0.isLetter && !("\u{4E00}"..."\u{9FFF}").contains($0) || $0.isNumber && !name.first!.isLetter } ?? false }
                return !isWord(range.lowerBound == plain.startIndex ? nil : plain[plain.index(before: range.lowerBound)]) && !isWord(range.upperBound == plain.endIndex ? nil : plain[range.upperBound])
            }
        }
    }

    static let nicknames: [String: [String]] = [
        "BTC": ["bitcoins", "xbt"], "ETH": ["ether", "eths"], "USDC": ["dollars", "dollar", "usd", "bucks", "stables", "stablecoins", "stablecoin", "cash"], "USDT": ["tether", "stables", "stablecoins", "stablecoin"],
        "GRAM": ["ton", "toncoin"], "DOGE": ["dogecoins"], "BNB": ["binance coin"], "XRP": ["ripple"], "TRX": ["tron"], "AVAX": ["avalanche"], "LTC": ["litecoins"], "SOL": ["sols"],
    ]

    static let places: [String: [String]] = [
        "eth": ["mainnet", "erc20", "erc-20"], "arb": ["arbitrum", "arbitrum one", "arb one"], "pol": ["matic"], "bsc": ["bnb", "bnb chain", "binance smart chain", "bep20", "bep-20"], "tron": ["trc20", "trc-20"],
    ]

    // MARK: Secrets

    /// Twelve wallet words in a row, or a private key. Such a message never leaves the phone.
    static func holdsSecret(_ message: String) -> Bool {
        if message.contains(#/(?i)ed25519:[1-9A-HJ-NP-Za-km-z]{80,}/#) || message.contains(#/\b[xyz]prv[1-9A-HJ-NP-Za-km-z]{100,}/#) { return true }
        // A key as Bitcoin, Stellar and Sui write it.
        if message.contains(#/\b[KL5][1-9A-HJ-NP-Za-km-z]{50,51}\b|\bS[A-Z2-7]{55}\b|\bsuiprivkey1[a-z0-9]{50,}/#) { return true }
        var run = 0
        // Numbers between them change nothing: "1. shoot 2. island".
        for word in message.lowercased().split(whereSeparator: { !$0.isLetter }) {
            run = Mnemonic.isValidWord(word: String(word)) ? run + 1 : 0
            if run >= 12 { return true }
        }
        return false
    }
}
