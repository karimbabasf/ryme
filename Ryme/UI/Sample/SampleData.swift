#if DEBUG
import Foundation

enum SampleData {
    static let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor"
        .split(separator: " ").map(String.init)

    static let balances: [WalletCoin.ID: Decimal] = [
        "btc": dec("0.05263117"), "eth": dec("1.250400000000000001"), "sol": dec("8.412"), "zec": dec("2.1"),
        "usdc": dec("812.4"), "near": dec("120.5"), "link": dec("12.04"), "doge": 640, "pepe": 1_250_000,
    ]

    static let coins: [WalletCoin] = [
        coin("btc", "Bitcoin", 8, "97412.08", "0.0214", [bitcoin]),
        coin("eth", "Ethereum", 18, "3412.55", "0.0087", [ethereum, base, arbitrum]),
        coin("sol", "Solana", 9, "187.32", "-0.0163", [solana]),
        coin("zec", "Zcash", 8, "412.1", "0.0541", [zcash]),
        coin("usdc", "USD Coin", 6, "1", "0.0001", [base, solana, ethereum, arbitrum, near], isDollar: true),
        coin("near", "NEAR", 24, "2.87", "-0.0072", [near]),
        coin("link", "Chainlink", 18, "18.2", "0.0119", [ethereum]),
        coin("doge", "Dogecoin", 8, "0.1432", "-0.0308", [dogecoin]),
        coin("pepe", "Pepe", 18, "0.00001234", "0.0462", [ethereum]),
        coin("usdt", "Tether", 6, "1", "0", [ethereum, tron, solana, ton], isDollar: true),
        coin("xrp", "XRP", 6, "2.31", "0.0044", [xrp]),
        coin("bnb", "BNB", 18, "884.2", "0.0102", [bnb]),
        coin("sui", "Sui", 9, "3.18", "-0.0211", [sui]),
        coin("gram", "Gram", 9, "2.94", "0.0031", [ton], formerly: "TON", alsoCalled: ["TON", "Toncoin"]),
        coin("avax", "Avalanche", 18, "24.61", "0.0178", [avalanche]),
        coin("arb", "Arbitrum", 18, "0.4127", "-0.0094", [arbitrum]),
        coin("op", "Optimism", 18, "0.7318", "0.0063", [optimism]),
        coin("ltc", "Litecoin", 8, "108.44", "0.0027", [litecoin]),
        coin("bch", "Bitcoin Cash", 8, "534.9", "-0.0058", [bitcoinCash]),
        coin("ada", "Cardano", 6, "0.6241", "0.0136", [cardano]),
        coin("trx", "Tron", 6, "0.2874", "0.0019", [tron]),
        coin("uni", "Uniswap", 18, "7.92", "-0.0147", [ethereum]),
        coin("aave", "Aave", 18, "214.3", "0.0225", [ethereum]),
        coin("pol", "Polygon", 18, "0.2216", "-0.0035", [polygon]),
        coin("hype", "Hyperliquid", 8, "38.75", "0.0317", [hyperliquid]),
        coin("shib", "Shiba Inu", 18, "0.00000912", "-0.0189", [ethereum]),
        coin("xlm", "Stellar", 7, "0.1213", "0.0041", [stellar]),
    ]

    static let history: [WalletActivity] = [
        WalletActivity(id: "a1", kind: .received(dec("0.041"), coin: "btc"), date: ago(days: 2, hours: 3), status: .done),
        WalletActivity(id: "a2", kind: .swap(paid: 1200, from: "usdc", got: dec("0.01163117"), to: "btc"), date: ago(days: 0, hours: 5), status: .done),
        WalletActivity(id: "a3", kind: .swap(paid: 900, from: "usdc", got: dec("0.2634"), to: "eth"), date: ago(days: 4, hours: 1), status: .done),
        WalletActivity(id: "a4", kind: .sent(dec("1.5"), coin: "sol", to: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", network: solana), date: ago(days: 1, hours: 6), status: .refunded),
        WalletActivity(id: "a5", kind: .received(dec("2912.4"), coin: "usdc"), date: ago(days: 6, hours: 2), status: .done),
        WalletActivity(id: "a6", kind: .received(dec("120.5"), coin: "near"), date: ago(days: 8, hours: 4), status: .done),
    ]

    /// With `-paid`: two people who got something, one of them over Base at the address of every other sample.
    static let paid: [WalletActivity] = [
        WalletActivity(id: "a7", kind: .sent(40, coin: "usdc", to: address(on: base), network: base), date: ago(days: 1, hours: 2), status: .done, arrived: 40),
        WalletActivity(id: "a8", kind: .sent(15, coin: "usdc", to: "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", network: arbitrum), date: ago(days: 5, hours: 2), status: .done, arrived: 15),
    ]

    static func chart(for coin: WalletCoin, range: WalletChartRange) -> [WalletPricePoint] {
        guard let price = coin.price, let dayChange = coin.dayChange else { return [] }
        let (seconds, change): (Double, Double) = switch range {
        case .hour: (3_600, 0.0031)
        case .day: (86_400, dayChange.asDouble)
        case .week: (604_800, 0.046)
        case .month: (2_592_000, -0.071)
        case .year: (31_536_000, 0.38)
        }
        if coin.isDollar {
            return (0..<120).map { index in
                let off = Decimal([0, -1, -2, -1, 0, 1, 0][index / 18]) / 10_000, date = Date.now.addingTimeInterval(-seconds * (1 - Double(index) / 119))
                return WalletPricePoint(date: date, price: 1 + off)
            }
        }
        let count = 120
        let end = price.asDouble
        let start = end / (1 + change)
        var noise = SeededNoise(seed: coin.id.unicodeScalars.reduce(UInt64(range.rawValue.count) &* 7_919) { $0 &* 31 &+ UInt64($1.value) } &+ UInt64(seconds))
        var walk = [0.0]
        for _ in 1..<count { walk.append(walk[walk.count - 1] * 0.97 + noise.next()) }
        let size = max(abs(change), 0.01) * end * 0.16
        let last = walk[count - 1]
        return walk.enumerated().map { index, step in
            let t = Double(index) / Double(count - 1)
            let value = index == count - 1 ? end : start + (end - start) * t + (step - last * t) * size
            return WalletPricePoint(date: .now.addingTimeInterval(-seconds * (1 - t)), price: Decimal(value))
        }
    }

    static func networks(for address: String) -> [WalletNetwork] {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        return switch text {
        case _ where text.wholeMatch(of: /0x[0-9a-fA-F]{40}/) != nil: [ethereum, base, arbitrum, optimism, bnb, polygon, avalanche, hyperliquid]
        case _ where text.wholeMatch(of: /bc1[02-9ac-hj-np-z]{39,59}|[13][1-9A-HJ-NP-Za-km-z]{25,34}/) != nil: [bitcoin]
        case _ where text.wholeMatch(of: /T[1-9A-HJ-NP-Za-km-z]{33}/) != nil: [tron]
        case _ where text.wholeMatch(of: /D[1-9A-HJ-NP-Za-km-z]{33}/) != nil: [dogecoin]
        case _ where text.wholeMatch(of: /t1[1-9A-HJ-NP-Za-km-z]{33}/) != nil: [zcash]
        case _ where text.wholeMatch(of: /[a-z0-9_-]+\.near|[0-9a-f]{64}/) != nil: [near]
        case _ where text.wholeMatch(of: /r[1-9A-HJ-NP-Za-km-z]{24,34}/) != nil: [xrp]
        case _ where text.wholeMatch(of: /[EU]Q[A-Za-z0-9_\-]{46}/) != nil: [ton]
        case _ where text.wholeMatch(of: /[1-9A-HJ-NP-Za-km-z]{43,44}/) != nil: [solana]
        default: []
        }
    }

    static func address(on network: WalletNetwork) -> String {
        switch network.id {
        case "btc": "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"
        case "sol": "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
        case "near": "98793cd91a3f870fb126f66285808c7e094afcfc4eda8a970f6648cdf0dbd6de"
        case "doge": "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L"
        case "trx": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
        case "zec": "t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU"
        case "ton": "UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG"
        case "stellar": "GDJ4JZXZELZD737NVFORH4PSSQDWFDZTKW3AIDKHYQG23ZXBPDGGQBJK"
        default: "0x52908400098527886E0F7030069857D2E4169EE7"
        }
    }

    private static let bitcoin = WalletNetwork(id: "btc", name: "Bitcoin")
    private static let ethereum = WalletNetwork(id: "eth", name: "Ethereum")
    private static let base = WalletNetwork(id: "base", name: "Base")
    private static let arbitrum = WalletNetwork(id: "arb", name: "Arbitrum")
    private static let optimism = WalletNetwork(id: "op", name: "Optimism")
    private static let solana = WalletNetwork(id: "sol", name: "Solana", exchangeName: "Solana (SPL)")
    private static let stellar = WalletNetwork(id: "stellar", name: "Stellar", canSend: false)
    private static let near = WalletNetwork(id: "near", name: "NEAR")
    private static let zcash = WalletNetwork(id: "zec", name: "Zcash")
    private static let dogecoin = WalletNetwork(id: "doge", name: "Dogecoin")
    private static let tron = WalletNetwork(id: "trx", name: "Tron")
    private static let xrp = WalletNetwork(id: "xrp", name: "XRP Ledger", canSend: false)
    private static let bnb = WalletNetwork(id: "bnb", name: "BNB Chain")
    private static let sui = WalletNetwork(id: "sui", name: "Sui")
    private static let ton = WalletNetwork(id: "ton", name: "TON")
    private static let avalanche = WalletNetwork(id: "avax", name: "Avalanche")
    private static let litecoin = WalletNetwork(id: "ltc", name: "Litecoin")
    private static let bitcoinCash = WalletNetwork(id: "bch", name: "Bitcoin Cash")
    private static let cardano = WalletNetwork(id: "ada", name: "Cardano")
    private static let polygon = WalletNetwork(id: "pol", name: "Polygon")
    private static let hyperliquid = WalletNetwork(id: "hype", name: "Hyperliquid")

    private static func coin(
        _ id: String, _ name: String, _ decimals: Int, _ price: String, _ change: String,
        _ networks: [WalletNetwork], isDollar: Bool = false, formerly: String? = nil, alsoCalled: [String] = []
    ) -> WalletCoin {
        WalletCoin(
            id: id, symbol: id.uppercased(), name: name, decimals: decimals, networks: networks,
            hasChart: true, balance: 0, price: dec(price), dayChange: dec(change), isDollar: isDollar, formerly: formerly, alsoCalled: alsoCalled
        )
    }

    private static func dec(_ text: String) -> Decimal { Decimal(string: text)! }

    private static func ago(days: Double, hours: Double) -> Date {
        .now.addingTimeInterval(-(days * 24 + hours) * 3600)
    }
}

private struct SeededNoise {
    private var state: UInt64
    init(seed: UInt64) { state = seed | 1 }

    /// Between -1 and 1.
    mutating func next() -> Double {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return Double(state >> 33) / Double(UInt64(1) << 30) - 1
    }
}
#endif
