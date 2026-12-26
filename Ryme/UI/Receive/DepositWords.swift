import Foundation

/// What somebody has to know about an address before they pay to it or pass it on. The page and the agent's card say the same.
struct DepositWords {
    let deposit: WalletDeposit
    let coin: WalletCoin
    var arrival: WalletActivity?

    var came: Decimal? {
        if case .received(let came?, _)? = arrival?.kind { return came }
        return deposit.came
    }

    /// The least to send, or what is still missing.
    var least: Decimal? {
        if case .short(let missing, _)? = arrival?.status { return missing }
        return deposit.minimum
    }

    private var symbol: String { coin.symbol }
    private var network: String { deposit.network.longName }
    private var amount: String? { least.map(coin.exactAmount) }

    /// All of it in the first sentence on the page, because what stands under the code is out of sight on a small phone.
    var rule: String {
        switch (deposit.life, amount) {
        case (.once, let least?): String(localized: "Only send \(symbol) on the \(network) network, at least \(least). Anything else can be lost. This address works once, so don't save it.")
        case (.once, nil): String(localized: "Only send \(symbol) on the \(network) network. Anything else can be lost. This address works once, so don't save it.")
        case (.permanent, let least?): String(localized: "Only send \(symbol) on the \(network) network, at least \(least). Anything else can be lost.")
        case (.permanent, nil): String(localized: "Only send \(symbol) on the \(network) network. Anything else can be lost.")
        }
    }

    /// For a coin that comes in and can't leave: said before anybody pays.
    var staysIn: String? {
        coin.networks.contains(where: \.canSend) ? nil : String(localized: "You can swap \(symbol) here, but not send it out yet.")
    }

    /// For whoever pays. The address stands alone on the first line, and the end has its time zone, because theirs can be another.
    var shared: String {
        let address = deposit.memo.map { String(localized: "\(deposit.address)\nMemo: \($0)\nUse both. Without the memo the money is lost.") } ?? deposit.address
        return "\(address)\n\n\(terms)"
    }

    private var terms: String {
        switch (deposit.life, amount) {
        case (.once(let end), let least?): String(localized: "Only \(symbol) on the \(network) network, at least \(least). The address works once, until \(end.dayTimeAndZone).")
        case (.once(let end), nil): String(localized: "Only \(symbol) on the \(network) network. The address works once, until \(end.dayTimeAndZone).")
        case (.permanent, let least?): String(localized: "Only \(symbol) on the \(network) network, at least \(least).")
        case (.permanent, nil): String(localized: "Only \(symbol) on the \(network) network.")
        }
    }
}

private extension Date {
    var dayTimeAndZone: String { formatted(.dateTime.weekday(.wide).hour().minute().timeZone()) }
}
