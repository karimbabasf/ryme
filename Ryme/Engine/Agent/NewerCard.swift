import Foundation

/// Which older cards a new one takes the place of. "Make it 30" is the same move with another number, and "also 30 to SOL" is a second one. With two cards open for one wish, both could be
/// approved. Only their words and the cards themselves decide this, and never the model. Where they leave it open, two different swaps are two swaps, and only one send stays open.
struct NewerCard {
    private enum Meaning { case change, another }

    private let turns: [SavedChat.Turn]
    /// What they said since the last card about money, the newest first. The agent's own words are among them where they said yes to them.
    private let said: [OwnWords]
    private let coins: [WalletCoin]
    /// What their last message plainly says about a send.
    private let send: PlainWords

    /// `turns` is the chat up to their last message.
    init(after turns: [SavedChat.Turn], coins: [WalletCoin]) {
        (self.turns, self.coins) = (turns, coins)
        send = PlainWords(turns.last(where: \.isMine)?.text ?? "", coins, on: SendDraft())
        said = Brain.fresh(turns).reversed().flatMap { message, offer in
            let words = OwnWords(message)
            return [words] + (words.isClearYes ? [offer].compactMap { $0.map(OwnWords.suggested) } : [])
        }
    }

    /// The cards it replaces, with those that these had replaced themselves: all of them stand for one wish, and that is paid once.
    func replaced(by card: AgentCard) -> [UUID] {
        // "No, show me my coins instead" is no other move.
        guard card.isMoney else { return [] }
        let cards = turns.flatMap(\.cards), gone = Set(cards.flatMap { $0.replaces ?? [] })
        // One that was approved goes its way, and one they said no to is closed already.
        func isUndecided(_ old: SavedChat.Card) -> Bool { old.card.isMoney && (old.outcome == nil || old.outcome == .failed) }
        let last = turns.lastIndex { $0.cards.contains(where: \.card.isMoney) }, open = cards.filter { isUndecided($0) && !gone.contains($0.id) }
        let closed = taken(by: card, from: open, last: last.map { turns[$0].cards.filter { old in open.contains { $0.id == old.id } } } ?? [], isSplit: last.map(isSplit) ?? false)
        return closed.flatMap { old in [old.id] + (old.replaces ?? []).filter { id in cards.contains { $0.id == id && isUndecided($0) } } }
    }

    private func taken(by card: AgentCard, from open: [SavedChat.Card], last: [SavedChat.Card], isSplit: Bool) -> [SavedChat.Card] {
        let sends = open.filter { if case .send = $0.card { true } else { false } }
        if case .send = card, !sends.isEmpty { return closed(sends, last) }
        let meaning = said.lazy.compactMap(Self.meaning).first
        guard meaning != .another else { return [] }
        let same = open.filter { Self.isSameMove($0.card, card) }
        // What else it can be about: the cards of the last answer, those that pay with the same coin first.
        let alike = last.filter { Self.isSwap($0.card) == Self.isSwap(card) }, sharing = alike.filter { Self.paid(by: $0.card) == Self.paid(by: card) }, pool = [sharing, alike].first { !$0.isEmpty } ?? last
        if !same.isEmpty {
            // "No, all of it to SOL" takes back the whole split, and "make the ETH one 20" a part of it.
            return isSplit && said.contains(where: \.takesAllBack) ? pool + same.filter { old in !pool.contains { $0.id == old.id } } : same
        }
        guard meaning == .change else { return said.contains(where: \.goesOn) ? [] : last.filter { isRedirected($0.card, to: card) } }
        let named = pool.filter { old in goal(of: old.card).map { coin in said.contains { $0.names(coin) } } == true }
        return named.isEmpty ? pool : named
    }

    /// One send is open at a time, or the one with the mistake on it could be approved as well. Only a whole send to somebody else is a second one, and a change is about the last.
    private func closed(_ sends: [SavedChat.Card], _ last: [SavedChat.Card]) -> [SavedChat.Card] {
        switch send.form {
        case .change: sends.filter { old in last.contains { $0.id == old.id } }
        case .send where !send.takesBack: sends.filter { old in if case .send(let draft) = old.card { draft.address.map { MoneyRules.isSame($0, send.address!) } ?? true } else { false } }
        default: sends
        }
    }

    /// One wish over several cards: they named fewer amounts than there are cards.
    private func isSplit(_ answer: Int) -> Bool {
        let cards = turns[answer].cards.filter(\.card.isMoney).count
        return cards > 1 && turns[..<answer].last(where: \.isMine).map { OwnWords($0.text).amounts.count < cards } == true
    }

    /// The same money somewhere else, or other money to the same place, and they never said that part again: it comes from the card that is there.
    private func isRedirected(_ old: AgentCard, to new: AgentCard) -> Bool {
        let hasAmount = said.contains { !$0.amounts.isEmpty }
        switch (old, new) {
        case (.swap(let old), .swap(let new)):
            return old.from == new.from ? old.pay == new.pay && !hasAmount : old.to == new.to && goal(of: .swap(new)).map { coin in !said.contains { $0.names(coin) } } == true
        default: return false
        }
    }

    private func goal(of card: AgentCard) -> WalletCoin? { if case .swap(let request) = card { coins.first { $0.id == request.to } } else { nil } }

    private static func isSwap(_ card: AgentCard) -> Bool { if case .swap = card { true } else { false } }
    private static func paid(by card: AgentCard) -> WalletCoin.ID? {
        switch card {
        case .swap(let draft): draft.from
        case .send(let draft): draft.coin
        default: nil
        }
    }

    /// From the same coin into the same one. Only the amount is another, or the older one was not filled in yet.
    private static func isSameMove(_ old: AgentCard, _ new: AgentCard) -> Bool {
        switch (old, new) {
        case (.swap(let old), .swap(let new)): old.from == new.from && (old.to == new.to || old.to == nil)
        default: false
        }
    }

    // MARK: Words

    private static func meaning(_ words: OwnWords) -> Meaning? {
        let text = words.text.lowercased()
        if text.contains(instead) { return .change }
        if text.contains(onTop) { return .another }
        return words.isNo || text.contains(#/^\W*(?:actually|sorry|oops|whoops|on\s+second\s+thought)\b/#) ? .change : nil
    }

    private static var instead: Regex<Substring> {
        #/\b(?:instead|rather|replace|i\s+meant?|(?:change|switch)\s+(?:it|that|the)|make\s+(?:it|that|them|this|the)|other\s+way\s+a?round|en\s+vez|en\s+lugar|mejor|au\s+lieu|plut[o\u{F4}]t|statt|stattdessen|lieber|invece|meglio|em\s+vez|melhor|вместо|лучше)\b|改成|换成|換成|而不是/#
    }

    private static var onTop: Regex<Substring> {
        #/\b(?:also|as\s+well|another|additional(?:ly)?|extra|one\s+more|on\s+top|in\s+addition|separate(?:ly)?|same\s+(?:for|with|in|into|to)|too(?=\W*(?:$|please\b|pls\b))|(?:\d[\d.,]*k?|some|bit|few)\s+(?:[a-z]+\s+)?more|tambi[e\u{E9}]n|adem[a\u{E1}]s|otr[oa]s?|aussi|encore|en\s+plus|auch|noch|weitere[nrs]?|anche|ancora|altr[oiae]|tamb[e\u{E9}]m|outr[oa]s?|ещё|еще|также|тоже)\b|^\W*plus\b|再|还|還|另外/#
    }
}

private extension OwnWords {
    /// "And SOL", "now SOL": it goes on from what is there, and takes nothing back.
    var goesOn: Bool { text.lowercased().contains(#/^\W*(?:and|now|next|then|y|ahora|luego|et|puis|und|jetzt|dann|e|и|теперь|потом)\b/#) }

    /// "No, SOL", "only BTC and ETH", "BTC and ETH instead". Not "the ETH one", and not "NEAR instead of ETH".
    var takesAllBack: Bool {
        let words = text.lowercased()
        return !words.contains(#/\bone\b|\binstead\s+of\b/#) && (isNo || words.contains(#/\b(?:instead|only|just|all|everything)\b/#))
    }
}
