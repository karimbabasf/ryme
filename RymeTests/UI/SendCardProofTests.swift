import Foundation
import Testing
@testable import Ryme

/// The card by itself: changes by hand while a quote is on its way, while Face ID is open and after it, and a saved chat with odd values. Nothing but what is on the card is ever signed.
@MainActor
struct SendCardProofTests {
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

    private struct Outcome { var approved = 0, calledOff = 0, wrong: [String] = [] }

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
                    guard let sent = card.send?.tracked, case .sent(let amount, let coin, let to, let network) = sent.kind else { outcome.calledOff += problem == nil ? 1 : 0; return }
                    outcome.approved += 1
                    if WalletSendRequest(coin: coin, network: network, address: to, amount: amount) != asked { outcome.wrong.append("\(seed): signed \(amount) \(coin) \(network.id), tapped on \(asked.amount) \(asked.coin) \(asked.network.id)") }
                    let early = screen.changes.dropFirst(version).filter { $0 < sent.date }
                    if !early.isEmpty { outcome.wrong.append("\(seed): changed \(early.map { Int(sent.date.timeIntervalSince($0) * 1000) }) ms before it was signed, and went all the same") }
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

    @Test func whatIsSignedIsWhatWasOnTheCard() async {
        var all = Outcome()
        await withTaskGroup(of: Outcome.self) { group in
            for seed in 1...300 { group.addTask { await send(UInt64(seed)) } }
            for await one in group { all = Outcome(approved: all.approved + one.approved, calledOff: all.calledOff + one.calledOff, wrong: all.wrong + one.wrong) }
        }
        #expect(all.wrong.isEmpty && all.approved > 50 && all.calledOff > 5, "\(all.approved) approved, \(all.calledOff) called off, \(all.wrong.prefix(5))")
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
