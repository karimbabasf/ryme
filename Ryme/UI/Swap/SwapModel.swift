import SwiftUI

@MainActor
@Observable
final class SwapModel {
    let from: WalletCoin.ID
    /// The coin as it was when the swap opened, for when all of it is gone from the list.
    let coin: WalletCoin
    var to: WalletCoin.ID?
    var slippage = Slippage.standard
    let entry: AmountEntry
    private(set) var quote: WalletSwapQuote?
    private(set) var problem: WalletProblem?
    /// It was the answer to a yes, so it says first that the money has not moved.
    private(set) var hasTried = false
    private(set) var isQuoting = false
    private(set) var tracked: WalletActivity?
    private(set) var attempt = 0
    /// The list stands in for the cards while a coin is picked.
    private(set) var isPicking = false
    /// It has been open once, so the page comes back as a whole and nothing travels into it. A list that fades out
    /// after that is the picker.
    private(set) var hasPicked = false
    var search = ""
    /// What was promised before the price got worse. Nothing goes out until the new one is approved.
    private(set) var before: Decimal?
    let approving = Approving()
    /// What the price on screen was asked for, and what is being approved right now.
    private var asked: WalletSwapRequest?
    private var approved: WalletSwapRequest?
    /// The question whose yes was answered with a problem. Nothing asks by itself after that: it stays until somebody taps on, or wants something else.
    private var answered: Ask?
    /// The wait before the next question that nobody has to ask.
    private var nap: Task<Void, Never>?

    init(from coin: WalletCoin, to: WalletCoin.ID? = nil) {
        from = coin.id
        self.to = to
        self.coin = coin
        entry = AmountEntry(decimals: coin.decimals, unit: coin.symbol)
    }

    struct Ask: Equatable {
        var request: WalletSwapRequest?
        var attempt: Int
        var balance: Decimal
    }

    /// Nothing to ask once the swap is on its way.
    func ask(of balance: Decimal) -> Ask {
        let request = tracked != nil ? nil : to.flatMap { entry.amount > 0 ? WalletSwapRequest(from: from, to: $0, pay: entry.amount, slippage: slippage.value) : nil }
        return Ask(request: request, attempt: attempt, balance: balance)
    }

    func retry() { attempt += 1 }

    func pick(_ id: WalletCoin.ID) {
        entry.forgive()
        withAnimation(Theme.spring) {
            if to != id { problem = nil }
            to = id
            isPicking = false
        }
    }

    func show(picker: Bool) {
        withAnimation(Theme.spring) {
            isPicking = picker
            hasPicked = true
            // Not on the way out, or the list would fill up again while it fades.
            if picker { search = "" }
        }
    }

    /// Closes the two prices. An approval still waiting in there is called off.
    func keepOld() {
        approving.callOff()
        before = nil
    }

    /// Back to the form after the money came back, for as much as did.
    func again() {
        if let rest = tracked?.rest { entry.take(percent: 100, of: rest) }
        withAnimation(Theme.spring) { tracked = nil }
        retry()
    }

    /// The price on screen belongs to what is typed on screen.
    var isReady: Bool { quote != nil && !isQuoting && asked == ask(of: 0).request }

    /// Runs while the question stays the same, and asks again before a price runs out.
    func keepQuoted(balance: Decimal, service: any WalletService) async {
        if let approved, ask(of: balance).request != approved { approving.callOff() }
        if isAnswered(with: balance) { return }
        answered = nil
        guard let request = ask(of: balance).request else { return show(nil) }
        guard request.pay <= balance else { return show(nil, .notEnough(balance)) }
        // What was wrong stays until the next answer is here, or the card would jump with every letter typed. What only another amount gets past is about the old one.
        show(quote?.request.to == request.to ? quote : nil, problem?.isAboutAmount == true ? nil : problem, isQuoting: true, hasTried: hasTried)
        try? await Task.sleep(for: .milliseconds(250))
        while !Task.isCancelled {
            let wait: TimeInterval
            do throws(WalletProblem) {
                let fresh = try await service.swapQuote(request)
                if Task.isCancelled || answered == ask(of: 0) { return }
                asked = request
                show(fresh)
                wait = max(1, fresh.expiresAt.timeIntervalSinceNow - 4)
            } catch {
                if Task.isCancelled || answered == ask(of: 0) { return }
                // After a yes to an older price it says first that the money has not moved.
                show(nil, error, hasTried: before != nil)
                guard let passes = error.passes else { return }
                wait = passes
            }
            await rest(wait)
            // The price somebody has said yes to stays where it is until that is over.
            while approving.isUnderWay, !Task.isCancelled { await rest(1) }
            if answered == ask(of: 0) { return }
        }
    }

    /// What comes new on the page comes in on the one spring: the first price with its line, and whatever takes the place of something that was wrong. A price after a price only
    /// rolls, and the same answer to a quiet question moves nothing.
    private func show(_ next: WalletSwapQuote?, _ wrong: WalletProblem? = nil, isQuoting: Bool = false, hasTried: Bool = false) {
        let isNew = (quote == nil) != (next == nil) || problem != wrong || self.hasTried != hasTried
        withAnimation(isNew ? Theme.spring : nil) { (quote, problem, self.isQuoting, self.hasTried) = (next, wrong, isQuoting, hasTried) }
    }

    private func isAnswered(with balance: Decimal) -> Bool {
        guard answered == ask(of: 0) else { return false }
        // Whoever went to get more of it finds the price here when they are back.
        if case .notEnough(let have) = problem { return balance <= have }
        return true
    }

    private func rest(_ seconds: TimeInterval) async {
        let mine = Task { _ = try? await Task.sleep(for: .seconds(seconds)) }
        nap = mine
        await withTaskCancellationHandler { await mine.value } onCancel: { mine.cancel() }
    }

    /// The status page says that NEAR Intents is open again, and that comes before the next quiet question.
    func wake() {
        if problem == .noPrice || problem?.isPaused == true { nap?.cancel() }
    }

    /// Nil when it was sent. Face ID and password problems go back to the bar that asked.
    func submit(_ approval: WalletApproval, service: any WalletService, card: UUID? = nil, instead: [UUID] = []) async -> WalletProblem? {
        guard var quote, isReady else { return .noPrice }
        (quote.card, quote.instead) = (card, instead)
        approved = asked
        defer { approved = nil }
        switch await approving.run({ [quote] () async throws(WalletProblem) in try await service.swap(quote, approval: approval) }) {
        case nil: return nil
        case .success(let sent):
            before = nil
            withAnimation(Theme.spring) { tracked = sent }
            return nil
        case .failure(let error):
            switch error {
            case .faceIDRefused, .wrongPassword: break
            case .priceMoved:
                // A sheet says so, with both prices.
                before = quote.get
                self.quote = nil
                isQuoting = true
                retry()
                return nil
            default:
                before = nil
                answered = ask(of: 0)
                show(nil, error, hasTried: true)
            }
            return error
        }
    }

    func track(_ update: WalletActivity) {
        withAnimation(Theme.spring) { tracked = update }
    }
}

private extension WalletProblem {
    /// How long after a problem that passes without anybody's doing the price is asked for again. Nil for one that waits for its owner.
    var passes: TimeInterval? {
        switch self {
        case .paused: 20
        case .noPrice: 15
        case .silent, .offline: 5
        case .noNetwork: 3
        default: nil
        }
    }
}

enum Slippage: String, CaseIterable, Identifiable {
    case tight = "0.1%", standard = "0.5%", loose = "1%"

    var id: String { rawValue }
    var value: Decimal {
        switch self {
        case .tight: Decimal(1) / 1000
        case .standard: Decimal(5) / 1000
        case .loose: Decimal(1) / 100
        }
    }
}
