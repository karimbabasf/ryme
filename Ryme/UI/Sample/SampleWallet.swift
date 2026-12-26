#if DEBUG
import Foundation
import WalletCore

/// A pretend wallet for building and testing the screens. Compiled out of Release.
/// `-sample <scenario>` picks the state and turns it on, `-open` skips the lock, `-fast` removes the waits, `-slow-face` leaves time to tap something else, and `-slow-price` to
/// see what an approval waits for before the face.
@MainActor
final class SampleWallet: WalletService {
    enum Scenario: String {
        case new, full, empty, loading, offline
        case offlineCold = "offline-cold"
        case faceRefused = "face-refused"
        case expired, checking, refunded, held, moved, arrived, incoming, leftover, unpriced, costly, eaten, short
        case noPrice = "no-price"
        case neverLeft = "never-left"
        case stillChecking = "still-checking"
        case mayHaveGone = "may-have-gone"
        case newFace = "new-face"
        case keyBehind = "key-behind"
        case twoPayments = "two-payments"
        /// NEAR Intents doesn't answer.
        case silent
        /// TON is closed, or all of NEAR Intents, and in the last one for eight seconds.
        case paused
        case pausedAll = "paused-all"
        case pausedEnds = "paused-ends"
    }

    /// `-points <case>`: how the points server is doing.
    enum PointsCase: String {
        case full, new, offline, closed, slow, refused, tomorrow
        /// Answers the first time and never again.
        case dropped
    }

    static let password = "plain sample"

    private(set) var hasWallet: Bool
    private(set) var lastSnapshot: WalletSnapshot?
    let startsOpen: Bool
    var isLeftover: Bool { hasWallet && scenario == .leftover }
    var isKeyBehind: Bool { scenario == .keyBehind }
    private(set) var lacksFace: Bool

    private let scenario: Scenario
    private let isFast: Bool
    /// `-short-prices` makes them run out after two seconds.
    private let quoteLife: TimeInterval
    private var password = SampleWallet.password
    private var balances: [WalletCoin.ID: Decimal]
    private var history: [WalletActivity]
    private var waitingNear: Decimal = 4.2
    private var hasRefusedOnce = false
    private var nextID = 100
    private let pointsCase: PointsCase
    private var pointsState: PointsState
    private var incoming: String?
    private let opened = Date()

    init(arguments: [String]) {
        let name = arguments.firstIndex(of: "-sample").flatMap { arguments.dropFirst($0 + 1).first }
        let scenario = name.flatMap(Scenario.init) ?? .full
        self.scenario = scenario
        isFast = arguments.contains("-fast")
        pointsCase = arguments.firstIndex(of: "-points").flatMap { arguments.dropFirst($0 + 1).first }.flatMap(PointsCase.init) ?? (scenario == .full ? .full : .new)
        pointsState = pointsCase == .new ? .sampleNew : .sampleFull
        quoteLife = arguments.contains("-short-prices") ? 2 : 30
        hasWallet = scenario != .new && scenario != .keyBehind
        lacksFace = scenario == .newFace
        startsOpen = hasWallet && arguments.contains("-open")
        let holdsMoney = hasWallet && scenario != .empty
        balances = holdsMoney ? SampleData.balances : [:]
        // Something that goes over TON.
        if scenario == .paused { balances["gram"] = Decimal(string: "12.5") }
        history = holdsMoney ? SampleData.history + (arguments.contains("-paid") ? SampleData.paid : []) : []
        if scenario == .offline {
            lastSnapshot = WalletSnapshot(coins: coins, readAt: .now.addingTimeInterval(-12 * 60))
        }
    }

    func create(password: String) async throws(WalletProblem) {
        await wait(0.4)
        self.password = password
        hasWallet = true
    }

    func restore(words: [String], password: String) async throws(WalletProblem) {
        await wait(0.5)
        if let odd = words.first(where: { !Mnemonic.isValidWord(word: $0) }) { throw .unknownWord(odd) }
        guard words == SampleData.words else { throw .wordsDoNotMatch }
        self.password = password
        balances = SampleData.balances
        hasWallet = true
    }

    func unlock(_ approval: WalletApproval) async throws(WalletProblem) {
        try await check(approval)
    }

    func backupWords(_ approval: WalletApproval) async throws(WalletProblem) -> [String] {
        if case .password = approval, !lacksFace { throw .needsFace }
        try await check(approval)
        return SampleData.words
    }

    func hasHistory() async -> Bool { !history.isEmpty }

    func check(words: [String]) async throws(WalletProblem) {
        await wait(CommandLine.arguments.contains("-slow-words") ? 3 : 0.4)
        if let odd = words.first(where: { !Mnemonic.isValidWord(word: $0) }) { throw .unknownWord(odd) }
        guard words == SampleData.words else { throw Mnemonic.isValid(mnemonic: words.joined(separator: " ")) ? .wordsOfAnother : .wordsDoNotMatch }
    }

    func logOut(_ approval: WalletApproval) async throws(WalletProblem) {
        try await check(approval)
        try await startOver()
    }

    func startOver() async throws(WalletProblem) {
        hasWallet = false
        (balances, history, lastSnapshot) = ([:], [], nil)
    }

    func changePassword(to new: String, proof: WalletProof) async throws(WalletProblem) {
        switch proof {
        case .faceID: try await check(.faceID)
        case .words(let words): try await check(words: words)
        }
        password = new
    }

    func turnOnFace(password: String) async throws(WalletProblem) {
        try await check(.password(password))
        lacksFace = false
    }

    func snapshot() async throws(WalletProblem) -> WalletSnapshot {
        if scenario == .loading { await wait(forever: true) }
        await wait(0.35)
        if scenario == .offline || scenario == .offlineCold { throw .offline }
        let fresh = WalletSnapshot(coins: coins, readAt: .now, waitingNear: scenario == .arrived ? waitingNear : 0)
        lastSnapshot = fresh
        return fresh
    }

    private var isAllPaused: Bool { scenario == .pausedAll || scenario == .pausedEnds && opened.timeIntervalSinceNow > -8 }

    func outages() async -> [Outage] {
        let since = Date.now.addingTimeInterval(-9000)
        if isAllPaused { return [Outage(of: .everything, way: .both, since: since)] }
        return scenario == .paused ? [Outage(of: .network(.ton), way: .both, since: since)] : []
    }

    func chart(coin: WalletCoin.ID, range: WalletChartRange) async throws(WalletProblem) -> [WalletPricePoint] {
        await wait(0.15)
        if scenario == .offline { throw .offline }
        guard let found = coins.first(where: { $0.id == coin }), found.hasChart else { throw .noPrice }
        return SampleData.chart(for: found, range: range)
    }

    func activity(coin: WalletCoin.ID) async throws(WalletProblem) -> [WalletActivity] {
        history.filter { $0.touches(coin) }.sorted { $0.date > $1.date }
    }

    func moves() async -> [WalletActivity] {
        if scenario == .incoming, incoming == nil {
            let found = WalletActivity(id: newID(), kind: .received(25, coin: "usdc"), date: .now, status: .moving)
            incoming = found.id
            history.append(found)
        }
        for index in history.indices where history[index].status == .moving {
            let age = Date.now.timeIntervalSince(history[index].date)
            if age > 7 { history[index].isConfirmed = true }
            if age > 14, let ended = ending(history[index]) { settle(ended) }
        }
        return history.sorted { $0.date > $1.date }
    }

    private func ending(_ activity: WalletActivity) -> WalletActivity? {
        if scenario == .checking { return nil }
        var settled = activity
        settled.status = switch scenario {
        case .refunded: .refunded
        case .held: .held
        case .neverLeft: .neverLeft
        default: .done
        }
        if settled.status == .done, case .sent(let amount, let coin, _, _) = activity.kind { settled.arrived = amount - fee(of: coin) }
        return settled
    }

    func trail(of activity: WalletActivity) async -> WalletTrail? {
        await wait(0.3)
        let near = WalletNetwork(id: "near", name: "NEAR")
        func mark(_ step: WalletTrail.Mark.Step, _ network: WalletNetwork, _ hash: String, _ page: String) -> WalletTrail.Mark {
            .init(step: step, network: network, hash: hash, page: URL(string: page + hash))
        }
        let settled = mark(.settled, near, "8Kx2mSampleTxFmT4pQ7vYbN3cRzW6hJ9sLdE5gA1uXk", "https://nearblocks.io/txns/"), reference = SampleData.address(on: near)
        let page = URL(string: "https://explorer.near-intents.org/transactions/\(reference)")!
        func worth(_ amount: Decimal?, _ id: WalletCoin.ID) -> Decimal? { amount.flatMap { amount in coins.first { $0.id == id }?.price.map { $0 * amount } } }
        switch activity.kind {
        case .swap(let paid, let from, _, _):
            let worth = worth(paid, from)
            return WalletTrail(marks: [settled], pages: [page], references: [reference], worth: worth, cost: worth.map { $0 * 25 / 10_000 })
        case .sent(let amount, let coin, _, let network):
            let paidOut = mark(.paidOut, network, "5sSampLeTxqZ8nWc3VtR1yHkP6bJ4mD9fXgU2eAoT7LiN", "https://solscan.io/tx/")
            return WalletTrail(marks: activity.status == .done ? [settled, paidOut] : [settled], pages: [page], references: [reference], network: network, worth: worth(amount, coin))
        case .received(_, let coin):
            let network = coins.first { $0.id == coin }?.networks.first
            return WalletTrail(marks: [network.map { mark(.came, $0, "4f1eSampleTx09b7c3d25a68e1f04b92d7a3c5e8f1062b4d97", "https://mempool.space/tx/") }, settled].compactMap(\.self), pages: [page], references: [reference], network: network)
        }
    }

    func updates(to activity: WalletActivity) -> AsyncStream<WalletActivity> {
        AsyncStream { stream in
            let task = Task {
                stream.yield(activity)
                await wait(3)
                guard !Task.isCancelled, let settled = ending(activity) else { return }
                settle(settled)
                stream.yield(settled)
                stream.finish()
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }

    func saw(_ activity: WalletActivity) async {}
    func catchUp() async -> Bool { false }

    func arrivals(at deposit: WalletDeposit) -> AsyncStream<WalletActivity> {
        AsyncStream { stream in
            let task = Task {
                guard scenario == .arrived || scenario == .short else { return }
                await wait(1.5)
                let half = (deposit.minimum ?? 0) / 4
                var seen = WalletActivity(id: newID(), kind: .received(25, coin: deposit.coin), date: .now, status: .moving)
                if scenario == .short {
                    seen = WalletActivity(id: seen.id, kind: .received(half, coin: deposit.coin), date: .now, status: .short(missing: half * 3, until: .now.addingTimeInterval(24 * 3600)))
                }
                stream.yield(seen)
                guard scenario == .arrived else { return }
                await wait(1.5)
                seen.isConfirmed = true
                stream.yield(seen)
                await wait(1.5)
                let done = WalletActivity(id: seen.id, kind: .received(25, coin: deposit.coin), date: .now, status: .done)
                history.append(seen)
                settle(done)
                stream.yield(done)
                stream.finish()
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }

    func swapQuote(_ request: WalletSwapRequest) async throws(WalletProblem) -> WalletSwapQuote {
        await wait(0.3)
        if scenario == .noPrice { throw .noPrice }
        if scenario == .silent { throw .silent("NEAR Intents") }
        if isAllPaused { throw .paused(nil) }
        if scenario == .costly { throw .tooCostly(Decimal(string: "0.041")!) }
        guard let from = coins.first(where: { $0.id == request.from }), let fromPrice = from.price,
              let to = coins.first(where: { $0.id == request.to }), let toPrice = to.price else { throw .noPrice }
        let smallest = (2 / fromPrice).rounded(6, .up)
        if request.pay < smallest { throw .belowMinimum(smallest) }
        if request.pay > from.balance { throw .notEnough(from.balance) }
        let dollars = request.pay * fromPrice
        let fee = dollars * 55 / 10_000
        // Once it has said so, the price really is worse.
        let worse: Decimal = scenario == .moved && hasRefusedOnce ? Decimal(string: "0.988")! : 1
        let get = ((dollars - fee) / toPrice * worse).rounded(to.decimals, .down)
        return WalletSwapQuote(
            id: newID(), request: request, get: get,
            minimum: (get * (1 - request.slippage)).rounded(to.decimals, .down),
            fee: fee, share: dollars * 25 / 10_000, shareRate: 25 / 10_000, expiresAt: .now.addingTimeInterval(quoteLife)
        )
    }

    func swap(_ quote: WalletSwapQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        await wait(CommandLine.arguments.contains("-slow-price") ? 8 : 0.4)
        await ApprovalTurn.tell(.face)
        try await check(approval)
        try refuseOnce()
        let request = quote.request
        return await sending(.swap(paid: request.pay, from: request.from, got: quote.get, to: request.to))
    }

    func networks(for address: String) -> [WalletNetwork] {
        SampleData.networks(for: address)
    }

    func sendQuote(_ request: WalletSendRequest) async throws(WalletProblem) -> WalletSendQuote {
        await wait(0.3)
        if scenario == .silent { throw .silent("NEAR Intents") }
        if isAllPaused { throw .paused(nil) }
        if scenario == .paused, request.network.id == "ton" { throw .paused("TON") }
        guard let coin = coins.first(where: { $0.id == request.coin }), let price = coin.price else { throw .noPrice }
        let smallest = (1 / price).rounded(6, .up)
        if request.amount < smallest { throw .belowMinimum(smallest) }
        if request.amount > coin.balance { throw .notEnough(coin.balance) }
        // The price that got worse takes too much of it.
        if scenario == .eaten, hasRefusedOnce { throw .tooCostly(Decimal(string: "0.041")!) }
        let fee = fee(of: request.coin), arrives = request.amount - fee
        return WalletSendQuote(
            id: newID(), request: request, fee: fee, arrives: arrives,
            minimum: coin.networks.count > 1 ? (arrives * 995 / 1000).rounded(coin.decimals, .down) : arrives,
            payments: scenario == .twoPayments ? 2 : 1, expiresAt: .now.addingTimeInterval(quoteLife)
        )
    }

    private func fee(of id: WalletCoin.ID) -> Decimal {
        guard let coin = coins.first(where: { $0.id == id }), let price = coin.price else { return 0 }
        return (Decimal(string: "0.45")! / price).rounded(min(coin.decimals, 8), .up)
    }

    func send(_ quote: WalletSendQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        await wait(CommandLine.arguments.contains("-slow-price") ? 8 : 0.4)
        await ApprovalTurn.tell(.face)
        try await check(approval)
        try refuseOnce()
        let request = quote.request
        return await sending(.sent(request.amount, coin: request.coin, to: request.address, network: request.network))
    }

    var receivable: [WalletCoin] { SampleData.coins }

    func deposit(coin: WalletCoin.ID, network: WalletNetwork) async throws(WalletProblem) -> WalletDeposit {
        await wait(0.4)
        if scenario == .offline || scenario == .offlineCold { throw .offline }
        if scenario == .silent { throw .silent("NEAR Intents") }
        // One that was made before the pause is still shown, and a new one is not made.
        if isAllPaused || scenario == .paused && network.id == "ton" && CommandLine.arguments.contains("-no-address") { throw .noPrice }
        let isNear = coin == "near"
        return WalletDeposit(
            coin: coin, network: network, address: SampleData.address(on: network), memo: network.id == "stellar" ? "1234567890" : nil,
            minimum: isNear ? Decimal(string: "0.17")! : coins.first { $0.id == coin }?.price.map { (2 / $0).rounded(4, .up) },
            life: isNear ? .permanent(waiting: waitingNear) : .once(until: .now.addingTimeInterval(24 * 3600))
        )
    }

    func bringIn(_ deposit: WalletDeposit, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity {
        try await check(approval)
        guard case .permanent(let waiting) = deposit.life else { throw .noPrice }
        waitingNear = 0
        return record(.received(waiting, coin: deposit.coin))
    }

    private var coins: [WalletCoin] {
        SampleData.coins.map { coin in
            var coin = coin
            coin.balance = balances[coin.id] ?? 0
            if scenario == .unpriced, coin.id == "usdc" { coin.price = nil }
            return coin
        }
    }

    private func check(_ approval: WalletApproval) async throws(WalletProblem) {
        await wait(CommandLine.arguments.contains("-slow-face") ? 8 : 0.6, forever: scenario == .loading)
        if Task.isCancelled { throw .offline }
        switch approval {
        case .faceID: if scenario == .faceRefused || scenario == .leftover || lacksFace { throw .faceIDRefused }
        case .password(let text): if text != password { throw .wrongPassword }
        }
    }

    private func refuseOnce() throws(WalletProblem) {
        guard !hasRefusedOnce else { return }
        hasRefusedOnce = true
        switch scenario {
        case .expired: throw .quoteExpired
        case .moved, .eaten: throw .priceMoved
        case .stillChecking: throw .stillChecking(until: .now.addingTimeInterval(isFast ? 8 : 180))
        case .mayHaveGone: throw .lastMayHaveGone
        default: break
        }
    }

    /// Written down at once, and the answer takes a moment.
    private func sending(_ kind: WalletActivity.Kind) async -> WalletActivity {
        let sent = record(kind)
        await ApprovalTurn.tell(.going)
        await wait(0.3)
        return sent
    }

    private func record(_ kind: WalletActivity.Kind) -> WalletActivity {
        // `-late`: it was made two hours ago. `-nearly-late`: in twelve seconds it will be an hour.
        let age: TimeInterval = CommandLine.arguments.contains("-late") ? 7200 : CommandLine.arguments.contains("-nearly-late") ? 3588 : 0
        let date = Date.now.addingTimeInterval(-age)
        var activity = WalletActivity(id: newID(), kind: kind, date: date, status: scenario == .checking ? .checking : .moving)
        activity.references = [SampleData.address(on: WalletNetwork(id: "near", name: "NEAR"))]
        history.append(activity)
        return activity
    }

    private func settle(_ activity: WalletActivity) {
        guard let index = history.firstIndex(where: { $0.id == activity.id }), !history[index].status.isOver else { return }
        history[index] = activity
        guard activity.status == .done else { return }
        switch activity.kind {
        case .swap(let paid, let from, let got, let to):
            balances[from, default: 0] -= paid
            balances[to, default: 0] += got
        case .sent(let amount, let coin, _, _): balances[coin, default: 0] -= amount
        case .received(let amount, let coin): balances[coin, default: 0] += amount ?? 0
        }
    }

    private func newID() -> String {
        nextID += 1
        return "sample-\(nextID)-\(UUID().uuidString.prefix(4))"
    }

    func noteOpening() async {}

    // MARK: Points

    var hasPoints: Bool { pointsCase != .closed }
    private var answers = 0

    func points(_ ask: PointsAsk) async throws(PointsProblem) -> PointsState {
        if pointsCase == .slow { await wait(forever: true) }
        await wait(0.4)
        answers += 1
        switch pointsCase {
        case .offline: throw .offline
        case .dropped where ask != .hello && ask != .visit: throw .offline
        case .refused: throw .refused
        case .tomorrow: throw .tomorrow
        default: break
        }
        pointsState.claimed = nil
        switch ask {
        case .hello, .visit: pointsState.dripped = pointsState.dripped ?? 0
        case .claim:
            let ready = pointsState.ready()
            guard ready >= .smallest else { throw .nothing }
            (pointsState.balance, pointsState.claimed) = (pointsState.balance + ready, ready)
            (pointsState.dripped, pointsState.fromSwaps, pointsState.fromTasks) = (0, Points(), Points())
        case .check(let id):
            // One of them turns out to be done, the others stay where they are.
            guard id == "send", let at = pointsState.tasks.firstIndex(where: { $0.id == id }), !pointsState.tasks[at].isDone else { break }
            let task = pointsState.tasks[at]
            pointsState.tasks[at] = .init(id: id, points: task.points, goal: task.goal, reached: task.goal, measure: task.measure, isDone: true)
            pointsState.fromTasks = pointsState.fromTasks + task.points
        }
        return pointsState
    }

    private func wait(_ seconds: Double = 0, forever: Bool = false) async {
        try? await Task.sleep(for: forever ? .seconds(86_400) : .seconds(isFast ? seconds / 10 : seconds))
    }
}

extension PointsState {
    private static func task(_ id: String, _ points: Double, _ goal: Decimal, _ reached: Decimal, _ measure: Task.Measure) -> Task {
        Task(id: id, points: Points(units: Int64(points * Double(Points.one))), goal: goal, reached: min(reached, goal), measure: measure, isDone: reached >= goal)
    }

    /// Somebody who claimed a few days ago and has swapped since.
    static let sampleFull = PointsState(
        balance: Points(units: 15_984_000), fromSwaps: Points(units: 13_387_680), dripped: 18.4 * 3600, swapped: Decimal(string: "227.68")!,
        tasks: [
            task("receive", 0.5, 5, 250, .dollars), task("swap", 1, 5, 227, .dollars), task("send", 0.5, 10, 0, .dollars), task("coins", 2, 3, 2, .coins),
            task("claims", 0.5, 7, 3, .days), task("weeks", 3, 4, 1, .weeks), task("hold", 2, 30, 12, .days), task("volume", 3, 500, Decimal(string: "227.68")!, .dollars),
        ]
    )
    /// A wallet from today.
    static let sampleNew = PointsState(tasks: [
        task("receive", 0.5, 5, 0, .dollars), task("swap", 1, 5, 0, .dollars), task("send", 0.5, 10, 0, .dollars), task("coins", 2, 3, 0, .coins),
        task("claims", 0.5, 7, 0, .days), task("weeks", 3, 4, 0, .weeks), task("hold", 2, 30, 0, .days), task("volume", 3, 500, 0, .dollars),
    ])
}
#endif
