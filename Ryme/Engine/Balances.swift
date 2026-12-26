import Foundation

/// Everything on the home screen, read at one moment.
struct BalanceSheet: Equatable, Sendable, Codable {
    let account: String
    /// What is held, the most valuable first, then every other coin the app offers.
    let coins: [CoinBalance]
    let read: Date
    /// Whether 1Click's list and Hyperliquid answered. If not, a number only they have says nothing about the coin.
    let hasList: Bool
    let hasMarkets: Bool

    /// Something held that this read can put no number on because a service was silent.
    var hasHoles: Bool {
        coins.contains { row in
            guard !row.parts.isEmpty, row.amount == nil || row.price == nil else { return false }
            return !hasList || (!hasMarkets && row.coin?.market != nil)
        }
    }
}

/// One line on the home screen: a coin, and every asset it is held as.
struct CoinBalance: Identifiable, Equatable, Sendable, Codable {
    struct Part: Equatable, Sendable, Codable {
        let asset: String
        let amount: Amount
    }

    /// The coin's symbol, or the asset's own id when the app does not offer it.
    let id: String
    /// Nil for something held that is not in the coin table.
    let coin: Coin?
    let symbol: String
    let name: String
    /// Largest first, and none when the coin is not held.
    let parts: [Part]
    /// Exact, across parts with different decimals. Nil when nobody says how many decimals the asset has.
    let amount: Amount?
    /// What one is worth in dollars. Nil when there is no price, which is not the same as worthless.
    let price: Double?
    /// Over 24 hours, as a fraction. Nil for coins with no market, and when nobody said.
    let change: Double?

    var dollars: Double? {
        guard let amount, let price else { return nil }
        return amount.value * price
    }
}

extension CoinBalance {
    /// One row per coin. Only ids in the coin table are grouped: 1Click's own labels put WETH with ETH and vault shares
    /// with USDC.
    static func rows(_ holdings: [String: UInt128], tokens: [Token], markets: [String: Market]) -> [CoinBalance] {
        let listed = Dictionary(tokens.map { ($0.id, $0) }) { first, _ in first }
        var rows: [CoinBalance] = [], parts: [Coin: [Part]] = [:]
        for (asset, units) in holdings where units > 0 {
            if let coin = CoinTable.coin(holding: asset), let decimals = coin.assets.first(where: { $0.id == asset })?.decimals {
                parts[coin, default: []].append(Part(asset: asset, amount: Amount(units: units, decimals: decimals)))
            } else {
                rows.append(stranger(asset, units, listed[asset]))
            }
        }
        func row(_ coin: Coin, _ held: [Part]) -> CoinBalance {
            CoinBalance(
                id: coin.symbol, coin: coin, symbol: coin.symbol, name: coin.name, parts: held.sorted { $0.amount.value > $1.amount.value },
                amount: total(held.map(\.amount), coin.decimals), price: price(of: coin, listed, markets),
                change: (coin.market ?? coin.dollarPair).flatMap { markets[$0] }?.change
            )
        }
        rows += parts.map { row($0, $1) }
        rows.sort { a, b in
            let worth = (a.dollars ?? -1, b.dollars ?? -1)
            return worth.0 == worth.1 ? a.id < b.id : worth.0 > worth.1
        }
        return rows + CoinTable.all.filter { parts[$0] == nil }.map { row($0, []) }
    }

    static func price(of coin: Coin, _ listed: [String: Token], _ markets: [String: Market]) -> Double? {
        coin.market.flatMap { markets[$0] }.map { $0.price / (coin.marketUnits ?? 1) } ?? listed[coin.receives]?.price
    }

    static func total(_ amounts: [Amount], _ decimals: Int) -> Amount? {
        amounts.reduce(Amount.zero(decimals)) { sum, amount in
            guard let sum, let units = amount.rescaled(to: decimals)?.units else { return nil }
            let (total, overflow) = sum.units.addingReportingOverflow(units)
            return overflow ? nil : Amount(units: total, decimals: decimals)
        }
    }

    /// Something held that the app does not offer, under its own name and its chain, so no stranger passes for a coin in the table.
    private static func stranger(_ asset: String, _ units: UInt128, _ token: Token?) -> CoinBalance {
        let amount = Amount(units: units, decimals: token?.decimals ?? 0)
        let chain = token.map { Network(rawValue: $0.blockchain)?.name ?? $0.blockchain }
        return CoinBalance(
            id: asset, coin: nil, symbol: token?.symbol ?? asset, name: token.map { "\($0.symbol) on \(chain!)" } ?? asset,
            parts: [Part(asset: asset, amount: amount)], amount: token == nil ? nil : amount, price: token?.price, change: nil
        )
    }
}
