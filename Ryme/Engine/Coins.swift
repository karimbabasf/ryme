import Foundation

/// One coin as a person knows it, held as one or more assets inside NEAR Intents.
struct Coin: Identifiable, Hashable, Sendable, Codable {
    struct Asset: Hashable, Sendable, Codable {
        let id: String
        let network: Network
        let decimals: Int
        /// What 1Click calls it on the way in, when that is not its id. Asked by its id, a Bitcoin deposit comes back
        /// signed under this name, and then the signature does not match.
        let arrives: String?
        /// The asset a deposit on this network becomes, when it is not this one.
        let credits: String?
        /// Held, but never offered as a network to receive or send on.
        let `internal`: Bool?

        var isOffered: Bool { `internal` != true }
    }

    let symbol: String
    let name: String
    /// The name many still know it by. Said beside the new one wherever a coin is picked.
    let formerly: String?
    /// What else somebody may type to find it.
    let alsoCalled: [String]?
    /// The Hyperliquid market, or nil for a dollar coin.
    let market: String?
    /// What Kraken calls a dollar coin against real dollars. Its chart and its day come from there.
    let dollarPair: String?
    /// How many coins one unit of that market is: kPEPE is a thousand PEPE.
    let marketUnits: Double?
    /// The asset a swap into this coin asks for.
    let receives: String
    let assets: [Asset]

    var id: String { symbol }
    /// The most decimals any of its assets has, so every one of them fits in a typed amount.
    var decimals: Int { assets.map(\.decimals).max() ?? 0 }

    var received: Asset { assets.first { $0.id == receives }! }

    func asset(on network: Network) -> Asset? { assets.first { $0.network == network && $0.isOffered } }
    var receiveNetworks: [Network] { assets.filter(\.isOffered).map(\.network) }
    var sendNetworks: [Network] { receiveNetworks.filter(\.canSend) }
}

/// The coins the app offers, each id checked by hand against its issuer's contract. Anything else held still shows.
enum CoinTable {
    static let all: [Coin] = {
        guard let url = Bundle.main.url(forResource: "coins", withExtension: "json"),
              let coins = try? JSONDecoder().decode([Coin].self, from: Data(contentsOf: url)),
              coins.allSatisfy({ coin in coin.assets.contains { $0.id == coin.receives } }) else {
            preconditionFailure("The coin table is missing or damaged")
        }
        return coins
    }()

    private static let byAsset = Dictionary(uniqueKeysWithValues: all.flatMap { coin in coin.assets.map { ($0.id, coin) } })

    static func coin(holding asset: String) -> Coin? { byAsset[asset] }
    static func coin(_ symbol: String) -> Coin? { all.first { $0.symbol == symbol } }
}
