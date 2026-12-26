import Foundation

/// What NEAR Intents has closed, and whom it stops. Only ever said beforehand, or as the reason for a price that did not come: it takes no button away that a price would open.
extension [Outage] {
    /// Every coin here is inside NEAR Intents, GRAM too, so a network that is closed stops no swap.
    var stoppingSwaps: Outage? { first { $0.of == .everything } }

    func stoppingSends(over network: WalletNetwork?) -> Outage? {
        network.flatMap { network in first { $0.isAbout(network) && $0.way != .into } }
    }

    /// NEAR lands at the wallet's own address, which nobody can close.
    func stoppingDeposits(of coin: WalletCoin, over network: WalletNetwork?) -> Outage? {
        guard let network, coin.symbol != "NEAR" || network.id != Network.near.rawValue else { return nil }
        return first { $0.isAbout(network) && $0.way != .out }
    }
}

extension Outage {
    fileprivate func isAbout(_ network: WalletNetwork) -> Bool {
        if case .network(let closed) = of { closed.rawValue == network.id } else { true }
    }

    /// The same words as when a price did not come for it.
    var problem: WalletProblem { if case .network(let network) = of { .paused(network.name) } else { .paused(nil) } }
}

extension WalletProblem {
    /// Nobody offers a price while the way is closed, and then the closed way is what there is to say.
    func explained(by outage: Outage?) -> WalletProblem { self == .noPrice ? outage?.problem ?? self : self }

    /// Why there is no address. No price for a deposit means that the swap service has closed this way in, which it does to one network at a time.
    func reasonForNoAddress(_ coin: WalletCoin, _ network: WalletNetwork, _ outages: [Outage]) -> String {
        let hasOthers = coin.networks.count > 1
        if outages.stoppingDeposits(of: coin, over: network) != nil {
            return hasOthers
                ? String(localized: "\(network.name) is paused on NEAR Intents right now, so \(coin.symbol) can't come in over it. Pick another network, or try again later.")
                : String(localized: "\(network.name) is paused on NEAR Intents right now, so \(coin.symbol) can't come in over it. Try again later.")
        }
        guard self == .noPrice else { return reason }
        return hasOthers
            ? String(localized: "The swap service takes no \(coin.symbol) on \(network.name) right now. Pick another network, or try again later.")
            : String(localized: "The swap service takes no \(coin.symbol) on \(network.name) right now. Try again later.")
    }
}

extension WalletNetwork {
    /// Over an address that is good, and that nothing gets through to right now.
    var pausedNote: String { String(localized: "\(name) is paused on NEAR Intents right now. Send nothing to this address until it is back.") }
}

extension WalletCoin {
    /// By its ticker, its name, or what it was called before. Capitals and accents make no difference, as in every search on the phone.
    func isCalled(_ wanted: String) -> Bool { ([symbol, name] + alsoCalled).contains { $0.localizedStandardContains(wanted) } }

    /// Under the ticker wherever a coin is picked: the name many still know it by comes before the new one.
    var knownAs: String { formerly.map { String(localized: "Formerly \($0)") } ?? name }
    /// The same beside what is held of it.
    func withOldName(_ held: String) -> String { formerly == nil ? held : "\(knownAs) \u{B7} \(held)" }
}
