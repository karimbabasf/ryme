import SwiftUI

/// The points of the wallet on this phone, as the server counts them. Nothing about points leaves the phone before its owner said yes, and nothing after a no.
@MainActor
@Observable
final class PointsModel {
    enum Trouble: Equatable {
        case offline
        /// The server doesn't take this wallet or this app.
        case refused
        /// Somebody brought many wallets onto this phone today, and this one's points start tomorrow.
        case tomorrow
    }

    /// Said on the points page and in Settings. The start page says the same, and where to turn it off.
    static let consent: LocalizedStringResource = "Ryme's server counts them. It sees your public address and what moves in and out, never your seed phrase or chats."
    static let consentKey = "points.consent"
    private static let stateKey = "points.state", cameKey = "points.cameAt"

    private(set) var isOn: Bool
    private(set) var state: PointsState?
    private(set) var trouble: Trouble?
    private(set) var isAsking = false
    /// Tasks being counted again right now.
    private(set) var checking: Set<String> = []
    /// Tasks that were, so a count of nothing is said as well.
    private(set) var checked: Set<String> = []
    /// When the state came, by a clock nobody can set. Nil for one from an earlier start, whose drip nobody knows any more.
    private var came: ContinuousClock.Instant?
    /// A yes the server hasn't heard yet. It is told right after it was given or with whatever is asked next, and never because the app was opened.
    private var isNew = false
    /// Answers can overtake each other. One to an older question never replaces one to a newer.
    private var questions = 0
    private var answered = 0

    private let service: any PointsService
    private let defaults: UserDefaults

    init(service: any PointsService, defaults: UserDefaults) {
        (self.service, self.defaults) = (service, defaults)
        isOn = defaults.bool(forKey: Self.consentKey)
        state = isOn ? defaults.data(forKey: Self.stateKey).flatMap { try? JSONDecoder().decode(PointsState.self, from: $0) } : nil
        // What an earlier version counted on the phone. The server counts the same swaps again.
        for old in ["points", "points.hello"] { defaults.removeObject(forKey: old) }
    }

    /// Whether there is anybody to count.
    var isOpen: Bool { service.hasPoints }

    /// Whether the numbers are from this start, so that the drip can be shown running.
    var isFresh: Bool { came != nil }

    private func later(_ now: ContinuousClock.Instant) -> TimeInterval { came.map { TimeInterval($0.duration(to: now).components.seconds) } ?? 0 }
    func drip(at now: ContinuousClock.Instant = .now) -> Points { isFresh ? state?.drip(later: later(now)) ?? Points() : Points() }
    func ready(at now: ContinuousClock.Instant = .now) -> Points { drip(at: now) + extra }
    /// From swaps and tasks, beside the drip.
    var extra: Points { (state?.fromSwaps ?? Points()) + (state?.fromTasks ?? Points()) }

    /// The yellow dot on the tab. Something always drips, so only a full one counts, or something earned. Nobody is asked for it: after a new start it
    /// goes by what was known last and by the phone's own clock, which is good enough for a dot.
    var hasNews: Bool {
        guard isOn, let state else { return false }
        let since = isFresh ? later(.now) : (defaults.object(forKey: Self.cameKey) as? Date).map { Date.now.timeIntervalSince($0) } ?? 0
        return extra >= .smallest || state.drip(later: since).units >= Int64(PointsState.day) * 5
    }

    func turn(on: Bool) {
        (isOn, isNew) = (on, on)
        defaults.set(on, forKey: Self.consentKey)
        guard !on else { return }
        // Off is off: what was shown goes too. The server keeps what it counted, so turning it on again brings the points back.
        (state, trouble, came, checking, checked) = (nil, nil, nil, [], [])
        for key in [Self.stateKey, Self.cameKey] { defaults.removeObject(forKey: key) }
    }

    /// Logging out takes everything about the wallet along, also the yes.
    func forget() { turn(on: false) }

    // MARK: Asking

    /// Right after the yes, so the drip runs from then on. Any other time it does nothing.
    func sayHello() async {
        if isOn, isOpen, isNew { await ask(.hello) }
    }

    /// A move has just ended.
    func countMoves() async {
        if isOn, isOpen { await ask(.hello) }
    }

    /// The page is open.
    func visit() async {
        if isOn, isOpen { await ask(.visit) }
    }

    /// Counted on the server from here on, and shown once the cubes have landed. Nil when nothing was claimed.
    func claim() async -> PointsState? {
        guard isOn else { return nil }
        return await ask(.claim, shows: false)
    }

    func check(_ task: String) async {
        guard isOn, checking.insert(task).inserted else { return }
        // Long enough to see that something was looked at.
        async let least: ()? = try? Task.sleep(for: .milliseconds(500))
        let found = await ask(.check(task), shows: false)
        _ = await least
        checking.remove(task)
        guard let found else { return }
        withAnimation(Theme.spring ?? Theme.fade) {
            checked.insert(task)
            show(found)
        }
    }

    func show(_ fresh: PointsState) {
        (state, came) = (fresh, .now)
        defaults.set(try? JSONEncoder().encode(fresh), forKey: Self.stateKey)
        defaults.set(Date.now, forKey: Self.cameKey)
    }

    @discardableResult
    private func ask(_ ask: PointsAsk, shows: Bool = true) async -> PointsState? {
        isNew = false
        questions += 1
        let mine = questions
        isAsking = true
        defer { if mine == questions { isAsking = false } }
        do throws(PointsProblem) {
            let fresh = try await service.points(ask)
            // Turned off while the answer was on its way.
            guard isOn, mine > answered else { return nil }
            answered = mine
            trouble = nil
            if shows { show(fresh) }
            return fresh
        } catch {
            guard isOn, mine > answered else { return nil }
            switch error {
            case .nothing: trouble = nil
            case .refused: trouble = .refused
            case .tomorrow: trouble = .tomorrow
            case .offline, .closed, .locked: trouble = .offline
            }
            return nil
        }
    }
}

extension Points {
    /// Two decimals when there are any: 204.68, 1.5, 12, 0.33.
    var text: String { decimal.formatted(.number.precision(.fractionLength(0...2))) }
}
