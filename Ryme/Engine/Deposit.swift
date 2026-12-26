import Foundation

/// A one-time address from 1Click: the coin comes in on its own chain and lands in the wallet's balance. A refund
/// lands there too, because the sender is often an exchange that cannot be paid back.
enum Deposit {
    /// The band either side of the quoted amount. Same coin in and out, so it is room and not a price.
    private static let slippage = 100
    /// The same coin comes in and goes out, so losing more than this is a fee nobody asked for.
    static let mostLoss = 0.01
    /// An address that closes sooner than this is not worth showing.
    private static let shortestLife: TimeInterval = 30 * 60

    static func make(_ coin: Coin, _ asset: Coin.Asset, account: String, oneClick: OneClick) async throws -> Activity {
        let now = oneClick.now(), ends = now.addingTimeInterval(Wallet.addressLife)
        let least = try await least(asset.decimals) { _ = try await oneClick.quote(request(asset, $0, account: account, ends: ends, dry: true)) }
        let quote = try await oneClick.quote(request(asset, least, account: account, ends: ends, dry: false))
        try check(quote, on: asset.network, now: now)
        let money = Activity.Money(symbol: coin.symbol, amount: Amount(units: quote.unitsIn, decimals: asset.decimals))
        return Activity(
            id: UUID(), account: account, kind: .deposit, date: now, out: money, into: money, network: asset.network,
            legs: [.init(
                address: quote.address!, memo: quote.memo, out: money.amount, deadline: min(ends, quote.deadline!),
                closes: quote.deadline, state: .waiting, link: OneClick.page(quote.address!, memo: quote.memo), receipt: quote.receipt
            )]
        )
    }

    static func request(_ asset: Coin.Asset, _ units: UInt128, account: String, ends: Date, dry: Bool) -> QuoteRequest {
        QuoteRequest(
            dry: dry, kind: .flexible, origin: asset.arrives ?? asset.id, destination: asset.credits ?? asset.id, units: units, slippage: slippage,
            from: .origin, recipient: account, refundTo: account, needsMemo: asset.network.depositsNeedMemo, deadline: ends
        )
    }

    /// The smallest amount 1Click takes, found with dry quotes: a single unit is refused with the floor in its words.
    static func least(_ decimals: Int, ask: (UInt128) async throws -> Void) async throws -> UInt128 {
        var units: UInt128 = 1
        for _ in 0..<4 {
            do {
                try await ask(units)
                return units
            } catch let problem as OneClick.Problem {
                let next: UInt128? = switch problem.spendProblem(decimals: decimals) {
                case .tooSmall(let floor?): above(floor.units, decimals)
                // Bitcoin will not price one satoshi at all. Ask once more with an amount that names a floor.
                case .noPrice where units == 1: dust(decimals)
                default: nil
                }
                guard let next, next > units else { throw problem.spendProblem(decimals: decimals) ?? problem }
                units = next
            }
        }
        throw SpendProblem.noPrice
    }

    /// 1Click holds the low edge of the band to its floor, so a quote at the floor is refused. This lifts it by the
    /// band, then rounds up to two digits, which is a minimum a person can read and type.
    static func above(_ floor: UInt128, _ decimals: Int) -> UInt128? {
        let base = max(floor, dust(decimals))
        guard base < .max / 10_000 else { return nil }
        let kept = UInt128(10_000 - slippage), lifted = (base * 10_000 + kept - 1) / kept
        let step = UInt128.powerOfTen(max(0, String(lifted).count - 2)) ?? 1
        return (lifted + step - 1) / step * step
    }

    /// A millionth of the coin, and never so few units that rounding shows.
    private static func dust(_ decimals: Int) -> UInt128 { max(1000, UInt128.powerOfTen(max(0, decimals - 6)) ?? 1000) }

    static func check(_ quote: Quote, on network: Network, now: Date) throws {
        guard let address = quote.address, network.address(address) == address, (quote.memo != nil) == network.depositsNeedMemo else {
            throw QuoteProblem.strangeAddress
        }
        guard let deadline = quote.deadline, deadline.timeIntervalSince(now) >= shortestLife else { throw QuoteProblem.missing("deadline") }
        guard let said = Offer.loss([quote]) else { throw SpendProblem.noPrice }
        // The same coin in the same units on both sides, so what it really gives up can be counted, whatever 1Click says it is worth.
        let loss = max(said, 1 - Double(quote.unitsOut) / Double(quote.unitsIn))
        guard loss <= mostLoss else { throw SpendProblem.tooMuchLoss(loss) }
    }

    /// The address after one more answer from 1Click.
    static func learned(_ status: SwapStatus, _ leg: Activity.Leg, decimals: Int, now: Date) -> Activity.Leg {
        var leg = leg
        leg.state = state(status.stage, leg: leg, now: now)
        leg.received = received(status, decimals: decimals) ?? leg.received
        leg.found = status.deposited.flatMap { $0 > 0 ? Amount(units: $0, decimals: decimals) : nil } ?? leg.found
        if status.stage == .processing { leg.isConfirmed = true }
        if leg.landed == nil, ![.waiting, .expired].contains(leg.state) { leg.landed = status.updated ?? now }
        return leg
    }

    /// The address after a look at its own chain, while 1Click has not said anything yet.
    static func sighted(_ seen: ChainWatch.Sighting, _ leg: Activity.Leg, decimals: Int, now: Date) -> Activity.Leg {
        guard seen.units > 0 else { return leg }
        var leg = leg
        leg.found = Amount(units: seen.units, decimals: decimals)
        leg.landed = leg.landed ?? now
        if seen.isConfirmed { leg.isConfirmed = true }
        // 1Click takes a little less than it asked for, as far as the band goes.
        if seen.units >= leg.out.units / 10_000 * UInt128(10_000 - slippage) {
            leg.state = .moving
        } else {
            leg.state = .short
            leg.received = leg.found
        }
        return leg
    }

    static func state(_ stage: SwapStatus.Stage?, leg: Activity.Leg, now: Date) -> Activity.State {
        switch stage {
        case .done, .refunded: .done
        case .seen, .processing: .moving
        case .short: .short
        case .failed: .held
        case .waiting, nil:
            if leg.state == .waiting || leg.state == .expired { now > leg.deadline ? .expired : .waiting } else { leg.state }
        }
    }

    static func received(_ status: SwapStatus, decimals: Int) -> Amount? {
        let units = switch status.stage {
        case .done: status.unitsOut ?? status.deposited
        case .refunded: status.refunded
        case .short: status.deposited
        default: UInt128?.none
        }
        return units.map { Amount(units: $0, decimals: decimals) }
    }
}
