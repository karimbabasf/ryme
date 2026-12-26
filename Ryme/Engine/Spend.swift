import Foundation

/// What a person asks for: some of a coin, turned into another coin or sent to an address.
struct Spend: Equatable, Sendable {
    enum Goal: Equatable, Sendable {
        case swap(into: Coin)
        case send(to: String, on: Network)
    }

    /// The balance row it comes from: a coin's symbol, or an asset id for one the app does not offer.
    let from: String
    /// Nil spends everything.
    let amount: Amount?
    let goal: Goal
    /// In hundredths of a percent.
    var slippage = 50
}

enum SpendProblem: Error, Equatable {
    case nothingToSpend
    case notEnough
    /// Not an address on that network, or one with a mistake in it.
    case badAddress
    /// This wallet itself: its own NEAR address, or a deposit address, which takes one deposit and closes.
    case ownDepositAddress
    /// The contract of a token, on this network or another. Coins sent to it are gone.
    case tokenContract
    /// Exchanges need a memo there and it cannot be sent.
    case networkNotSupported
    case sameCoin
    /// Nobody will trade this right now, or at this size.
    case noPrice
    /// 1Click brings nothing to this network right now.
    case paused(Network)
    /// Under what the network takes. In the coin's own units when 1Click names it.
    case tooSmall(Amount?)
    /// Gives up more than 3% of its value to fees and price. The fraction lost.
    case tooMuchLoss(Double)
    /// The price fell past the minimum that was on screen. Show a new one.
    case priceMoved
    /// The quote has waited too long. Ask again.
    case stale
    case alreadySent
    /// The coin's last move has no answer yet and could still run until then. A second one could be the same money twice.
    case unsettled(until: Date)
    /// The coin's last move got no answer and may have gone after all. Said once, then the same ask goes through.
    case lastMayHaveGone
}

/// What a spend costs and brings, priced by 1Click. A live one can be confirmed and a dry one only shown.
struct Offer: Equatable, Sendable, Identifiable {
    struct Leg: Equatable, Sendable {
        let quote: Quote
        let out: Amount
        let into: Amount
        let atLeast: Amount
    }

    /// Give up more than this and it is refused: fees hidden on the way show up here, inside what 1Click signed.
    static let mostLoss = 0.03
    /// How long a live offer may wait for a Face ID.
    static let freshFor: Duration = .seconds(120)

    let id: UUID
    let spend: Spend
    let account: String
    let legs: [Leg]
    let pays: Activity.Money
    let gets: Activity.Money
    /// The minimum that 1Click signed for. Below it the money comes back instead.
    let atLeast: Amount
    /// The fraction of its value this gives up, fees and price together.
    let loss: Double
    let seconds: Int
    /// The contract's salt, read with a live offer.
    let salt: Data?
    let made: ContinuousClock.Instant

    var isLive: Bool { salt != nil }
    var isFresh: Bool { made.duration(to: .now) <= Self.freshFor }
}

extension Spend {
    /// Which assets pay and how much each. Fewest first: one that covers it, and `preferred` before the rest. When it
    /// takes several they share in proportion, because a last sliver would be too small to send by itself.
    static func split(_ parts: [CoinBalance.Part], _ amount: Amount, preferred: [String]) throws(SpendProblem) -> [CoinBalance.Part] {
        let held = parts.compactMap { part in part.amount.rescaled(to: amount.decimals).map { (part: part, units: $0.units) } }
        guard amount.units > 0 else { throw .nothingToSpend }
        let ordered = held.sorted { a, b in
            let ranks = (preferred.firstIndex(of: a.part.asset) ?? .max, preferred.firstIndex(of: b.part.asset) ?? .max)
            return ranks.0 == ranks.1 ? a.units > b.units : ranks.0 < ranks.1
        }
        if let one = ordered.first(where: { $0.units >= amount.units }) {
            guard let cut = amount.rescaled(to: one.part.amount.decimals), !cut.isZero else { throw .nothingToSpend }
            return [.init(asset: one.part.asset, amount: cut)]
        }
        var chosen: [(part: CoinBalance.Part, units: UInt128)] = [], total: UInt128 = 0
        for next in held.sorted(by: { $0.units > $1.units }) where total < amount.units {
            chosen.append(next)
            total += next.units
        }
        guard total >= amount.units else { throw .notEnough }
        var left = amount.units
        var shares = chosen.map { next in
            let cut = Amount(units: next.units.part(amount.units, of: total), decimals: amount.decimals).rescaled(to: next.part.amount.decimals)!
            left -= cut.rescaled(to: amount.decimals)!.units
            return cut
        }
        // What the cuts left over goes to the first assets with room for it.
        for (index, next) in chosen.enumerated() where left > 0 {
            let room = next.part.amount.units - shares[index].units
            let extra = min(room, Amount(units: left, decimals: amount.decimals).rescaled(to: shares[index].decimals)!.units)
            shares[index] = Amount(units: shares[index].units + extra, decimals: shares[index].decimals)
            left -= Amount(units: extra, decimals: shares[index].decimals).rescaled(to: amount.decimals)!.units
        }
        return zip(chosen, shares).filter { !$0.1.isZero }.map { .init(asset: $0.0.part.asset, amount: $0.1) }
    }

    /// Where the far side of the spend lands, checked before anything is asked or signed.
    static func receiver(_ goal: Goal, tokens: [Token], ownAddresses: Set<String>) throws(SpendProblem) -> String? {
        guard case .send(let text, let network) = goal else { return nil }
        guard network.canSend else { throw .networkNotSupported }
        guard let address = network.address(text) else { throw .badAddress }
        guard !ownAddresses.contains(network.place(address)) else { throw .ownDepositAddress }
        guard !tokens.contains(where: { $0.contract.map(network.place) == network.place(address) }) else { throw .tokenContract }
        return address
    }
}

extension OneClick.Problem {
    /// The words for a way that is closed, whatever the amount. While a network is paused every quote to it gets them.
    var isClosed: Bool {
        guard case .refused(400, let words) = self else { return false }
        return words.contains(/pair is not available/.ignoresCase())
    }

    /// What a refused quote means for the spend, or nil when it is not about the spend.
    func spendProblem(decimals: Int) -> SpendProblem? {
        guard case .refused(let status, let words) = self, status == 400 else { return nil }
        if words.contains(/too low/.ignoresCase()) {
            // A whole number of base units. Anything with a point or a comma in it is not guessed at.
            let least = words.firstMatch(of: /at least\s+(\d{1,38})(?![\d.,_])/.ignoresCase())
            return .tooSmall(least.flatMap { UInt128(digits: String($0.1)) }.map { Amount(units: $0, decimals: decimals) })
        }
        if words.contains(/recipient is not valid/.ignoresCase()) { return .badAddress }
        if words.contains(/no liquidity|failed to get quote|pair is not available/.ignoresCase()) { return .noPrice }
        return nil
    }
}
