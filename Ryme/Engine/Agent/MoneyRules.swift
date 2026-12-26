import Foundation

/// Decides whether the agent may put a swap or a send in front of somebody. The model only names things. Every number and
/// every address on a card comes out of the person's own words or their wallet, and this is where that is made sure of. A swap stays inside the
/// wallet, so there the agent may choose and suggest. A send can't be taken back, so its address never comes from anybody else.
/// It can't move anything: what it gives back is a filled-in question that still takes a tap and a face.
struct MoneyRules: Sendable {
    /// Why there is no card. Written for the model, so it can ask for the right thing.
    struct Refusal: Error, Equatable, Sendable { let reason: String }

    /// The person's messages since the last card about money, oldest first. One wish makes one card.
    let fresh: [String]
    /// All of their messages in this chat.
    let all: [String]
    let coins: [WalletCoin]
    /// Whoever has really got something from them.
    var paid: [String] = []
    var settings = AgentSettings.Values()
    /// Whether words of strangers are in this chat, as far back as the model sees it or read since the person last spoke.
    var sawOutside = false
    /// What the agent said right before each of the fresh messages, unless it came with a card about money.
    var offers: [String?] = []
    /// Before the last one of them.
    var offer: String? {
        get { offers.last ?? nil }
        set { offers = Array(repeating: nil, count: max(0, fresh.count - 1)) + [newValue] }
    }
    /// The card about money before their fresh messages, with what they changed on it by hand, unless they approved it. Those messages can change it.
    var standing: AgentCard?
    /// It is there to be approved, or several are. Not when they said yes or no to it.
    var isStandingOpen = false
    /// The swaps it has already filled in for this very message.
    var placed: [SwapDraft] = []
    /// The networks an address can be valid on.
    var networks: @Sendable (String) -> [WalletNetwork] = Network.networks(of:)

    /// A card, and what the agent has to tell them about a part of it that stays empty.
    typealias Filled<Draft> = (draft: Draft, notes: [String])

    // MARK: Swap

    /// The money stays in the wallet, so what the person leaves open the agent may choose. What they said is not its to change, and where strangers have a say it chooses nothing.
    func swap(from: String, to: String, amount: String) throws(Refusal) -> Filled<SwapDraft> {
        guard settings.allowsSwaps else { throw Refusal(reason: "The person turned swaps off for you in Settings. Tell them, and that they can swap from the wallet itself.") }
        let heard = try coin(from), getting = try coin(to), last = OwnWords(fresh.last ?? "")
        guard heard.id != getting.id else { throw Refusal(reason: "Both sides are the same coin.") }
        guard getting.isOffered else { throw Refusal(reason: "\(getting.symbol) can be sold here, and not bought.") }
        // Nobody wants a card after "any news?" or "no thanks".
        guard last.isAsking ? last.isAboutMoving || !last.amounts.isEmpty : last.isYes || last.isNo && (!last.amounts.isEmpty || coins.contains { last.names($0) }) else {
            throw Refusal(reason: "They didn't ask for a swap. Answer them, and if one fits, suggest it and ask.")
        }
        let talk = [last] + agreedOffer + agreed(fresh.dropLast()).reversed(), isOpen = !sawOutside && !last.hasOthers
        let old: SwapDraft? = if case .swap(let draft) = standing { draft } else { nil }
        // "25 more usdc to Ada" is for somebody called Ada.
        guard old != nil || !agreedOffer.isEmpty || talk.contains(where: \.isAboutMoving) || !isForSomebody(getting) else {
            throw Refusal(reason: "They said nothing of swapping, and \(getting.symbol) is also what somebody can be called. If they want to send, call send. If you can't tell, ask them which of the two they mean.")
        }

        var draft = SwapDraft(from: heard.id, to: nil, pay: nil), notes: [String] = []
        let goals = talk.lazy.map { sides($0).to }.first { !$0.isEmpty }
        if let goals { draft.to = goals.contains(getting) ? getting.id : nil } else if let old { draft.to = old.to == getting.id ? old.to : nil } else if isOpen, last.isAboutMoving || !last.namesAny(coins) { draft.to = getting.id }
        // Who pays is never put right here: one of the two heard wrong, and only they know which.
        let payers = talk.lazy.map({ sides($0).from }).first { $0.contains(heard) || $0.count == 1 } ?? old.flatMap { old in coins.first { $0.id == old.from } }.map { [$0] }
        if let payers {
            guard payers.contains(heard) else {
                throw Refusal(reason: "It isn't clear which coin they pay with: \(heard.symbol) or \(payers.map(\.symbol).joined(separator: ", ")). Ask them, in one short line.\(old == nil ? "" : " To turn the card around, they can tap the arrows on it.")")
            }
        } else if !isOpen || !isStandingOpen && !last.isAboutMoving && last.namesAny(coins) { throw Refusal(reason: "They have not said what they pay with. Ask them.") }
        let paying = coins.first { $0.id == draft.from }!
        guard draft.to != paying.id, draft.to != nil || agreedOffer.isEmpty || last.namesAny(coins) else { throw Refusal(reason: "They said yes to nothing that can be swapped. Ask them which coin.") }
        guard paying.balance > 0 else { throw Refusal(reason: "They hold no \(paying.symbol). Say what they do hold.") }
        // Their own words named what pays, not a suggestion of the agent's.
        let isNamed = talk.lazy.filter { !agreedOffer.contains($0) }.map { sides($0).from }.first { !$0.isEmpty } == [paying]
        draft.pay = pay(
            amount, of: paying, for: getting, talk, old: old?.from == paying.id ? old?.pay : nil, isOpen: isOpen, isNamed: isNamed, isSplit: goals.map { $0.filter { $0.id != paying.id }.count > 1 } ?? (isOpen && old == nil), &notes
        )
        return (draft, notes)
    }

    /// The coins a message can mean for each side, and none for a side it says nothing about.
    private func sides(_ words: OwnWords) -> (from: [WalletCoin], to: [WalletCoin]) {
        let named = words.named(coins), goals = named.filter { $0.isOffered && words.aims(at: $0) }
        guard !named.isEmpty else { return ([], []) }
        let first = words.payer(named) ?? (goals.isEmpty ? nil : named.prefix { !goals.contains($0) }.first), amounts = words.clearAmounts(coins)
        // "50 USDC to ETH and 1 SOL to BTC": each coin with a number on it pays.
        let payers = named.filter { coin in !goals.contains(coin) && (coin == first || first != nil && amounts.contains { words.counts($0, in: coin) }) }
        if payers.isEmpty { return (goals.isEmpty && named.count > 1 ? named : [], named) }
        let rest = named.filter { !payers.contains($0) }
        // Who sells and names no other coin wants dollars.
        return (payers, rest.isEmpty && words.isSelling ? [try? coin("usd")].compactMap { $0 } : rest)
    }

    /// How much a swap pays, in whole coins. The newest word about it counts, and nil is for what can't be read or isn't theirs.
    private func pay(_ text: String, of coin: WalletCoin, for other: WalletCoin, _ talk: [OwnWords], old: Decimal?, isOpen: Bool, isNamed: Bool, isSplit: Bool, _ notes: inout [String]) -> Decimal? {
        let used = placed.filter { $0.from == coin.id }.reduce(0) { $0 + ($1.pay ?? 0) }, left = coin.balance - used
        /// Whatever coin it was said in.
        func units(_ amount: OwnWords.Amount, in words: String) -> Decimal? {
            switch amount {
            case .share(let share): AmountEntry.part(share, of: coin.balance, decimals: coin.decimals)
            case .dollars(let value): coin.isDollar ? value : coin.price.flatMap { $0 > 0 ? value / $0 : nil }
            case .coins(let value):
                if !Self.counts(value, in: coin, words), let counted = coins.first(where: { Self.counts(value, in: $0, words) }) { coin.price.flatMap { price in price > 0 ? counted.price.map { value * $0 / price } : nil } } else { value }
            }
        }
        func clear(_ words: OwnWords) -> [Decimal] {
            let all = words.clearAmounts(coins), isOurs = all.contains { words.counts($0, in: coin) }
            return all.filter { amount in !isOurs || words.counts(amount, in: coin) || !coins.contains { words.counts(amount, in: $0) } }.compactMap { units($0, in: words.text) }
        }
        var talk = picksByNumber ? Array(talk.dropFirst()) : talk, isSplit = isSplit
        func heard(_ symbol: String) -> Decimal? { OwnWords("use " + text).amounts.first.flatMap { $0 == .share(1) ? left : units($0, in: "use \(text) \(symbol)") } }
        guard var source = talk.firstIndex(where: { $0.isUnclear || !clear($0).isEmpty }) else {
            guard let wanted = heard(coin.symbol) else { return nil }
            if let old { return wanted == old ? old : nil }
            // A part is the agent's suggestion, and all of it is never its own idea. Who named what pays and no amount means all of it ("swap my ETH to SOL").
            return isOpen && (wanted < coin.balance || isNamed && wanted == left) ? fitted(wanted, left, coin, &notes) : nil
        }
        // "Should I swap 100 USDC?", then "ETH is at $2,000, up 1%. Want me to?", then "yes": where none of the agent's numbers is an amount, what they wrote themselves is what they said yes to.
        if let offer = agreedOffer.first, talk[source] == offer, let wanted = heard(coin.symbol), !clear(offer).contains(where: { abs($0 - wanted) <= $0 / 100 }) {
            talk[source] = withoutFacts(offer, left: coin.balance - wanted)
            if !talk[source].isUnclear, clear(talk[source]).isEmpty {
                guard let own = talk[(source + 1)...].firstIndex(where: { $0.isUnclear || !clear($0).isEmpty }) else { return nil }
                (source, isSplit) = (own, false)
            }
        }
        guard !talk[source].isUnclear else { return nil }
        var said = clear(talk[source])
        // "Half of that" is half of what was talked about. "Half" alone is that or half of what they have, and only clear when both are the same.
        if said.count == 1, case .share(let share)? = talk[source].clearAmounts(coins).first, share < 1, !talk[source].names(coin), let whole = talk[(source + 1)...].lazy.compactMap({ clear($0).first }).first ?? old {
            if talk[source].isOfThat { said = [whole * share] } else if whole * share != said[0] { return nil }
        }
        guard let most = said.max(), let wanted = OwnWords("use " + text).amounts.first.flatMap({ $0 == .share(1) ? left : units($0, in: "use \(text) \(talk[source].counts($0, in: other) ? other.symbol : coin.symbol)") }) else { return nil }
        let room = Decimal(string: "1.01")!, isForEach = talk[...source].contains(where: \.isForEach)
        // The model rounds. What they said is what goes on the card, or a part of it when it goes over several coins.
        guard let pay = said.first(where: { abs($0 - wanted) <= $0 / 100 }) ?? (isSplit || talk[source].isSplit ? wanted : nil), pay <= most * room, isForEach || used + pay <= said.reduce(0, +) * room else { return nil }
        return fitted(pay, left, coin, &notes)
    }

    /// The agent's suggestion without the numbers that only say how things stand: a price, what they hold and what would be left of it, its share of the wallet, how far it went. "2,500" can be read in two ways,
    /// and to know a price again either will do.
    private func withoutFacts(_ offer: OwnWords, left: Decimal) -> OwnWords {
        let total = coins.reduce(0) { $0 + ($1.value ?? 0) }, shares = total > 0 ? coins.compactMap(\.value).filter { $0 > 0 }.map { $0 / total } : []
        let facts = coins.filter { !$0.isDollar }.compactMap(\.price) + coins.filter { $0.balance > 0 }.flatMap { [$0.balance, $0.value ?? 0] } + [total, left]
        let text = offer.text.replacing(#/(?i)\b(?:up|down|rose|fell|gained|lost|dropped)\s+(?:by\s+)?(?:about\s+|around\s+|nearly\s+)?\d[\d.,]*\s?%|[+\-\u{2212}]\d[\d.,]*\s?%|\d[\d.,]*\s?%\s+(?:up|down|higher|lower|today|this\s+week|over)\b/#, with: " ")
            .replacing(#/\$?(\d[\d.,]*\d|\d)(\s?%)?/#) { match in
                let number = Digits.value(String(match.1)) ?? Decimal(string: String(match.1).replacing(",", with: ""), locale: Locale(identifier: "en_US_POSIX")) ?? 0
                let isFact = match.2 != nil ? shares.contains { abs($0 * 100 - number) <= 1 } : facts.contains { $0 > 0 && abs($0 - number) <= $0 / 100 }
                return isFact ? " " : String(match.0)
            }
        return OwnWords(text: text, isAsking: false)
    }

    /// Within what they have. A hair more than that means all of it.
    private func fitted(_ pay: Decimal, _ left: Decimal, _ coin: WalletCoin, _ notes: inout [String]) -> Decimal? {
        let cut = (pay > left && pay <= left * Decimal(string: "1.01")! ? left : pay).rounded(coin.decimals, .down)
        return isFine(cut, of: coin, left: left, &notes) ? cut : nil
    }

    /// Coins that are also what people are called. In capitals they are the coin.
    private static let people: Set<String> = ["ada", "pepe", "ton", "uni", "link", "gram"]

    /// A word for sending, or the coin written like a name.
    private func isForSomebody(_ coin: WalletCoin) -> Bool {
        let message = fresh.last ?? ""
        return PlainWords.isAboutSending(message)
            || OwnWords(message).named(coins).contains(coin) && message.split { !$0.isLetter }.contains { Self.people.contains($0.lowercased()) && $0 != $0.uppercased() && OwnWords(text: String($0), isAsking: false).names(coin) }
    }

    /// The agent's suggestion, if it asked for a yes and got one, or a choice, or "no, SOL instead".
    private var agreedOffer: [OwnWords] {
        guard let offer, offer.contains("?"), let last = fresh.last.map({ OwnWords($0) }), last.isYes || last.isNo && last.namesAny(coins) else { return [] }
        return [.suggested(offer)]
    }

    /// "2", after a list that has a line with that number.
    var picksByNumber: Bool {
        guard let offer, let last = fresh.last?.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)), last.count == 1, last.allSatisfy(\.isNumber) else { return false }
        return offer.split(separator: "\n").contains { $0.drop { " *-".contains($0) }.starts(with: last + ".") || $0.drop { " *-".contains($0) }.starts(with: last + ")") }
    }

    // MARK: Send

    /// Money that leaves is gone, so nothing on this card is a guess, and nothing is the agent's choice. See `SendTalk`.
    func send(_ symbol: String?, to address: String?, network: String?, amount: String?) throws(Refusal) -> Filled<SendDraft> {
        guard settings.allowsSends else { throw Refusal(reason: "The person turned sends off for you in Settings. Tell them, and that they can send from the wallet itself.") }
        let talk = SendTalk(self)
        if let why = talk.refusal { throw Refusal(reason: why) }
        let filled = talk.card(symbol, to: address, network: network, amount: amount)
        guard !talk.isThere(filled.draft) else { throw Refusal(reason: talk.asItWas) }
        return filled
    }

    static func isSame(_ a: String, _ b: String) -> Bool { !a.isEmpty && (a == b || a.hasPrefix("0x") && a.count == 42 && a.lowercased() == b.lowercased()) }

    // MARK: Amounts

    /// Their messages that count as a wish: what they said themselves, and what they asked about if they agreed to it later.
    private func agreed(_ messages: some Sequence<String>) -> [OwnWords] {
        let words = messages.map { OwnWords($0) }
        return words.indices.filter { index in !words[index].isAsking || words[(index + 1)...].contains(where: \.isYes) || index == words.count - 1 && OwnWords(fresh.last ?? "").isYes }.map { words[$0] }
    }

    /// "0.1 ETH" or "0.1 of my ether", for telling which side an amount is counted in.
    static func counts(_ value: Decimal, in coin: WalletCoin, _ text: String) -> Bool {
        let plain = text.lowercased()
        for name in [coin.symbol, coin.name] {
            for range in plain.ranges(of: name.lowercased()) where range.upperBound == plain.endIndex || !plain[range.upperBound].isLetter {
                let before = plain[..<range.lowerBound].replacing(#/(?:of|in|my|worth)?\s*$/#, with: "").replacing(#/(?:of|in|my|worth)?\s*$/#, with: "")
                if let last = before.split(separator: " ").last, OwnWords("use " + String(last)).amounts.contains(.coins(value)) { return true }
            }
        }
        return false
    }

    /// Whether there is enough of it, and whether it is within the limit they set for the agent.
    func isFine(_ amount: Decimal, of coin: WalletCoin, left: Decimal, _ notes: inout [String]) -> Bool {
        guard amount > 0 else { return false }
        if amount > left { notes.append("They hold \(coin.balance.coins) \(coin.symbol)\(left < coin.balance ? ", and \((coin.balance - left).coins) of it is on the other cards" : ""), which is less than that. Tell them.") } else if let most = settings.mostPerMove {
            if coin.price.map({ amount * $0 <= most }) != true { notes.append("They set a limit of \(most.dollars) per move for you, and this is \(coin.price == nil ? "a coin without a price, so it can't be checked" : "over it"). Tell them, and that they can change it in Settings.") } else { return true }
        } else { return true }
        return false
    }

    // MARK: Coins

    private static let otherNames = ["ton": "gram", "toncoin": "gram", "wnear": "near", "weth": "eth", "dollars": "usdc", "usd": "usdc", "wbtc": "btc", "ether": "eth", "ripple": "xrp"]

    /// One of the wallet's coins, by its ticker or name. Something held under a ticker that an app coin has is never taken for it.
    func coin(_ text: String) throws(Refusal) -> WalletCoin {
        let wanted = text.trimmingCharacters(in: CharacterSet(charactersIn: "$ ")).lowercased()
        func find(_ word: String) -> WalletCoin? {
            coins.first { $0.isOffered && ($0.id.lowercased() == word || $0.name.lowercased() == word) } ?? coins.first { $0.id.lowercased() == word } ?? coins.first { $0.symbol.lowercased() == word && $0.balance > 0 }
        }
        guard let coin = find(wanted) ?? Self.otherNames[wanted].flatMap(find) else {
            throw Refusal(reason: "This wallet has no \(Foreign.symbol(text) ?? "such coin"). It has: \(coins.filter(\.isOffered).map(\.symbol).joined(separator: ", ")).")
        }
        return coin
    }
}
