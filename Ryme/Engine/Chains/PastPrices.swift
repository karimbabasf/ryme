import Foundation

/// What coins were worth at a moment, from DefiLlama. It also knows the name and the decimals of most tokens, so one
/// question answers three.
struct PastPrices: Sendable {
    struct Quote: Equatable, Sendable { let price: Decimal, symbol: String?, decimals: Int? }

    let web: Web

    /// By DefiLlama's key: "coingecko:ethereum", "base:0x8335...".
    func quotes(_ keys: [String], at date: Date?) async -> [String: Quote] {
        // The app's own coins first, in case somebody holds a hundred others.
        let known = keys.filter { $0.hasPrefix("coingecko:") }, all = (known + keys).uniqued(60)
        guard all.count > 30 else { return await ask(all, at: date) }
        async let rest = ask(Array(all.dropFirst(30)), at: date)
        return await ask(Array(all.prefix(30)), at: date).merging(await rest) { first, _ in first }
    }

    private func ask(_ keys: [String], at date: Date?) async -> [String: Quote] {
        guard !keys.isEmpty else { return [:] }
        let list = keys.map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/,"))) ?? $0 }.joined(separator: ",")
        let isPast = date.map { Date().timeIntervalSince($0) > 600 } ?? false
        let page = isPast ? "historical/\(Int(min(date!.timeIntervalSince1970, 4_200_000_000)))/\(list)?searchWidth=4h" : "current/\(list)?searchWidth=4h"
        guard case .object(let rows)? = try? await web.get("https://coins.llama.fi/prices/\(page)", keep: isPast ? .seconds(3600) : .seconds(60), timeout: 5)["coins"] else { return [:] }
        return rows.compactMapValues { row in
            // A price nobody is sure of is no price.
            guard let price = row["price"]?.fraction, price > 0, row["confidence"]?.double ?? 1 >= 0.5 else { return nil }
            return Quote(price: price, symbol: Foreign.symbol(row["symbol"]?.text), decimals: row["decimals"]?.whole)
        }
    }

    /// The app's own coins, by the name the price service keeps for each.
    static func key(_ coin: WalletCoin.ID) -> String? { ids[coin].map { "coingecko:" + $0 } }

    private static let ids = [
        "BTC": "bitcoin", "ETH": "ethereum", "SOL": "solana", "NEAR": "near", "USDC": "usd-coin", "USDT": "tether", "XRP": "ripple", "BNB": "binancecoin",
        "DOGE": "dogecoin", "TRX": "tron", "ADA": "cardano", "ZEC": "zcash", "LINK": "chainlink", "XLM": "stellar", "BCH": "bitcoin-cash", "LTC": "litecoin",
        "SUI": "sui", "AVAX": "avalanche-2", "GRAM": "the-open-network", "AAVE": "aave", "UNI": "uniswap", "ARB": "arbitrum", "APT": "aptos", "PEPE": "pepe", "SHIB": "shiba-inu",
    ]
}
