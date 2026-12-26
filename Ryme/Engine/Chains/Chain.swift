import Foundation
import WalletCore

/// Where a transaction can be looked up: the 21 networks money comes in on, and Hyperliquid's own chain.
enum Chain: String, CaseIterable, Sendable {
    case eth, base, arb, op, pol, avax, bsc, sol, near, btc, ltc, doge, bch, zec, tron, cardano, sui, aptos, xrp, ton, stellar
    case hyperliquid

    /// A chain's own coin.
    struct Coin: Sendable {
        let symbol: String, decimals: Int
        /// What DefiLlama knows it by.
        let price: String
    }

    static let evm: [Chain] = [.eth, .base, .arb, .op, .pol, .avax, .bsc]
    var isEVM: Bool { Self.evm.contains(self) }

    var network: Network? { Network(rawValue: rawValue) }
    init(_ network: Network) { self = Chain(rawValue: network.rawValue)! }

    var name: String { network?.name ?? "Hyperliquid" }
    var shown: WalletNetwork { network.map(WalletNetwork.init) ?? WalletNetwork(id: rawValue, name: name, canSend: false) }

    /// Finds a chain by the app's id for it or by its everyday name.
    static func named(_ text: String) -> Chain? {
        let wanted = text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        return Chain(rawValue: wanted) ?? nicknames[wanted] ?? allCases.first { $0.name.lowercased() == wanted }
    }

    private static let nicknames: [String: Chain] = [
        "ethereum mainnet": .eth, "mainnet": .eth, "erc20": .eth, "arbitrum one": .arb, "op mainnet": .op, "matic": .pol, "polygon pos": .pol,
        "bnb": .bsc, "bnb chain": .bsc, "binance smart chain": .bsc, "bep20": .bsc, "avalanche c-chain": .avax, "trx": .tron, "trc20": .tron,
        "xrpl": .xrp, "ripple": .xrp, "ada": .cardano, "xlm": .stellar, "apt": .aptos, "the open network": .ton, "near protocol": .near,
        "near intents": .near, "bcash": .bch, "hypercore": .hyperliquid, "hl": .hyperliquid,
    ]

    var coin: Coin {
        switch self {
        case .eth, .base, .arb, .op: Coin(symbol: "ETH", decimals: 18, price: "coingecko:ethereum")
        case .pol: Coin(symbol: "POL", decimals: 18, price: "coingecko:polygon-ecosystem-token")
        case .avax: Coin(symbol: "AVAX", decimals: 18, price: "coingecko:avalanche-2")
        case .bsc: Coin(symbol: "BNB", decimals: 18, price: "coingecko:binancecoin")
        case .sol: Coin(symbol: "SOL", decimals: 9, price: "coingecko:solana")
        case .near: Coin(symbol: "NEAR", decimals: 24, price: "coingecko:near")
        case .btc: Coin(symbol: "BTC", decimals: 8, price: "coingecko:bitcoin")
        case .ltc: Coin(symbol: "LTC", decimals: 8, price: "coingecko:litecoin")
        case .doge: Coin(symbol: "DOGE", decimals: 8, price: "coingecko:dogecoin")
        case .bch: Coin(symbol: "BCH", decimals: 8, price: "coingecko:bitcoin-cash")
        case .zec: Coin(symbol: "ZEC", decimals: 8, price: "coingecko:zcash")
        case .tron: Coin(symbol: "TRX", decimals: 6, price: "coingecko:tron")
        case .cardano: Coin(symbol: "ADA", decimals: 6, price: "coingecko:cardano")
        case .sui: Coin(symbol: "SUI", decimals: 9, price: "coingecko:sui")
        case .aptos: Coin(symbol: "APT", decimals: 8, price: "coingecko:aptos")
        case .xrp: Coin(symbol: "XRP", decimals: 6, price: "coingecko:ripple")
        case .ton: Coin(symbol: "GRAM", decimals: 9, price: "coingecko:the-open-network")
        case .stellar: Coin(symbol: "XLM", decimals: 7, price: "coingecko:stellar")
        case .hyperliquid: Coin(symbol: "USDC", decimals: 6, price: "coingecko:usd-coin")
        }
    }

    /// DefiLlama's word for the chain, in front of a token's contract.
    var pricePrefix: String? {
        switch self {
        case .eth: "ethereum"
        case .arb: "arbitrum"
        case .op: "optimism"
        case .pol: "polygon"
        case .sol: "solana"
        case .base, .avax, .bsc, .near, .tron, .sui, .aptos, .ton, .cardano, .stellar: rawValue
        default: nil
        }
    }

    /// A public page about a transaction. The hash went through `shape` first, so it can't lead anywhere else.
    func page(_ hash: String) -> URL? {
        guard self != .hyperliquid else { return URL(string: "https://app.hyperliquid.xyz/explorer/tx/\(hash)") }
        return network?.page(hash)
    }

    func addressPage(_ address: String) -> URL? {
        let base = switch self {
        case .eth: "https://etherscan.io/address/"
        case .base: "https://basescan.org/address/"
        case .arb: "https://arbiscan.io/address/"
        case .op: "https://optimistic.etherscan.io/address/"
        case .pol: "https://polygonscan.com/address/"
        case .avax: "https://snowtrace.io/address/"
        case .bsc: "https://bscscan.com/address/"
        case .sol: "https://solscan.io/account/"
        case .near: "https://nearblocks.io/address/"
        case .btc: "https://mempool.space/address/"
        case .ltc: "https://litecoinspace.org/address/"
        case .doge: "https://blockchair.com/dogecoin/address/"
        case .bch: "https://blockchair.com/bitcoin-cash/address/"
        case .zec: "https://blockchair.com/zcash/address/"
        case .tron: "https://tronscan.org/#/address/"
        case .cardano: "https://cardanoscan.io/address/"
        case .sui: "https://suiscan.xyz/mainnet/account/"
        case .aptos: "https://explorer.aptoslabs.com/account/"
        case .xrp: "https://livenet.xrpl.org/accounts/"
        case .ton: "https://tonviewer.com/"
        case .stellar: "https://stellar.expert/explorer/public/account/"
        case .hyperliquid: "https://app.hyperliquid.xyz/explorer/address/"
        }
        guard address.wholeMatch(of: /[0-9A-Za-z_\-.:]{2,128}/) != nil else { return nil }
        return URL(string: base + address)
    }

    // MARK: Hashes

    /// A transaction's id the way its own chain spells it, or nil when it can't be one here.
    func hash(_ text: String) -> String? {
        switch self {
        case _ where isEVM, .aptos, .hyperliquid:
            return text.wholeMatch(of: /0x[0-9a-fA-F]{64}/) == nil ? nil : text.lowercased()
        case .btc, .ltc, .doge, .bch, .zec, .tron, .cardano, .stellar:
            return text.wholeMatch(of: /[0-9a-fA-F]{64}/) == nil ? nil : text.lowercased()
        case .xrp:
            return text.wholeMatch(of: /[0-9a-fA-F]{64}/) == nil ? nil : text.uppercased()
        case .ton:
            if text.wholeMatch(of: /[0-9a-fA-F]{64}/) != nil { return text.lowercased() }
            guard text.wholeMatch(of: /[A-Za-z0-9_\-+\/]{43}=?/) != nil else { return nil }
            let plain = text.replacing("-", with: "+").replacing("_", with: "/")
            return Data(base64Encoded: plain.hasSuffix("=") ? plain : plain + "=").flatMap { $0.count == 32 ? $0.hex : nil }
        case .sol:
            guard text.wholeMatch(of: /[1-9A-HJ-NP-Za-km-z]{80,90}/) != nil else { return nil }
            return Base58.decodeNoCheck(string: text)?.count == 64 ? text : nil
        default:
            // NEAR and Sui.
            guard text.wholeMatch(of: /[1-9A-HJ-NP-Za-km-z]{40,44}/) != nil else { return nil }
            return Base58.decodeNoCheck(string: text)?.count == 32 ? text : nil
        }
    }

    /// One spelling for an address, so the same owner is never counted twice.
    func plain(_ address: String) -> String { isEVM || self == .hyperliquid || self == .aptos || self == .sui ? address.lowercased() : address }

    /// An address as a person sees it elsewhere.
    func pretty(_ address: String) -> String {
        if self == .bch { return address.replacing("bitcoincash:", with: "") }
        guard isEVM || self == .hyperliquid, address.wholeMatch(of: /0x[0-9a-fA-F]{40}/) != nil else { return address }
        return AnyAddress(string: address, coin: .ethereum)?.description ?? address
    }
}
