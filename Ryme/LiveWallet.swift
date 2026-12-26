import Foundation

/// The engine behind the screens. It turns the words and numbers of one side into the other's, and leaves every
/// decision about money to the engine.
@MainActor
final class LiveWallet: WalletService {
    private(set) var hasWallet: Bool
    private(set) var isLeftover: Bool
    private(set) var isKeyBehind = false
    private(set) var lastSnapshot: WalletSnapshot?

    private let wallet: Wallet
    private let counter: PointsServer
    private let opens: Opens
    /// The agent, when there is a server for its questions to go through. It looks at the wallet through a window and can't reach in, and what it
    /// knows goes with the wallet.
    let brain: Brain?
    /// What each quote on screen was made from.
    private var offers: [String: Offer] = [:]
    /// One approval per quote. A second tap gets the first one's answer.
    private var approvals: [String: Task<Activity, any Error>] = [:]
    private var bringing: Task<Activity, any Error>?
    private(set) var lacksFace: Bool
    private var waitingNear: Decimal = 0
    private var catchingUp: Task<Void, Never>?
    /// Goes up when somebody logs out, so an answer that was on its way is not shown to whoever comes next.
    private var stay = 0
    /// When the addresses nobody has paid were last asked about.
    private var askedAll: Date?, askedFresh: Date?

    /// How long a price stays on screen before it is asked again.
    private static let priceLife: TimeInterval = 30

    /// Asked before a wallet that nobody here can open is taken off the phone.
    var isOwner: @MainActor (String) async -> Bool = { await PhoneOwner.confirm($0) }

    /// Throws when the phone cannot say whether it holds a wallet. That is not the same as holding none.
    init(_ wallet: Wallet = Wallet(), counter: PointsServer = PointsServer(), opens: Opens = .shared, door: (any ModelDoor)? = Config.server.map { NearDoor(.relay($0)) }, memory: ChatStore = ChatStore()) async throws(WalletProblem) {
        (self.wallet, self.counter, self.opens) = (wallet, counter, opens)
        let view = View()
        brain = door.map { Brain(door: $0, window: view.window, store: memory) }
        switch try await Self.asking({ try await wallet.vault.state() }) {
        case .empty: (hasWallet, isLeftover, lacksFace) = (false, false, false)
        case .keyStayedBehind: (hasWallet, isLeftover, lacksFace, isKeyBehind) = (false, false, false, true)
        case .ready(let account): (hasWallet, isLeftover, lacksFace) = (true, false, !account.usesFace)
        case .leftover(let account): (hasWallet, isLeftover, lacksFace) = (true, true, !account.usesFace)
        }
        lastSnapshot = await wallet.lastBalances().map(WalletSnapshot.init)
        view.wallet = self
        // A log out that was cut short has taken the key. The chats were next.
        if !hasWallet { await brain?.erase() }
        readBook()
        PhoneLine.listen()
    }

    // MARK: The key

    func create(password: String) async throws(WalletProblem) {
        let account = try await Self.asking { try await wallet.vault.create(password: password) }
        (hasWallet, lacksFace) = (true, !account.usesFace)
        readBook()
    }

    func restore(words: [String], password: String) async throws(WalletProblem) {
        let account = try await Self.asking { try await wallet.vault.restore(phrase: words.joined(separator: " "), password: password) }
        (hasWallet, lacksFace) = (true, !account.usesFace)
        readBook()
    }

    func unlock(_ approval: WalletApproval) async throws(WalletProblem) {
        try await opening(approval, String(localized: "Open your wallet")) { [wallet] in _ = try await wallet.vault.adopt($0) }
        isLeftover = false
        // What opens the book may be kept only since now.
        readBook(isDue: false)
    }

    func backupWords(_ approval: WalletApproval) async throws(WalletProblem) -> [String] {
        let wasOff = lacksFace
        do throws(WalletProblem) {
            return try await opening(approval, String(localized: "Show your seed phrase")) { [wallet] in try await wallet.vault.words($0) }
        } catch {
            // Just found out that the faces changed. Another try at the same face won't help.
            throw error == .faceIDRefused && lacksFace && !wasOff ? .needsFace : error
        }
    }

    func changePassword(to new: String, proof: WalletProof) async throws(WalletProblem) {
        let proof: Vault.Proof = switch proof {
        case .faceID: .face(reason: String(localized: "Set a new password"))
        case .words(let words): .words(words.joined(separator: " "))
        }
        try await Self.asking {
            do { try await wallet.vault.setPassword(new, proof: proof) } catch VaultError.faceChanged {
                lacksFace = true
                throw VaultError.faceChanged
            }
        }
    }

    func turnOnFace(password: String) async throws(WalletProblem) {
        try await Self.asking { try await wallet.vault.enrolFace(password: password) }
        lacksFace = false
    }

    func hasHistory() async -> Bool {
        if await wallet.vault.mayBeUsed { return true }
        return (try? await wallet.activity().isEmpty) != true
    }

    func check(words: [String]) async throws(WalletProblem) {
        try await Self.asking { try await wallet.vault.check(words: words.joined(separator: " ")) }
    }

    func logOut(_ approval: WalletApproval) async throws(WalletProblem) {
        try await opening(approval, String(localized: "Log out of your wallet")) { [wallet] in try await wallet.logOut($0) }
        await clear()
    }

    func startOver() async throws(WalletProblem) {
        guard await isOwner(String(localized: "Remove this wallet from your phone")) else { throw .faceIDRefused }
        try await Self.asking { try await wallet.abandon() }
        await clear()
    }

    private func clear() async {
        stay += 1
        await brain?.erase()
        await counter.forget()
        catchingUp?.cancel()
        (hasWallet, isLeftover, isKeyBehind, lacksFace) = (false, false, false, false)
        (lastSnapshot, waitingNear, offers, approvals) = (nil, 0, [:], [:])
        (askedAll, askedFresh, bringing) = (nil, nil, nil)
    }

    // MARK: What is held

    func snapshot() async throws(WalletProblem) -> WalletSnapshot {
        keepUp()
        let mine = stay
        async let waiting = wallet.waitingNear()
        let sheet = try await Self.asking { try await wallet.balances() }
        // Half a read would count a coin with no price as nothing.
        if sheet.hasHoles, lastSnapshot != nil { throw .offline }
        var fresh = WalletSnapshot(sheet)
        fresh.isWhole = sheet.coins.allSatisfy { $0.parts.isEmpty || $0.amount != nil }
        let near: Decimal?
        do { near = try await waiting?.decimal ?? 0 } catch { (near, fresh.isWhole) = (nil, false) }
        // Read for somebody who has logged out since.
        guard mine == stay else { throw .offline }
        waitingNear = near ?? waitingNear
        fresh.waitingNear = waitingNear
        let open = (try? await wallet.activity().filter(\.state.isOpen).compactMap(WalletActivity.init)) ?? []
        guard mine == stay else { throw .offline }
        fresh.moving = Set(fresh.coins.map(\.id).filter { id in open.contains { $0.touches(id) } })
        lastSnapshot = fresh
        return fresh
    }

    func outages() async -> [Outage] { await wallet.status.outages() }

    func chart(coin: WalletCoin.ID, range: WalletChartRange) async throws(WalletProblem) -> [WalletPricePoint] {
        guard let coin = CoinTable.coin(coin), let span = ChartSpan(rawValue: range.rawValue) else { throw .noPrice }
        return try await Self.asking { try await wallet.chart(coin, span) }.map { WalletPricePoint(date: $0.time, price: Decimal(price: $0.price)) }
    }

    func activity(coin: WalletCoin.ID) async throws(WalletProblem) -> [WalletActivity] {
        try await Self.asking { try await wallet.activity() }
            .compactMap(WalletActivity.init).filter { $0.touches(coin) }.sorted { $0.date > $1.date }
    }

    func moves() async -> [WalletActivity] {
        keepUp()
        // A quiet network must not hide a move that has just gone, so what is known shows after a moment.
        for _ in 0..<15 where catchingUp != nil && !Task.isCancelled { try? await Task.sleep(for: .milliseconds(100)) }
        return ((try? await wallet.activity()) ?? []).compactMap(WalletActivity.init).sorted { $0.date > $1.date }
    }

    func catchUp() async -> Bool { hasWallet && !isLeftover ? await wallet.book.catchUp() : false }

    /// Beside whatever goes on, behind the lock too, and nobody waits for it.
    private func readBook(isDue: Bool = true) {
        if hasWallet, !isLeftover { Task { [wallet] in await wallet.book.run(isDue: isDue) } }
    }

    func trail(of activity: WalletActivity) async -> WalletTrail? {
        guard let id = UUID(uuidString: activity.id) else { return nil }
        return await wallet.trail(of: id).map(WalletTrail.init)
    }

    func updates(to activity: WalletActivity) -> AsyncStream<WalletActivity> {
        follow { $0.id.uuidString == activity.id }
    }

    func saw(_ activity: WalletActivity) async {
        if let id = UUID(uuidString: activity.id) { await wallet.saw(id) }
    }

    func arrivals(at deposit: WalletDeposit) -> AsyncStream<WalletActivity> {
        // The address is this phone's own, so a record that names it too has nothing to say about it.
        follow { $0.kind == .deposit && $0.elsewhere != true && $0.legs[0].address == deposit.address && $0.state != .expired }
    }

    private func follow(_ isIt: @escaping @Sendable (Activity) -> Bool) -> AsyncStream<WalletActivity> {
        AsyncStream { stream in
            let task = Task { [wallet] in
                if let entry = try? await wallet.activity().first(where: isIt) {
                    for await next in wallet.updates(to: entry) { if let shown = WalletActivity(next) { stream.yield(shown) } }
                }
                stream.finish()
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }

    /// Asks what became of everything still open, beside the balance and never in its way. Addresses nobody has paid yet
    /// wait their turn: there can be many, and each stays open for days.
    private func keepUp() {
        guard catchingUp == nil, hasWallet, !isLeftover else { return }
        // Somebody who just showed an address is waiting for money at it, so a fresh one is asked about more often.
        let now = Date()
        func isDue(_ last: Date?, after seconds: TimeInterval) -> Bool { last.map { now.timeIntervalSince($0) >= seconds } ?? true }
        let asksAll = isDue(askedAll, after: 60), asksFresh = isDue(askedFresh, after: 10)
        if asksAll { askedAll = now }
        if asksFresh { askedFresh = now }
        catchingUp = Task { [wallet] in
            _ = try? await wallet.refresh { entry in
                ![.waiting, .expired].contains(entry.state) || asksAll || (asksFresh && now.timeIntervalSince(entry.date) < 3 * 3600)
            }
            catchingUp = nil
        }
    }

    // MARK: Moving money

    func swapQuote(_ request: WalletSwapRequest) async throws(WalletProblem) -> WalletSwapQuote {
        guard let target = CoinTable.coin(request.to) else { throw .noPrice }
        let offer = try await estimate(request.from, request.pay, .swap(into: target), slippage: request.slippage)
        return WalletSwapQuote(
            id: offer.id.uuidString,
            request: WalletSwapRequest(from: request.from, to: request.to, pay: offer.pays.amount.decimal, slippage: request.slippage),
            get: offer.gets.amount.decimal, minimum: offer.atLeast.decimal, fee: offer.cost.map(Decimal.init(price:)),
            share: offer.share.map(Decimal.init(price:)), shareRate: offer.shareRate.map(Decimal.init(price:)), expiresAt: .now.addingTimeInterval(Self.priceLife)
        )
    }

    func swap(_ quote: WalletSwapQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        try await approve(quote.id, approval, quote.card, quote.instead) { String(localized: "Swap \($0.pays.shown) into \($0.gets.symbol)") }
    }

    func networks(for address: String) -> [WalletNetwork] {
        Network.allCases.filter { $0.address(address) != nil }.map(WalletNetwork.init)
    }

    func sendQuote(_ request: WalletSendRequest) async throws(WalletProblem) -> WalletSendQuote {
        guard let network = Network(rawValue: request.network.id) else { throw .cannotSendThere }
        let offer = try await estimate(request.coin, request.amount, .send(to: request.address, on: network), slippage: nil)
        return WalletSendQuote(
            id: offer.id.uuidString,
            request: WalletSendRequest(
                coin: request.coin, network: request.network, address: offer.legs[0].quote.request.recipient, amount: offer.pays.amount.decimal
            ),
            fee: offer.fee?.decimal ?? 0, arrives: offer.gets.amount.decimal, minimum: offer.atLeast.decimal, payments: offer.legs.count,
            expiresAt: .now.addingTimeInterval(Self.priceLife)
        )
    }

    func send(_ quote: WalletSendQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        try await approve(quote.id, approval, quote.card, quote.instead) { String(localized: "Send \($0.pays.shown) to \(quote.request.address.shortAddress)") }
    }

    private func estimate(_ coin: WalletCoin.ID, _ amount: Decimal, _ goal: Spend.Goal, slippage: Decimal?) async throws(WalletProblem) -> Offer {
        guard let held = lastSnapshot?.coins.first(where: { $0.id == coin }) else { throw .notEnough(0) }
        guard let exact = Amount(amount, decimals: held.decimals) else { throw .notEnough(held.balance) }
        var spend = Spend(from: coin, amount: exact, goal: goal)
        if let slippage { spend.slippage = NSDecimalNumber(decimal: slippage * 10_000).intValue }
        let offer = try await Self.asking(held: held.balance) { [spend] in try await wallet.estimate(spend) }
        offers = offers.filter { $0.value.made.duration(to: .now) < .seconds(600) }
        offers[offer.id.uuidString] = offer
        return offer
    }

    private func approve(
        _ id: String, _ approval: WalletApproval, _ card: UUID?, _ instead: [UUID], _ reason: (Offer) -> String
    ) async throws(WalletProblem) -> WalletActivity {
        if let first = approvals[id] { return try await answer(first) }
        guard let offer = offers[id] else { throw .quoteExpired }
        let words = reason(offer)
        let first = Task { [wallet] in
            try await opening(approval, words) { try await wallet.approve(offer, with: $0, card: card, instead: instead) }
        }
        approvals[id] = first
        do {
            // Whoever gives up on this call gives up on the approval. The engine stops listening once the key has signed.
            return try await withTaskCancellationHandler { () async throws(WalletProblem) in try await answer(first) } onCancel: { first.cancel() }
        } catch {
            // Nothing was sent, so the same quote may be approved again.
            approvals[id] = nil
            throw error
        }
    }

    private func answer(_ approval: Task<Activity, any Error>) async throws(WalletProblem) -> WalletActivity {
        let sent = try await Self.asking { try await approval.value }
        guard let shown = WalletActivity(sent) else { throw .notTrusted }
        return shown
    }

    // MARK: Receiving

    var receivable: [WalletCoin] { CoinTable.all.map(WalletCoin.init) }

    func deposit(coin: WalletCoin.ID, network: WalletNetwork) async throws(WalletProblem) -> WalletDeposit {
        guard let coin = CoinTable.coin(coin), let place = Network(rawValue: network.id) else { throw .cannotSendThere }
        // Ask about this one at the next read.
        defer { askedAll = nil }
        return try await Self.asking {
            let found = try await wallet.receive(coin, on: place)
            let life: WalletDeposit.Life = if let expires = found.expires { .once(until: expires) } else {
                .permanent(waiting: try await wallet.waitingNear()?.decimal ?? 0)
            }
            return WalletDeposit(
                coin: coin.id, network: network, address: found.address, memo: found.memo, minimum: found.minimum?.decimal,
                came: found.came?.decimal, life: life
            )
        }
    }

    func bringIn(_ deposit: WalletDeposit, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        if let bringing { return try await answer(bringing) }
        let first = Task { [wallet] in
            try await opening(approval, String(localized: "Bring your NEAR into your balance")) { try await wallet.bringInNear(with: $0) }
        }
        bringing = first
        defer { if bringing == first { bringing = nil } }
        do {
            return try await withTaskCancellationHandler { () async throws(WalletProblem) in try await answer(first) } onCancel: { first.cancel() }
        } catch {
            // One is under way from before, so this shows how that one is doing.
            guard error == .alreadySent, let open = try? await wallet.activity().first(where: { $0.kind == .nearDeposit && $0.state.isOpen }),
                  let shown = WalletActivity(open) else { throw error }
            return shown
        }
    }

    // MARK: The agent

    /// What the agent sees of this wallet. It exists before the wallet does, and never keeps one alive.
    @MainActor
    private final class View {
        weak var wallet: LiveWallet?

        var window: WalletWindow {
            WalletWindow(snapshot: { await self.wallet?.recent() }, moves: { await self.wallet?.known() ?? [] }, own: { await self.wallet?.ownAddresses() ?? [] })
        }
    }

    /// A balance of the last half minute is good enough to talk about, and an older one is better than a long wait.
    private func recent() async -> WalletSnapshot? {
        if let lastSnapshot, abs(Date().timeIntervalSince(lastSnapshot.readAt)) < 30 { return lastSnapshot }
        let fresh = Task { try? await snapshot() }
        let late = Task {
            try await Task.sleep(for: .seconds(3))
            fresh.cancel()
        }
        defer { late.cancel() }
        return await fresh.value ?? lastSnapshot
    }

    /// What is on record, without asking anybody about what is still open.
    private func known() async -> [WalletActivity] { ((try? await wallet.activity()) ?? []).compactMap(WalletActivity.init).sorted { $0.date > $1.date } }

    private func ownAddresses() async -> Set<String> {
        guard case .ready(let account)? = try? await wallet.vault.state() else { return [] }
        return [account.id]
    }

    func noteOpening() async { await opens.tell() }

    // MARK: Points

    var hasPoints: Bool { counter.isOpen }

    func points(_ ask: PointsAsk) async throws(PointsProblem) -> PointsState {
        guard hasPoints else { throw .closed }
        let mine = stay
        guard let pass = await wallet.vault.points() else { throw .locked }
        let moves = ((try? await wallet.activity()) ?? []).flatMap(\.countable)
        let state = try await counter.ask(ask, for: pass, moves: moves)
        // Asked for somebody who has logged out since.
        guard mine == stay else { throw .offline }
        return state
    }

    // MARK: Words

    /// Runs `work` with what the person gave to open the key. A face that changed does not come back by itself: somebody
    /// with the phone's passcode can add one, so the owner turns Face ID on again in Settings.
    private func opening<T: Sendable>(
        _ approval: WalletApproval, _ reason: String, _ work: @escaping @Sendable (Vault.Unlock) async throws -> T
    ) async throws(WalletProblem) -> T {
        switch approval {
        case .faceID:
            return try await Self.asking {
                do { return try await work(.face(reason: reason)) } catch VaultError.faceChanged {
                    lacksFace = true
                    throw VaultError.faceChanged
                }
            }
        case .password(let password):
            return try await Self.asking { try await work(.password(password)) }
        }
    }

    private static func asking<T: Sendable>(held: Decimal = 0, _ work: () async throws -> T) async throws(WalletProblem) -> T {
        do { return try await work() } catch { throw WalletProblem(error, held: held) }
    }
}
