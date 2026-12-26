import SwiftUI

/// What the one page shows right now, and the last thing the wallet said.
@MainActor
@Observable
final class WalletModel {
    enum Door: Equatable {
        case start, locked, open
    }

    enum Stage: Equatable {
        case list
        case coin(WalletCoin.ID)
        case swap(WalletCoin.ID)

        var openCoin: WalletCoin.ID? {
            if case .coin(let id) = self { id } else { nil }
        }

        var swapping: WalletCoin.ID? {
            if case .swap(let id) = self { id } else { nil }
        }
    }

    enum Tab: String, CaseIterable, Identifiable {
        case wallet, agent, activity, points
        var id: Self { self }
    }

    enum Sheet: Identifiable, Hashable {
        case send(WalletCoin.ID?), receive(WalletCoin.ID?), settings
        /// One move on its way, by its id.
        case move(String)
        var id: Self { self }
    }

    let service: any WalletService
    let points: PointsModel
    let agent = AgentModel()
    let guide: Guide
    private(set) var door: Door
    var tab = Tab.wallet {
        // Home comes back as it would have been, without catching up in front of its owner.
        didSet { if tab == .wallet { withTransaction(\.disablesAnimations, true) { home = snapshot } } }
    }
    private(set) var snapshot: WalletSnapshot? {
        didSet {
            hasSnapshot = snapshot != nil
            known = snapshot?.coins ?? []
            if tab == .wallet { home = snapshot }
        }
    }
    /// What Home shows. It holds still while another tab is in front, so a price under the agent or the activity redraws
    /// nothing nobody sees.
    private(set) var home: WalletSnapshot?
    /// Changes once when the first numbers come and once when they go, and never with a price.
    private(set) var hasSnapshot = false
    /// The coins as last read, watched by nobody. See `lookUp`.
    @ObservationIgnored private var known: [WalletCoin] = []
    private(set) var isStale = false
    /// What NEAR Intents has closed right now.
    private(set) var outages: [Outage] = []
    private(set) var activity: [WalletCoin.ID: [WalletActivity]] = [:]
    /// What is on its way, and what ended and nobody has seen yet. Home shows these above the coins.
    private(set) var moves: [WalletActivity] = []
    /// Everything that ever moved money in this wallet, on this phone or another device of it, newest first. Nil until the first look.
    private(set) var history: [WalletActivity]?
    /// Everything not over at the last look, hidden or not.
    private var open: Set<String> = []
    private(set) var stage = Stage.list
    private(set) var swap: SwapModel?
    /// A page that closes may leave a move behind, and Home shows that at once.
    /// The part of Settings it opens on, once.
    var settingsOpensAt: SettingsView.Section?
    var sheet: Sheet? { didSet { if sheet == nil, oldValue != nil { lookForMoves() } } }
    /// How far a finger has pulled the open coin, or the swap, towards the right.
    var backDrag = 0.0
    /// A field on a tab has the keyboard, and the tab bar steps aside. Here and not in a binding, so the page that says it is
    /// not drawn again for it.
    var isTyping = false
    /// How long the app may be out of sight before it asks again who is looking.
    private let lockAfter: Duration
    private var leftAt: ContinuousClock.Instant?
    /// Learned while the app was away. It counts as seen once its owner is back on the page that shows it.
    private var unseen: [String: WalletActivity] = [:]
    private let defaults: UserDefaults
    private static let seenKey = "movesSeen", hiddenKey = "movesHidden", sinceKey = "movesShownSince"

    init(service: any WalletService, startsOpen: Bool = false, lockAfter: Duration = .seconds(300), defaults: UserDefaults = .standard) {
        self.defaults = defaults
        points = PointsModel(service: service, defaults: defaults)
        guide = Guide(defaults: defaults)
        // What ended before this phone had such a list is old news.
        if defaults.object(forKey: Self.sinceKey) == nil { defaults.set(Date(), forKey: Self.sinceKey) }
        self.service = service
        self.lockAfter = lockAfter
        door = service.hasWallet ? (startsOpen ? .open : .locked) : .start
    }

    var total: Decimal? { snapshot?.total }
    var dayGain: Decimal? { isStale ? nil : snapshot?.dayGain }
    var unpriced: [WalletCoin] { snapshot?.unpriced ?? [] }
    var waitingNear: (amount: Decimal, coin: WalletCoin)? { snapshot?.waiting }
    var held: [WalletCoin] { snapshot?.held ?? [] }
    var notHeld: [WalletCoin] { snapshot?.notHeld ?? [] }

    /// Always in the list, so the app is never an empty page.
    nonisolated static let always = ["BTC", "ETH", "SOL", "USDC", "USDT", "NEAR"]

    var listed: [WalletCoin] { snapshot?.listed ?? [] }
    func choices(besides id: WalletCoin.ID) -> [WalletCoin] { snapshot?.choices(besides: id) ?? [] }

    func coin(_ id: WalletCoin.ID) -> WalletCoin? {
        snapshot?.coins.first { $0.id == id }
    }

    /// For what never changes about a coin: its symbol, name, decimals and networks. It watches only whether the coins are
    /// there, so a row drawn before them gets its amount, and is not drawn again for a price. Prices and balances come from
    /// `coin(_:)`.
    func lookUp(_ id: WalletCoin.ID) -> WalletCoin? {
        hasSnapshot ? known.first { $0.id == id } : nil
    }

    /// What was open when a swap began.
    private var leaving: WalletCoin.ID?
    /// Also in the list that fades out for that swap. It has to go as it was, or what flies out of it starts somewhere else.
    var openCoin: WalletCoin.ID? { stage.openCoin ?? (swap?.hasPicked == false ? leaving : nil) }

    /// The only way the page changes shape: one interruptible spring, or a cut the stage fades in.
    func show(_ next: Stage) {
        swap?.approving.callOff()
        if stage.swapping != nil, next.swapping == nil { lookForMoves() }
        withAnimation(Theme.spring) {
            backDrag = 0
            leaving = next.swapping == nil ? nil : stage.openCoin
            stage = next
            if let id = next.swapping, let coin = coin(id) {
                // With none of it to pay with, the swap is a way to get it.
                if coin.balance == 0, let payer = held.first(where: { $0.isOffered && $0.id != id }) {
                    stage = .swap(payer.id)
                    swap = SwapModel(from: payer, to: id)
                } else {
                    swap = SwapModel(from: coin, to: choices(besides: id).first?.id)
                }
            } else {
                swap = nil
            }
        }
    }

    /// What would come in goes out: the coins trade places, for about the same money, as far as there is enough of the other one.
    func flipSwap() {
        guard let old = swap, !old.approving.isUnderWay, old.tracked == nil, let next = old.to.flatMap(coin), next.balance > 0, next.isOffered, let paid = coin(old.from) else { return }
        let worth = old.quote?.get ?? paid.price.flatMap { price in next.price.map { $0 > 0 ? old.entry.amount * price / $0 : 0 } } ?? 0
        let flipped = SwapModel(from: next, to: paid.id)
        flipped.slippage = old.slippage
        if worth > 0 { flipped.entry.take(percent: 100, of: min(worth, next.balance).rounded(next.isDollar ? 2 : min(next.decimals, 8), .down)) }
        old.approving.callOff()
        withAnimation(Theme.spring) {
            stage = .swap(next.id)
            swap = flipped
        }
    }

    var canFlipSwap: Bool { swap.flatMap { $0.to }.flatMap(coin).map { $0.balance > 0 && $0.isOffered } == true && swap?.approving.isUnderWay != true }

    /// The finger that pulled the page aside is gone.
    func letGo(leaves: Bool) {
        if leaves { show(.list) } else { withAnimation(Theme.spring) { backDrag = 0 } }
    }

    func enter() {
        (door, isLockedByHand) = (.open, false)
        noteOpening()
        // Only after a yes on the way in. See there.
        Task { await points.sayHello() }
    }

    /// Nobody waits for it, and nothing on screen comes of it. With points off, or before anybody was asked, nothing is sent at all.
    private func noteOpening() {
        if points.isOn { Task { await service.noteOpening() } }
    }

    /// The app went to the background. A Face ID prompt over the app is not that. An approval still waiting is called off,
    /// or Face ID would come up later for something its owner walked away from. A move that was signed goes on.
    func left(at now: ContinuousClock.Instant = .now) {
        leftAt = leftAt ?? now
        isLockedByHand = false
        swap?.approving.callOff()
    }

    /// Locks if it was away too long, by a clock that runs while the phone sleeps and that nobody can set back.
    func returned(at now: ContinuousClock.Instant = .now) {
        let away = leftAt?.duration(to: now), missed = unseen.values
        (leftAt, unseen) = (nil, [:])
        guard door == .open, let away else { return }
        guard away >= lockAfter else {
            // Money may have come while the app was away, and the next look is seconds off.
            Task {
                for update in missed { await see(update) }
                await refreshAll()
            }
            noteOpening()
            return
        }
        close()
        door = .locked
    }

    /// By hand, from Settings. Face ID waits for a tap then, or it would open again in front of the same face.
    private(set) var isLockedByHand = false

    func lock() {
        // The door first and at once, so nothing of the wallet shows while Settings slides away, and nothing new is read.
        withTransaction(\.disablesAnimations, true) { (door, isLockedByHand) = (.locked, true) }
        close()
    }

    private func close() {
        guide.go(to: nil)
        sheet = nil
        tab = .wallet
        swap?.approving.callOff()
        stage = .list
        swap = nil
    }

    /// The language of the screens, which are drawn again with it. Where somebody is lives in here, so they stay there.
    private(set) var language = AppLanguage.code

    func speak(_ code: String) {
        AppLanguage.pick(code)
        if sheet == .settings { settingsOpensAt = .language }
        language = code
    }

    // MARK: The guide

    /// By itself, once Home has its coins: before that there is nothing to point at. Whoever is quicker finds it in Settings, or the next time.
    func startGuideIfDue() async {
        guard hasSnapshot, guide.isDue, guide.stop == nil else { return }
        try? await Task.sleep(for: .milliseconds(700))
        guard !Task.isCancelled, door == .open, sheet == nil, tab == .wallet, stage == .list else { return }
        guide(to: .receive)
    }

    /// Once more, from Settings, which closes first.
    func startGuide() {
        sheet = nil
        tab = .wallet
        Task {
            try? await Task.sleep(for: .milliseconds(550))
            if door == .open, sheet == nil { guide(to: .receive) }
        }
    }

    func guide(by step: Int) {
        guard let stop = guide.stop, let next = GuideStop(rawValue: stop.rawValue + step) else { return }
        guide(to: next)
    }

    /// Opens what has to be open for that stop. A swap starts from the biggest coin held, else from the first on the list.
    private func guide(to stop: GuideStop) {
        let coin = listed.first(where: \.isOffered)?.id
        switch stop {
        case .receive, .send, .pages, .phrase: if stage != .list { show(.list) }
        case .swap: if let coin { show(.coin(coin)) }
        case .swapping: if let coin { show(.swap(coin)) }
        }
        guide.go(to: stop)
    }

    /// Seen to its end, or skipped.
    func endGuide(backsUp: Bool = false) {
        guide.isDue = false
        guide.go(to: nil)
        if stage != .list { show(.list) }
        if backsUp { (settingsOpensAt, sheet) = (.backup, .settings) }
    }

    // MARK: Logging out

    /// Whether the wallet may have money in it, or on its way to it. Only a fresh look at nothing at all says no.
    func wasUsed() async -> Bool {
        // What was on screen before it locked can be hours old.
        guard door == .open, let snapshot, !isStale, snapshot.isWhole, snapshot.waitingNear == 0, held.isEmpty, moves.isEmpty else { return true }
        return await service.hasHistory()
    }

    /// Takes the wallet off this phone and goes back to the first page. Returns what went wrong, and then nothing changed.
    func logOut(_ approval: WalletApproval) async -> WalletProblem? {
        do throws(WalletProblem) { try await service.logOut(approval) } catch { return error }
        clear()
        return nil
    }

    /// Takes a wallet off this phone that nobody here can open.
    func startOver() async -> WalletProblem? {
        do throws(WalletProblem) { try await service.startOver() } catch { return error }
        clear()
        return nil
    }

    private func clear() {
        Backup.note(isWritten: false)
        door = .start
        close()
        (snapshot, isStale, leftAt) = (nil, false, nil)
        (activity, moves, history, open, unseen) = ([:], [], nil, [], [:])
        points.forget()
        agent.forget()
        guide.isDue = false
    }

    /// Beside the balance, and nobody waits for it.
    private func lookForOutages() async {
        let found = await service.outages()
        if found != outages { withAnimation(Theme.spring) { outages = found } }
    }

    func refresh() async {
        Task { await lookForOutages() }
        do throws(WalletProblem) {
            let fresh = try await service.snapshot()
            if door == .start { return }
            withAnimation(Theme.spring) {
                snapshot = fresh
                isStale = false
            }
        } catch {
            if Task.isCancelled || door == .start { return }
            withAnimation(Theme.fade) {
                snapshot = snapshot ?? service.lastSnapshot
                isStale = true
            }
        }
    }

    func keepFresh() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(isStale ? 5 : 15))
        }
    }

    /// Beside the balance, and quicker while something is on its way.
    func keepMoves() async {
        while !Task.isCancelled {
            await loadMoves()
            try? await Task.sleep(for: .seconds(open.isEmpty ? 15 : 4))
        }
    }

    /// While Home or Activity is in sight, what the wallet's other devices did comes in too. The engine reads it once in 30 seconds.
    func keepBook() async {
        while !Task.isCancelled {
            if showsMoves, await service.catchUp() { await loadMoves() }
            try? await Task.sleep(for: .seconds(5))
        }
    }

    private var showsMoves: Bool { door == .open && leftAt == nil && sheet == nil && (tab == .activity || tab == .wallet && swap == nil) }

    private func lookForMoves() {
        if door == .open { Task { await loadMoves() } }
    }

    func loadMoves() async {
        let all = await service.moves()
        if Task.isCancelled || door == .start { return }
        let seen = Set(defaults.stringArray(forKey: Self.seenKey) ?? []), hidden = Set(defaults.stringArray(forKey: Self.hiddenKey) ?? [])
        let since = defaults.object(forKey: Self.sinceKey) as? Date ?? .now
        let shown = all.filter { !$0.isSeen && !seen.contains($0.id) && !hidden.contains($0.hidingKey) && (!$0.status.isOver || $0.date >= since) }
        let ended = all.contains { now in now.status.isOver && open.contains(now.id) }
        open = Set(all.filter { !$0.status.isOver }.map(\.id))
        if shown != moves { withAnimation(Theme.spring) { moves = shown } }
        if all != history { withAnimation(Theme.spring) { history = all } }
        if ended {
            // The server counts it from here. Nobody waits for that.
            Task { await points.countMoves() }
            await refresh()
        }
    }

    /// From another tab: the biggest coin, ready to be swapped. With nothing to swap, the way to get something.
    func startSwap() {
        guard let payer = held.first(where: \.isOffered) else { return sheet = .receive(nil) }
        tab = .wallet
        show(.swap(payer.id))
    }

    /// From a swap, a send or a card that says to look there first. The newest move is its first line.
    func seeActivity() {
        if sheet != nil { sheet = nil }
        if swap != nil { show(.list) }
        tab = .activity
    }

    /// Somebody asked, or came back to the app: everything at once, and never so fast that it looks like nothing happened.
    func refreshAll() async {
        async let least: ()? = try? Task.sleep(for: .milliseconds(900))
        async let balance: () = refresh()
        async let moving: () = loadMoves()
        _ = await (least, balance, moving)
    }

    func move(_ id: String) -> WalletActivity? { moves.first { $0.id == id } }

    /// Swiped away. One that is over is gone for good. One on its way is only out of sight, and comes back once when it
    /// lands or needs its owner, so money never goes quiet.
    func putAway(_ move: WalletActivity) {
        if move.status.isOver { return sawTheEnd(of: move) }
        let hidden = Array(((defaults.stringArray(forKey: Self.hiddenKey) ?? []) + [move.hidingKey]).suffix(300))
        defaults.set(hidden, forKey: Self.hiddenKey)
        withAnimation(Theme.spring) { moves.removeAll { $0.id == move.id } }
    }

    /// A page is showing this right now. With the app put away, or locked, nobody is looking.
    func see(_ update: WalletActivity) async {
        guard door == .open, !Task.isCancelled else { return }
        guard leftAt == nil else { return unseen[update.id] = update }
        sawTheEnd(of: update)
        if update.status != .checking { await service.saw(update) }
    }

    /// Its owner knows how it ended, so Home stops showing it.
    func sawTheEnd(of move: WalletActivity) {
        guard move.status.isOver else { return }
        // Only a real array can be stored. A slice of one ends the app.
        let seen = Array(((defaults.stringArray(forKey: Self.seenKey) ?? []) + [move.id]).suffix(300))
        defaults.set(seen, forKey: Self.seenKey)
        withAnimation(Theme.spring) { moves.removeAll { $0.id == move.id } }
    }

    func loadActivity(_ coin: WalletCoin.ID) async {
        guard let found = try? await service.activity(coin: coin) else { return }
        withAnimation(Theme.fade) { activity[coin] = found }
    }

    /// Follows a transfer until it settles, then reads the balance again.
    func follow(_ start: WalletActivity, _ onChange: (WalletActivity) -> Void) async {
        for await update in service.updates(to: start) {
            onChange(update)
            await see(update)
            if update.status != .checking { await refresh() }
        }
    }
}

/// What the numbers say, for the wallet as it is and for Home as it shows it.
extension WalletSnapshot {
    /// Nil when nothing held has a price, because that is not the same as nothing.
    var total: Decimal? {
        guard held.isEmpty || held.count > unpriced.count else { return nil }
        return held.reduce(0) { $0 + ($1.value ?? 0) }
    }

    /// What today did to the total, in dollars. Nil when nobody said.
    var dayGain: Decimal? {
        let gains = held.compactMap { coin -> Decimal? in
            guard let value = coin.value, let change = coin.dayChange, change > -1 else { return nil }
            return value - value / (1 + change)
        }
        return gains.isEmpty ? nil : gains.reduce(0, +)
    }

    /// Held, and missing from the total.
    var unpriced: [WalletCoin] { held.filter { $0.value == nil } }

    /// NEAR at the wallet's own address that still has to be brought in.
    var waiting: (amount: Decimal, coin: WalletCoin)? {
        guard waitingNear > 0, let near = coins.first(where: { $0.symbol == "NEAR" && $0.isOffered }) else { return nil }
        return (waitingNear, near)
    }

    /// Biggest first.
    var held: [WalletCoin] { coins.filter { $0.balance > 0 }.sorted { ($0.value ?? 0) > ($1.value ?? 0) } }

    var notHeld: [WalletCoin] { coins.filter { $0.balance == 0 } }

    /// What is held, biggest first. Then a coin that is all on its way, because its activity is the one place that says
    /// where the money is. Then the usual ones.
    var listed: [WalletCoin] {
        let rest = notHeld, moving = rest.filter { self.moving.contains($0.id) }
        let usual = WalletModel.always.compactMap { symbol in rest.first { $0.symbol == symbol && !moving.contains($0) } }
        return held + moving + usual
    }

    /// What a swap can turn a coin into, the ones already held first.
    func choices(besides id: WalletCoin.ID) -> [WalletCoin] {
        (held + notHeld).filter { $0.id != id && $0.isOffered }
    }
}

extension WalletActivity {
    /// Something can change any second.
    var isLive: Bool { status == .checking || status == .moving }
    /// From when it names support: at once when the swap service says that something is wrong, and otherwise after the hour after which the
    /// bot calls a send delayed, because it can also just stop answering. Nil when nobody has to be asked.
    var helpAt: Date? {
        if status == .held { return .distantPast }
        guard isLive else { return nil }
        // A chain takes the time it takes. Once the money is there for good, the rest is up to the swap service.
        if case .received = kind, !isConfirmed { return nil }
        return date.addingTimeInterval(3600)
    }
    /// Changes when there is something new to say, and then a hidden one shows again.
    var hidingKey: String {
        switch status {
        case .checking, .moving: id + "|live"
        case .held: id + "|held"
        case .short: id + "|short"
        case .done, .refunded, .neverLeft: id + "|over"
        }
    }

    func touches(_ id: WalletCoin.ID) -> Bool {
        switch kind {
        case .swap(_, let from, _, let to): id == from || id == to
        case .sent(_, let coin, _, _), .received(_, let coin): id == coin
        }
    }
}
