import Foundation
import Testing
@testable import Ryme

/// The card by itself: changes by hand while a quote is on its way, while Face ID is open and after it, and a saved chat with odd values. Nothing but what is
/// on the card is ever signed, and one wish is paid once.
@MainActor
struct PaysOnceTests {
    private static func find(_ id: WalletCoin.ID) -> WalletCoin? {
        SampleData.coins.first { $0.id == id }.map { coin in
            var coin = coin
            coin.balance = SampleData.balances[id] ?? 0
            return coin
        }
    }
    private static let usdc = find("usdc")!, base = usdc.networks[0], arb = usdc.networks[3], home = SampleData.address(on: base), other = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359"

    /// What SwiftUI does around the model: `onChange` after each change, and one task for each `watch`.
    @MainActor
    private final class Screen<Ask: Equatable> {
        private var last: Ask?, asking: Task<Void, Never>?
        private(set) var version = 0, changes: [Date] = []
        func see(_ ask: Ask, isOn: Bool, changed: Bool, _ quote: @escaping @MainActor () async -> Void) {
            if changed { version += 1; changes.append(.now) }
            guard ask != last else { return }
            last = ask
            asking?.cancel()
            if isOn { asking = Task { await quote() } }
        }
        func end() { asking?.cancel() }
    }

    struct Outcome { var approved = 0, calledOff = 0, refused = 0, late = 0, wrong: [String] = [] }

    private func send(_ seed: UInt64) async -> Outcome {
        var dice = Dice(seed), outcome = Outcome()
        let wallet = SampleWallet(arguments: ["-sample", "full", "-fast"]), card = SendCardModel(SendDraft(coin: "usdc", network: Self.base, address: Self.home, amount: 25)), screen = Screen<SendCardModel.Watch>()
        card.prepare(Self.find, isLoaded: true, service: wallet)
        var seen = card.draft, tap: Task<Void, Never>?
        func look() {
            let now = card.draft, isNew = now != seen
            if isNew { seen = now; card.edited() }
            let watch = card.watch(balance: 812, isLast: true)
            screen.see(watch, isOn: watch.isOn, changed: isNew) { await card.keepQuoted(balance: 812) }
        }
        look()
        for _ in 0..<14 {
            switch dice.roll(10) {
            case 0: card.send?.entry.type(["25", "30", "31.5"][dice.roll(3)])
            case 1: card.pick([Self.base, Self.arb][dice.roll(2)])
            case 2:
                card.send?.address = [Self.home, Self.other][dice.roll(2)]
                card.readAddress()
            case 3: card.renew()
            case 4: if dice.roll(6) == 0 { card.isReplaced.toggle() }
            case 5: card.pick(Self.find(["usdc", "eth"][dice.roll(2)])!, service: wallet)
            default:
                guard card.isOpen, card.isReady, card.send?.approving.isUnderWay != true else { break }
                let asked = card.request!, version = screen.version
                tap = Task {
                    let problem = await card.approve(.faceID) { _ in }
                    guard let sent = card.send?.tracked, case .sent(let amount, let coin, let to, let network) = sent.kind else { if problem == nil { outcome.calledOff += 1 } else { outcome.refused += 1 }; return }
                    outcome.approved += 1
                    if WalletSendRequest(coin: coin, network: network, address: to, amount: amount) != asked { outcome.wrong.append("\(seed): signed \(amount) \(coin) \(network.id), tapped on \(asked.amount) \(asked.coin) \(asked.network.id)") }
                    let early = screen.changes.dropFirst(version).filter { $0 < sent.date }
                    if !early.isEmpty { outcome.wrong.append("\(seed): changed \(early.map { Int(sent.date.timeIntervalSince($0) * 1000) }) ms before it was signed, and went all the same") }
                    outcome.late += screen.changes.count - version - early.count
                }
            }
            look()
            try? await Task.sleep(for: .milliseconds([0, 5, 40, 320, 400][dice.roll(5)]))
            look()
        }
        await tap?.value
        screen.end()
        return outcome
    }

    private func swap(_ seed: UInt64) async -> Outcome {
        var dice = Dice(seed), outcome = Outcome()
        let wallet = SampleWallet(arguments: ["-sample", "full", "-fast"]), card = SwapCardModel(.init(from: "sol", to: "usdc", pay: 4)), screen = Screen<SwapCardModel.Watch>()
        card.prepare(Self.find, isLoaded: true)
        var seen = card.draft, tap: Task<Void, Never>?
        func balance() -> Decimal { card.swap.flatMap { Self.find($0.from)?.balance } ?? 0 }
        func look() {
            let now = card.draft, isNew = now != seen
            if isNew { seen = now; card.edited() }
            let watch = card.watch(balance: balance(), isLast: true)
            screen.see(watch, isOn: watch.isOn, changed: isNew) { await card.swap?.keepQuoted(balance: balance(), service: wallet) }
        }
        look()
        for _ in 0..<14 {
            switch dice.roll(9) {
            case 0: card.swap?.entry.type(["4", "3", "1.5"][dice.roll(3)])
            case 1: card.pick(Self.find(["usdc", "eth", "btc"][dice.roll(3)])!)
            case 2: card.flip(Self.find)
            case 3: card.renew()
            case 4: if dice.roll(6) == 0 { card.isReplaced.toggle() }
            default:
                guard card.isOpen, card.isReady, card.swap?.approving.isUnderWay != true, let model = card.swap else { break }
                let asked = card.draft, version = screen.version
                tap = Task {
                    let problem = await card.approve(.faceID, service: wallet) { _ in }
                    guard let sent = model.tracked, case .swap(let paid, let from, _, let to) = sent.kind else { if problem == nil { outcome.calledOff += 1 } else { outcome.refused += 1 }; return }
                    outcome.approved += 1
                    if paid != asked.pay || from != asked.from || to != asked.to { outcome.wrong.append("\(seed): signed \(paid) \(from) to \(to), tapped on \(asked)") }
                    let early = screen.changes.dropFirst(version).filter { $0 < sent.date }
                    if !early.isEmpty { outcome.wrong.append("\(seed): changed \(early.map { Int(sent.date.timeIntervalSince($0) * 1000) }) ms before it was signed, and went all the same") }
                    outcome.late += screen.changes.count - version - early.count
                }
            }
            look()
            try? await Task.sleep(for: .milliseconds([0, 5, 40, 320, 400][dice.roll(5)]))
            look()
        }
        await tap?.value
        screen.end()
        return outcome
    }

    @Test(arguments: ["send", "swap"]) func whatIsSignedIsWhatWasOnTheCard(_ kind: String) async {
        var all = Outcome()
        await withTaskGroup(of: Outcome.self) { group in
            for seed in 1...600 { group.addTask { kind == "send" ? await send(UInt64(seed)) : await swap(UInt64(seed)) } }
            for await one in group { all = Outcome(approved: all.approved + one.approved, calledOff: all.calledOff + one.calledOff, refused: all.refused + one.refused, late: all.late + one.late, wrong: all.wrong + one.wrong) }
        }
        #expect(all.wrong.isEmpty && all.approved > 100 && all.calledOff > 5, "\(all.wrong.prefix(5))")
    }

    /// A saved chat with values that make no sense. Nothing in it can be approved that isn't on the card, and nothing ends the app.
    @Test func aFileWithOddValues() async throws {
        let net = #""network":{"id":"base","name":"Base","canSend":true}"#, home = #""address":"\#(Self.home)""#
        let sends = [#"{}"#, #"{"coin":"usdc",\#(net),\#(home),"amount":"-5","known":[]}"#, #"{"coin":"usdc",\#(net),\#(home),"amount":"0"}"#, #"{"coin":"usdc",\#(net),\#(home),"amount":"1e40"}"#,
                     #"{"coin":"usdc",\#(net),\#(home),"amount":"25.123456789"}"#, #"{"coin":"nope",\#(net),\#(home),"amount":"25"}"#, #"{"coin":"usdc","network":{"id":"base","name":"Arbitrum","canSend":true},\#(home),"amount":"25"}"#,
                     #"{"coin":"usdc","network":{"id":"xyz","name":"Base","canSend":true},\#(home),"amount":"25"}"#, #"{"coin":"usdc",\#(net),"address":"0x1","amount":"25"}"#, #"{"coin":"btc",\#(net),\#(home),"amount":"0.01"}"#, #"{"coin":"usdc",\#(net),\#(home)}"#]
        for text in sends {
            let saved = try JSONDecoder().decode(SavedChat.Card.self, from: Data(#"{"id":"\#(UUID())","card":{"send":{"_0":\#(text)}},"replaces":["\#(UUID())"]}"#.utf8)), slot = CardSlot(saved: saved, candles: nil)
            guard case .send(let card) = slot.live else { Issue.record("no send"); continue }
            card.prepare(Self.find, isLoaded: true, service: SampleWallet(arguments: ["-sample", "full", "-fast"]))
            #expect(!card.isReady && !card.watch(balance: 812, isLast: true).isOn, "nobody asked for a price yet")
            if let request = card.request { #expect(request.amount > 0 && request.amount == card.draft.amount && request.address == card.draft.address && request.network == card.draft.network && request.amount == card.send?.entry.amount) }
        }
        for text in [#"{"from":"sol","to":"sol","pay":"1"}"#, #"{"from":"sol","to":"usdc","pay":"-1","slippage":"5"}"#, #"{"from":"sol","pay":"1","slippage":"0.5"}"#, #"{"from":"nope","to":"usdc","pay":"1"}"#, #"{"from":"sol","to":"usdc"}"#] {
            let saved = try JSONDecoder().decode(SavedChat.Card.self, from: Data(#"{"id":"\#(UUID())","card":{"swap":{"_0":\#(text)}}}"#.utf8))
            guard case .swap(let card) = CardSlot(saved: saved, candles: nil).live else { Issue.record("no swap"); continue }
            card.prepare(Self.find, isLoaded: true)
            #expect(!card.isReady && card.draft.slippage <= Decimal(string: "0.01")! || card.isUnknown)
        }
    }

    /// From the signature on the money goes, and the swap service can take half a minute to say so. Until then nothing beside the card takes it back, after two seconds the card says that it is being
    /// checked, and the same wish typed once more can't be paid.
    @Test(arguments: ["Try again", "Edit", "Not now"]) func aWishIsPaidOnceWhileTheAnswerIsSlow(_ way: String) async throws {
        let store = MemoryStore(), suite = freshSuite(), net = PretendNetwork(), folder = URL.temporaryDirectory.appending(path: UUID().uuidString), gate = Gate()
        _ = try await Vault(store: store, suite: suite).restore(phrase: phrase, password: "long enough")
        (net.holdings, net.now) = (["nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near": 100_000_000], Date())
        let call = ScriptedDoor.call("send", #"{"amount":"25","coin":"USDC","network":"base","to":"\#(TestWallet.new)"}"#), door = ScriptedDoor([call], [.text("Your card is up.")], [call], [.text("Your card is up.")])
        let live = try await LiveWallet(net.wallet(Vault(store: store, suite: suite), folder: folder), door: door, memory: ChatStore(file: folder.appending(path: "agent.json")))
        try await live.unlock(.faceID)
        let brain = try #require(live.brain), agent = AgentModel(), coins = try await live.snapshot().coins
        brain.settings.isAgreed = true
        agent.connect(brain)

        func priced() async throws -> (slot: CardSlot, card: SendCardModel) {
            for _ in 0..<500 where agent.isWorking { try? await Task.sleep(for: .milliseconds(10)) }
            let slot = try #require(agent.open?.turns.last?.answer.cards.first)
            guard case .send(let card) = slot.live else { throw WalletProblem.noPrice }
            card.prepare({ id in coins.first { $0.id == id } }, isLoaded: true, service: live)
            let asking = Task { await card.keepQuoted(balance: 100) }
            for _ in 0..<300 where !card.isReady && card.send?.problem == nil { try? await Task.sleep(for: .milliseconds(10)) }
            asking.cancel()
            return (slot, card)
        }
        let wish = "send 25 usdc on base to \(TestWallet.new)"
        agent.send(wish)
        let first = try await priced()
        #expect(first.card.isReady, "\(String(describing: first.card.send?.problem))")
        net.slow["submit-intent"] = gate
        let approving = Task { await first.card.approve(.faceID) { agent.noted($0, on: first.slot) } }
        await gate.arrival()
        #expect(first.slot.hasMovedMoney, "It is signed and on its way, and the chat says that nothing has moved")
        switch way {
        case "Edit": agent.revise(agent.open!.turns.last!)
        case "Not now": #expect(!first.card.decline())
        default: agent.retry()
        }
        #expect(agent.open?.turns.count == 1 && agent.open?.turns.last?.answer.cards.first === first.slot && agent.draft.isEmpty && !agent.isWorking)
        _ = await approving.value
        #expect(first.card.send?.tracked?.status == .checking, "The answer isn't there yet, and the card says so")
        agent.send(wish)
        let second = try await priced()
        _ = await second.card.approve(.faceID) { agent.noted($0, on: second.slot) }
        #expect(second.card.send?.tracked == nil)
        await gate.open()
        #expect(net.submitted.count == 1, "25 USDC were asked for once, and sent \(net.submitted.count) times")
    }

    /// The same for a typed amount on a swap card: `SendCard` calls the approval off the moment something changes, and `SwapCard` waits for its next price to start.
    @Test func aTypedAmountCallsTheSwapOff() async {
        let wallet = SampleWallet(arguments: ["-sample", "full", "-fast"]), card = SwapCardModel(.init(from: "sol", to: "usdc", pay: 4))
        card.prepare(Self.find, isLoaded: true)
        let asking = Task { await card.swap?.keepQuoted(balance: 8, service: wallet) }
        for _ in 0..<200 where !card.isReady { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
        let approving = Task { await card.approve(.faceID, service: wallet) { _ in } }
        try? await Task.sleep(for: .milliseconds(20))
        card.swap?.entry.type("3")
        // What the view does at once. The new quoting task comes a frame later.
        card.edited()
        _ = await approving.value
        if case .swap(let paid, _, _, _)? = card.swap?.tracked?.kind { #expect(paid == 3, "\(paid) SOL were signed, and the card said 3") }
    }

    private struct Dice {
        private var state: UInt64
        init(_ seed: UInt64) { state = seed &* 0x9E37_79B9_7F4A_7C15 | 1 }
        mutating func roll(_ sides: Int) -> Int {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Int((state >> 33) % UInt64(sides))
        }
    }
}
