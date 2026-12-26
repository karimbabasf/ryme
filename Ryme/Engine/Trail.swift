import Foundation

/// Everything that proves a move or helps to find it: the transactions it left behind, where to look at them, and what
/// it was worth when it was approved.
struct Trail: Equatable, Sendable {
    struct Mark: Equatable, Sendable {
        /// The payment into the wallet, the settlement on NEAR, and the payment out to another chain.
        enum Step: Sendable { case came, settled, paidOut }

        let step: Step
        let network: Network
        let hash: String
        let page: URL?
    }

    var marks: [Mark] = []
    /// NEAR Intents' own page about each part of it.
    var pages: [URL] = []
    /// See `Activity.references`.
    var references: [String] = []
    var network: Network?
    /// In dollars, by the quote that was signed. Nil for money that came in, or that did not go through.
    var paid: Double?
    var got: Double?

    init(_ activity: Activity) {
        (network, references) = (activity.network, activity.references)
        for leg in activity.legs {
            if activity.kind == .nearDeposit {
                // The Telegram app keeps it with the transaction alone.
                add((leg.hash ?? activity.transaction?.hash).map { [$0] }, .settled, .near)
                continue
            }
            if activity.kind == .deposit, let network { add(leg.cameAs ?? leg.told.map { [$0] }, .came, network) }
            add(leg.settledAs, .settled, .near)
            if activity.kind == .send, let network, network != .near { add(leg.paidOutAs, .paidOut, network) }
            if !leg.isOwnPayment, let page = OneClick.page(leg.address, memo: leg.memo) { pages.append(page) }
        }
        guard activity.kind == .swap || activity.kind == .send, activity.state == .done else { return }
        let quotes = activity.legs.map { $0.receipt.flatMap { try? JSON(Data($0.utf8)) }?["quote"] }
        func sum(_ field: String) -> Double? {
            let values = quotes.compactMap { $0?[field]?.double }
            return values.count == quotes.count ? values.reduce(0, +) : nil
        }
        (paid, got) = (sum("amountInUsd"), sum("amountOutUsd"))
    }

    /// A hash is somebody else's word. One that could not be a hash is not shown.
    private mutating func add(_ hashes: [String]?, _ step: Mark.Step, _ network: Network) {
        for hash in hashes ?? [] where !marks.contains(where: { $0.hash == hash }) {
            if let page = network.page(hash) { marks.append(Mark(step: step, network: network, hash: hash, page: page)) }
        }
    }
}
