import Foundation
import WalletCore

/// The chains money comes in on and goes out to, by the name 1Click's token list gives each.
enum Network: String, Codable, CaseIterable, Sendable {
    case eth, base, arb, op, pol, avax, bsc, sol, near, btc, ltc, doge, bch, zec, tron, cardano, sui, aptos, xrp, ton, stellar

    var name: String {
        switch self {
        case .eth: "Ethereum"
        case .base: "Base"
        case .arb: "Arbitrum"
        case .op: "Optimism"
        case .pol: "Polygon"
        case .avax: "Avalanche"
        case .bsc: "BNB Smart Chain"
        case .sol: "Solana"
        case .near: "NEAR"
        case .btc: "Bitcoin"
        case .ltc: "Litecoin"
        case .doge: "Dogecoin"
        case .bch: "Bitcoin Cash"
        case .zec: "Zcash"
        case .tron: "Tron"
        case .cardano: "Cardano"
        case .sui: "Sui"
        case .aptos: "Aptos"
        case .xrp: "XRP Ledger"
        case .ton: "TON"
        case .stellar: "Stellar"
        }
    }

    /// What an exchange's withdraw screen calls it, where that differs: the pick on that screen is where deposits get lost.
    var exchangeName: String {
        switch self {
        case .eth: "Ethereum (ERC-20)"
        case .bsc: "BNB Smart Chain (BEP-20)"
        case .tron: "Tron (TRC-20)"
        case .sol: "Solana (SPL)"
        case .arb: "Arbitrum One"
        case .op: "Optimism (OP Mainnet)"
        case .avax: "Avalanche (C-Chain)"
        case .pol: "Polygon (POS)"
        default: name
        }
    }

    /// Exchanges tell deposits apart by a memo on these two, and 1Click cannot carry one, so money sent there could be lost.
    /// They do on TON as well, but there the address itself can be asked about (`TonMemo`).
    var canSend: Bool { ![.xrp, .stellar].contains(self) }

    /// Whether a deposit address here only works together with its memo.
    var depositsNeedMemo: Bool { self == .stellar }

    /// The address as it should be sent to, or nil when it is not one on this network. 1Click gives a normal quote
    /// for some mistyped addresses, so every checksum an address carries is checked here.
    func address(_ typed: String) -> String? {
        var text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        // Nothing but printable ASCII: wallet-core stops reading at a NUL and would approve whatever follows one.
        guard text.utf8.allSatisfy({ (0x21...0x7E).contains($0) }) else { return nil }
        // QR codes carry these in capitals, which mean the same.
        if [.btc, .ltc, .bch, .cardano].contains(self), text == text.uppercased() { text = text.lowercased() }
        guard text.wholeMatch(of: form) != nil, !Self.nobody.contains(text.lowercased()) else { return nil }
        // These three carry no checksum, so their form is all there is to check.
        if [.near, .sui, .aptos].contains(self) { return text }
        guard let known = AnyAddress(string: text, coin: coin) else { return nil }
        // Any capital in an EVM address means it carries a checksum, which wallet-core does not hold it to.
        if isEVM, text != text.lowercased(), text != known.description { return nil }
        return text
    }

    /// One spelling per place: the same TON address can be written in several ways.
    func place(_ address: String) -> String {
        guard self == .ton, let bytes = Data(base64Encoded: address.replacing("-", with: "+").replacing("_", with: "/")), bytes.count == 36 else { return address.lowercased() }
        return Data(bytes.dropFirst().prefix(33)).hex
    }

    /// The public page about a payment on this network. The hash is 1Click's word, so it is only let into a link it
    /// cannot lead anywhere else.
    func page(_ hash: String) -> URL? {
        guard hash.wholeMatch(of: /[0-9A-Za-z_\-+\/=]{8,128}/) != nil else { return nil }
        return URL(string: CoinTypeConfiguration.getTransactionURL(type: coin, transactionID: hash))
    }

    private var isEVM: Bool { [.eth, .base, .arb, .op, .pol, .avax, .bsc].contains(self) }

    /// Good addresses with nobody behind them, and the contract that holds everybody's money. What is sent there is gone.
    private static let nobody: Set = [
        "0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead", "11111111111111111111111111111111", Ledger.contract,
    ]

    private var coin: CoinType {
        switch self {
        case .eth: .ethereum
        case .base: .base
        case .arb: .arbitrum
        case .op: .optimism
        case .pol: .polygon
        case .avax: .avalancheCChain
        case .bsc: .smartChain
        case .sol: .solana
        case .near: .near
        case .sui: .sui
        case .aptos: .aptos
        case .btc: .bitcoin
        case .ltc: .litecoin
        case .doge: .dogecoin
        case .bch: .bitcoinCash
        case .zec: .zcash
        case .tron: .tron
        case .cardano: .cardano
        case .xrp: .xrp
        case .ton: .ton
        case .stellar: .stellar
        }
    }

    /// The forms this app pays. wallet-core also takes ones that lose money: Bitcoin versions and lengths anyone can
    /// spend from, the old Bitcoin Cash form that is a Bitcoin address too, Cardano staking keys, Sui and Aptos
    /// addresses as NEAR ones, and a lone 0x1.
    private var form: Regex<Substring> {
        switch self {
        case .btc: /[13].+|bc1q.+|bc1p.{58}/
        case .ltc: /[LM].+|ltc1q.+|ltc1p.{58}/
        case .bch: /(?:bitcoincash:)?[qp].+/
        case .zec: /t[13].+/
        case .cardano: /addr1[qzyxvw].+/
        case .xrp: /r.+/
        case .ton: /[A-Za-z0-9_\-]{48}/
        case .sui, .aptos: /0x[0-9a-fA-F]{64}/
        // The 64 hex characters of a key, or a named mainnet account. Not the 0x form NEAR would also allow.
        case .near: /[0-9a-f]{64}|(?=.{1,64}$)[a-z0-9]+(?:[\-_.][a-z0-9]+)*\.(?:near|tg)/
        default: /.+/
        }
    }

    /// The networks an address could belong to, for a pasted address to narrow the choice.
    static func sendable(to text: String) -> [Network] {
        allCases.filter { $0.canSend && $0.address(text) != nil }
    }
}
