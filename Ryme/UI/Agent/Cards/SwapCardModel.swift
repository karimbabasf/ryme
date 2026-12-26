import SwiftUI

/// A swap the agent filled in. The numbers, the price and the approval are `SwapModel`'s, the same as on the swap page.
/// This adds what a card in a chat needs: turning it around, saying no, and a price that stops asking when nobody looks.
@MainActor
@Observable
final class SwapCardModel {
    private let start: SwapDraft
    /// Under which it is in the chat, and under which the wallet remembers what was approved on it.
    private let id: UUID
    /// The older cards it took the place of.
    private let replaces: [UUID]
    private(set) var swap: SwapModel?
    /// One of the coins is not in this wallet's list.
    private(set) var isUnknown = false
    private(set) var isDeclined = false
    /// A newer card took its place. Nothing can be approved here any more, and an approval that isn't signed yet is called off.
    var isReplaced = false { didSet { if isReplaced { swap?.approving.callOff() } } }
    /// The price on the card ran out and nobody asked for another.
    private(set) var isOld = false
    /// Nobody touched it for a while, so it stops asking for prices.
    private(set) var isResting = false
    private(set) var touches = 0
    /// Its owner was sent to Activity from here. After that the button tries again.
    var hasLooked = false
    /// Somebody works on it, so it asks for prices also when there are newer answers.
    private var isAwake = false
    private var hasToldOfFailure = false
    /// A part of it got through before somebody tried again with the rest.
    private var isPartlyDone = false

    static let patience: Duration = {
        #if DEBUG
        if CommandLine.arguments.contains("-short-prices") { return .seconds(4) }
        #endif
        return .seconds(180)
    }()

    init(_ draft: SwapDraft, id: UUID = UUID(), replaces: [UUID] = []) { (start, self.id, self.replaces) = (draft, id, replaces) }

    /// What is on it right now, with what was changed by hand.
    var draft: SwapDraft { swap.map { SwapDraft(from: $0.from, to: $0.to, pay: $0.entry.amount > 0 ? $0.entry.amount : nil, slippage: $0.slippage.value) } ?? start }
    /// It came without the coin to get, so that one is theirs to pick, and to pick again.
    var picksCoin: Bool { start.to == nil }

    func prepare(_ find: (WalletCoin.ID) -> WalletCoin?, isLoaded: Bool) {
        guard swap == nil, isLoaded else { return }
        guard let from = find(start.from), start.to.map({ $0 != from.id && find($0)?.isOffered == true }) != false else { return isUnknown = true }
        let swap = SwapModel(from: from, to: start.to)
        swap.slippage = Slippage.allCases.first { $0.value == start.slippage } ?? .standard
        swap.entry.take(percent: 100, of: start.pay ?? 0)
        (self.swap, isUnknown) = (swap, false)
    }

    /// Also while it is being approved: from the signature on the money goes, and the answer can take half a minute.
    var wasApproved: Bool { isPartlyDone || swap?.tracked != nil || isUnderWay }
    var isUnderWay: Bool { swap?.approving.isUnderWay == true }
    var isOpen: Bool { swap?.tracked == nil && !isDeclined && !isUnknown && !isReplaced }
    /// Replaced, and no approval of it is on its way or has gone through.
    var isClosed: Bool { isReplaced && swap?.tracked == nil && !isUnderWay }
    /// The price on screen can be agreed to.
    var isReady: Bool { swap?.isReady == true && !isOld }

    /// Only a tap gets a price now.
    var isWaiting: Bool { isOld || (isResting && swap?.quote == nil) }

    struct Watch: Equatable {
        var ask: SwapModel.Ask?
        var isOn: Bool
    }

    func watch(balance: Decimal, isLast: Bool) -> Watch {
        let isOn = isOpen && (isLast || isAwake) && !isResting
        return Watch(ask: isOn ? swap?.ask(of: balance) : nil, isOn: isOn)
    }

    /// Somebody changed something, so it is worth asking again.
    func touch() {
        touches += 1
        (isResting, isOld, hasLooked, isAwake) = (false, false, false, true)
    }

    /// As with a send.
    func edited() {
        swap?.approving.callOff()
        touch()
    }

    func renew() {
        touch()
        swap?.retry()
    }

    func rest() { (isResting, isAwake) = (true, false) }

    /// Waits for this price to run out. The next one takes its place before that while the card still asks.
    func expire() async {
        guard let quote = swap?.quote else { return isOld = false }
        isOld = quote.expiresAt <= .now
        guard !isOld, (try? await Task.sleep(for: .seconds(quote.expiresAt.timeIntervalSinceNow))) != nil else { return }
        isOld = true
    }

    /// The coin to get, from the list.
    func pick(_ coin: WalletCoin) {
        swap?.pick(coin.id)
        edited()
    }

    /// The other way around, for the same money: what would have come in goes out, as far as there is enough of it.
    func flip(_ find: (WalletCoin.ID) -> WalletCoin?) {
        guard let old = swap, isOpen, !old.approving.isUnderWay, let to = old.to.flatMap(find), to.balance > 0, let from = find(old.from), from.isOffered else { return }
        let worth = old.quote?.get ?? { guard let a = from.price, let b = to.price, b > 0 else { return to.balance } ; return old.entry.amount * a / b }()
        let next = SwapModel(from: to, to: from.id)
        next.slippage = old.slippage
        next.entry.take(percent: 100, of: min(worth, to.balance).rounded(to.isDollar ? 2 : min(to.decimals, 8), .down))
        withAnimation(Theme.spring) { swap = next }
        touch()
    }

    func canFlip(_ find: (WalletCoin.ID) -> WalletCoin?) -> Bool {
        guard let swap, let to = swap.to.flatMap(find) else { return false }
        return to.balance > 0 && !swap.approving.isUnderWay
    }

    /// False while it is being approved. Nobody can say yet whether the money has gone.
    func decline() -> Bool {
        guard !isUnderWay else { return false }
        withAnimation(Theme.spring) { isDeclined = true }
        return true
    }

    /// What the bar has to deal with, which is only the face and the password. The card itself says the rest.
    func approve(_ approval: WalletApproval, service: any WalletService, note: (AgentCardOutcome) -> Void) async -> WalletProblem? {
        guard let swap, isOpen, !isOld else { return .noPrice }
        touch()
        let problem = await swap.submit(approval, service: service, card: id, instead: replaces)
        if let sent = swap.tracked {
            note(.approved(sent.id))
            return nil
        }
        switch problem {
        case .faceIDRefused, .wrongPassword, .waitToTry: return problem
        case nil: return nil
        default:
            note(.failed)
            return nil
        }
    }

    /// No price at all, or the money came back. Said once.
    func checkForFailure(_ note: (AgentCardOutcome) -> Void) {
        let hasFailed = swap?.tracked?.status.isBack == true || isUnknown || swap?.problem.map { !$0.isAboutAmount } == true
        if hasFailed, !hasToldOfFailure { note(.failed) }
        hasToldOfFailure = hasFailed
    }

    func again() {
        touch()
        isPartlyDone = isPartlyDone || swap?.tracked?.arrived != nil
        swap?.again()
    }
}
