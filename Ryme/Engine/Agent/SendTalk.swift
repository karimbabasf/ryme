import Foundation

/// What goes on the card of a send: what their last message says in so many words, on top of the card it changes. The model has to have heard the same, and nothing it says by itself gets there.
struct SendTalk {
    private let rules: MoneyRules
    private var words: PlainWords
    /// The card their message changes, and one that is open, whether it does or not.
    private let old: SendDraft?, open: SendDraft?
    /// The message may be the text they were just speaking of. Or it comes late, after other talk, so nobody can tell what it says yes to.
    private let isATextOfOthers: Bool, isLate: Bool
    /// A sentence that can't be read, with another address in it than the one on the card. Then nobody is on the card, and that one is there to tap.
    private let bringsAddress: Bool

    init(_ rules: MoneyRules) {
        let before = rules.fresh.dropLast(), last = rules.fresh.last ?? "", own = OwnWords(last)
        func read(_ message: String) -> PlainWords { PlainWords(message, rules.coins, rules.networks) }
        // "30" right after the card is about it. After "How many days back?" it isn't.
        let card: SendDraft? = if case .send(let draft) = rules.standing { draft } else { nil }, changed = before.allSatisfy { read($0).isSmallTalk } ? card : nil
        var words = PlainWords(last, rules.coins, on: changed, rules.networks)
        isATextOfOthers = words.hasAddress && PlainWords.canBeATextOfOthers(after: before.last, rules.offer)
        if isATextOfOthers { words = PlainWords("", []) }
        // A yes to whatever the agent asked about the wish right before it. Who gets it and over which network they have to say again.
        if words.form == nil, own.isClearYes, let wish = before.last, !PlainWords.canBeATextOfOthers(after: before.dropLast().last, rules.offers.dropLast().last ?? nil) { words = read(wish).sum }
        isLate = words.form == nil && own.isClearYes && before.contains { read($0).form != nil }
        let given = words.form == nil && changed != nil ? Toolbox.given(in: last, after: before.last, rules.offer, rules.coins).filter { !MoneyRules.isSame($0, changed?.address ?? "") } : []
        bringsAddress = !given.isEmpty
        var old = words.form == .change || bringsAddress && !words.hasValues ? changed : nil
        if bringsAddress {
            old?.address = nil
            if let place = old?.network, !given.contains(where: { rules.networks($0).contains(place) }) { old?.network = nil }
        }
        (self.rules, self.words, self.old, open) = (rules, words, old, rules.isStandingOpen ? card : nil)
    }

    /// Why there is no card for it, where there is none.
    var refusal: String? {
        guard !isATextOfOthers else { return "They just spoke of something that somebody wrote, and this can be that text. Tell them what you think of it. If they want to send that themselves, they have to write it once more." }
        guard words.form == nil, !bringsAddress else { return nil }
        guard open == nil else { return asItWas }
        if isLate { return "They didn't ask for a send just now: there was other talk since, so a yes can be to anything, and no card was made. Nothing went wrong, so don't say that. Ask them to write the whole send once more in one message, with amount, coin, address and network." }
        return words.isSmallTalk || OwnWords(rules.fresh.last ?? "").isNo ? "They didn't ask for a send just now. Answer them." : nil
    }

    var asItWas: String {
        let empty = AgentCard.send(open ?? SendDraft()).open.map(\.name).joined(separator: ", ")
        return "Their card is in front of them as it was\(empty.isEmpty ? "" : ", EMPTY on it: \(empty)"), and they can change any part of it there. A send to somebody else comes after this one. Say that in one short line."
    }

    /// A card that says nothing new is not put up again.
    func isThere(_ draft: SendDraft) -> Bool {
        guard var open, !bringsAddress else { return false }
        open.known = draft.known
        return draft == open
    }

    /// The card, and what the agent has to tell them about it.
    func card(_ symbol: String?, to wanted: String?, network named: String?, amount text: String?) -> (draft: SendDraft, notes: [String]) {
        var draft = SendDraft(), notes: [String] = []
        /// What is said now counts if the model heard the same. What was on the card stays, also where the model leaves it out.
        func isHeard<Heard>(_ part: CardPart, _ heard: Heard?, _ isSame: (Heard) -> Bool) -> Bool { heard.map(isSame) ?? !words.says.contains(part) }

        let coin = words.says.contains(.coin) ? words.coin : old?.coin.flatMap { id in rules.coins.first { $0.id == id } }
        if let coin, isHeard(.coin, symbol, { (try? rules.coin($0))?.id == coin.id }) {
            if coin.balance > 0 { draft.coin = coin.id } else { notes.append("They hold no \(coin.symbol).") }
        }
        if words.hasBadAddress { notes.append("What they wrote as the address is none. A letter may be wrong, or it is a transaction.") }
        let address = words.address ?? old?.address
        if let address, isHeard(.address, wanted, { MoneyRules.isSame($0, address) }) {
            if rules.settings.onlyPaidBefore, !rules.paid.contains(where: { MoneyRules.isSame($0, address) }) { notes.append("Their settings allow sends only to people they have paid before, and this one is new.") } else { draft.address = address }
        }

        let homes = address.map(rules.networks), fitting = (homes ?? []).filter { place in place.canSend && coin?.networks.contains { $0.id == place.id } == true }
        if let network = words.says.contains(.network) ? words.network.map(WalletNetwork.init) : old?.network {
            let goes = coin?.networks.contains { $0.id == network.id } != false, isHome = homes?.contains { $0.id == network.id } != false
            if goes, isHome, network.canSend {
                if isHeard(.network, named, { Chain.named($0)?.rawValue == network.id }) { draft.network = network }
            } else if words.says.contains(.network) {
                // The one it could go over instead is theirs to pick. On an exchange's address for Base, money that comes in over Ethereum can be lost.
                notes.append("They said \(network.name), and " + (isHome ? "\(coin?.symbol ?? "that coin") can't go over it from here." : "that address is none on it.") + " Tell them, and that they pick another one on the card or ask for an address on another network.")
            }
        }
        // There is only one, and they named none, not on the card before either, unless somebody else gets it now.
        if draft.network == nil, !words.says.contains(.network), old?.network == nil || words.says.contains(.address), draft.coin != nil, draft.address != nil, fitting.count == 1 { draft.network = fitting[0] }

        // Twenty-five of one coin are not twenty-five of another.
        if coin == nil || draft.coin != nil, let amount = words.says.contains(.amount) ? words.amount : old?.amount.map({ .coins($0) }), let size = size(amount, coin, text, &notes) { draft.amount = size }
        return (draft, notes)
    }

    private func size(_ amount: OwnWords.Amount, _ coin: WalletCoin?, _ text: String?, _ notes: inout [String]) -> Decimal? {
        func units(_ amount: OwnWords.Amount) -> Decimal? {
            switch amount {
            case .coins(let value): value
            case .dollars(let value): coin.flatMap { $0.isDollar ? value : $0.price.flatMap { $0 > 0 ? value / $0 : nil } }
            case .share(let share): share == 1 ? coin?.balance : nil
            }
        }
        guard let size = units(amount) else { return nil }
        if let text {
            // The model may have turned the dollars into coins by itself.
            guard let heard = OwnWords(text: text, isAsking: false).amounts.first else { return nil }
            let room: Decimal = if case .coins = amount { 0 } else { size / 100 }
            guard heard == amount || units(heard).map({ abs($0 - size) <= room }) == true else { return nil }
        } else if words.says.contains(.amount) { return nil }
        guard let coin else { return size }
        let cut = size.rounded(coin.decimals, .down)
        return rules.isFine(cut, of: coin, left: coin.balance, &notes) ? cut : nil
    }
}
