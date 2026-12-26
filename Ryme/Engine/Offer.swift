import Foundation

extension Offer {
    /// What one of each side is worth by somebody who has nothing to do with the quote. 1Click signs its own dollar figures and not `appFees`, so
    /// a fee that somebody on the way put in shows only beside another price.
    struct Beside: Equatable, Sendable {
        let from: Double, into: Double

        func loss(_ pays: Amount, _ gets: Amount) -> Double { 1 - (gets.value * into) / (pays.value * from) }
    }

    /// Adds the legs up and refuses what nobody should sign. `beside` is nil where there is no second price, and then 1Click's has to do.
    init(_ spend: Spend, account: String, source: CoinBalance, target: Coin, legs: [Leg], salt: Data?, beside: Beside?) throws(SpendProblem) {
        guard let held = source.amount, !legs.isEmpty,
              let pays = CoinBalance.total(legs.map(\.out), held.decimals),
              let gets = CoinBalance.total(legs.map(\.into), target.decimals),
              let atLeast = CoinBalance.total(legs.map(\.atLeast), target.decimals),
              let said = Self.loss(legs.map(\.quote)) else { throw .noPrice }
        let loss = max(said, beside?.loss(pays, gets) ?? said)
        guard loss <= Self.mostLoss else { throw .tooMuchLoss(loss) }
        id = UUID()
        self.spend = spend
        self.account = account
        self.legs = legs
        self.pays = .init(symbol: source.symbol, amount: pays, asset: source.coin == nil ? source.id : nil)
        self.gets = .init(symbol: target.symbol, amount: gets)
        self.atLeast = atLeast
        self.loss = loss
        seconds = legs.compactMap(\.quote.seconds).max() ?? 0
        self.salt = salt
        made = .now
    }

    /// The share of its value the whole spend gives up, by the dollar figures 1Click signed. When it has no price,
    /// the same asset going out and coming in can still be compared. Otherwise nil: a loss nobody can work out.
    static func loss(_ quotes: [Quote]) -> Double? {
        let dollars = quotes.compactMap { quote in quote.dollarsIn.flatMap { paid in quote.dollarsOut.map { (paid, $0) } } }
        if dollars.count == quotes.count, !quotes.isEmpty {
            return 1 - dollars.map(\.1).reduce(0, +) / dollars.map(\.0).reduce(0, +)
        }
        guard quotes.count == 1, quotes[0].request.origin == quotes[0].request.destination else { return nil }
        return 1 - Double(quotes[0].unitsOut) / Double(quotes[0].unitsIn)
    }
}

extension Offer {
    /// What the spend gives up in dollars, fees and price together. Nil when 1Click has no price for a side.
    var cost: Double? {
        let sides = legs.compactMap { leg in leg.quote.dollarsIn.flatMap { paid in leg.quote.dollarsOut.map { paid - $0 } } }
        return sides.count == legs.count ? max(0, sides.reduce(0, +)) : nil
    }

    /// Ryme's own part of the cost, in dollars. Nil when 1Click has no price for a side.
    var share: Double? {
        let parts = legs.compactMap { leg in leg.quote.dollarsIn.map { $0 * Double(leg.quote.share) / 10_000 } }
        return parts.count == legs.count ? parts.reduce(0, +) : nil
    }

    /// The same as a part of what goes out: 0.0025 is 0.25%.
    var shareRate: Double? {
        let paid = legs.compactMap(\.quote.dollarsIn).reduce(0, +)
        return share.flatMap { paid > 0 ? $0 / paid : nil }
    }

    /// What a send loses on the way, in the coin itself.
    var fee: Amount? {
        guard pays.symbol == gets.symbol, let arrives = gets.amount.rescaled(to: pays.amount.decimals), arrives.units <= pays.amount.units else { return nil }
        return Amount(units: pays.amount.units - arrives.units, decimals: pays.amount.decimals)
    }
}

extension Offer.Leg {
    /// The one transfer this leg signs: the asset and amount that were quoted, to the address 1Click signed.
    func transfer(from account: String) throws(QuoteProblem) -> Transfer {
        guard let address = quote.address else { throw .missing("depositAddress") }
        return Transfer(signer: account, receiver: address, asset: quote.request.origin, units: quote.unitsIn)
    }
}

extension Activity {
    init(_ offer: Offer, _ signed: [SignedTransfer], card: UUID?, instead: [UUID]) {
        var network: Network?, recipient: String?
        // The address that was quoted and checked, not the letters that were typed.
        if case .send(_, let place) = offer.spend.goal { (recipient, network) = (offer.legs[0].quote.request.recipient, place) }
        self.init(
            id: offer.id, account: offer.account, kind: network == nil ? .swap : .send, date: offer.legs[0].quote.signedAt,
            out: offer.pays, into: offer.gets, atLeast: offer.atLeast, network: network, recipient: recipient,
            legs: zip(offer.legs, signed).map { leg, transfer in
                Leg(
                    address: transfer.receiver, memo: leg.quote.memo, out: leg.out, into: leg.into, atLeast: leg.atLeast, nonce: transfer.nonce.text,
                    deadline: transfer.deadline, closes: leg.quote.deadline, hash: transfer.hash, state: .checking,
                    link: OneClick.page(transfer.receiver, memo: leg.quote.memo), receipt: leg.quote.receipt
                )
            },
            isUntold: true, card: card, instead: instead.isEmpty ? nil : instead
        )
    }

    /// Puts what really arrived in place of what was expected, once every leg is over.
    mutating func settle() {
        let landed = legs.filter { $0.state == .done }
        guard !landed.isEmpty, !legs.contains(where: \.state.isOpen), landed.allSatisfy({ $0.received != nil }),
              let total = CoinBalance.total(landed.compactMap(\.received), into.amount.decimals) else { return }
        into.amount = total
    }
}

extension Activity.Leg {
    /// Whether there is still something to find out. A closed deposit address is watched until 1Click's own end date,
    /// because an exchange can pay out late.
    func isOpen(at now: Date) -> Bool {
        state.isOpen || (state == .expired && now < closes ?? deadline)
    }

    /// What a deposit still lacks: all of it, or the rest when too little came.
    var missing: Amount {
        guard state == .short, let received, received.decimals == out.decimals, received.units < out.units else { return out }
        return Amount(units: out.units - received.units, decimals: out.decimals)
    }
}
