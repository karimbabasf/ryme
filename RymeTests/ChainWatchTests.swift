import Foundation
import Testing
@testable import Ryme

/// What the chain itself shows about a deposit address, with the answers the public nodes really give.
struct ChainWatchTests {
    private func watch(_ answers: [String: String]) -> ChainWatch {
        ChainWatch(http: HTTP { request in
            let asked = (request.url?.absoluteString ?? "") + " " + String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            guard let answer = answers.first(where: { asked.contains($0.key) })?.value else { throw HTTP.NoAnswer() }
            return (Data(answer.utf8), 200)
        })
    }

    private let address = "0x52908400098527886E0F7030069857D2E4169EE7"

    @Test func aTokenOnBaseIsSeenWithItsPayment() async throws {
        let chain = watch([
            "eth_call": #"{"jsonrpc":"2.0","id":1,"result":"0x00000000000000000000000000000000000000000000000000000000017d7840"}"#,
            "eth_blockNumber": #"{"jsonrpc":"2.0","id":1,"result":"0x10"}"#,
            "eth_getLogs": #"{"jsonrpc":"2.0","id":1,"result":[{"transactionHash":"0xabc"}]}"#,
        ])
        #expect(try await chain.sight(address, on: .base, contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913") == .init(units: 25_000_000, hash: "0xabc"))
    }

    @Test func nothingThereIsNotTheSameAsNoAnswer() async throws {
        #expect(try await watch(["eth_getBalance": #"{"result":"0x0"}"#]).sight(address, on: .eth, contract: nil)?.units == 0)
        await #expect(throws: HTTP.NoAnswer.self) { try await watch([:]).sight(address, on: .eth, contract: nil) }
        #expect(try await watch([:]).sight(address, on: .sui, contract: nil) == nil)
    }

    @Test func bitcoinIsSeenBeforeItIsInABlock() async throws {
        let chain = watch([
            "/txs": #"[{"txid":"f00"}]"#,
            "/address/": #"{"chain_stats":{"funded_txo_sum":0},"mempool_stats":{"funded_txo_sum":50000}}"#,
        ])
        let seen = try await chain.sight("bc1q", on: .btc, contract: nil)
        #expect(seen?.units == 50_000 && seen?.isConfirmed == false)
    }

    @Test func aTokenOnSolana() async throws {
        let chain = watch([
            "getTokenAccountsByOwner": #"{"result":{"value":[{"pubkey":"P","account":{"data":{"parsed":{"info":{"tokenAmount":{"amount":"2500000"}}}}}}]}}"#,
            "getSignaturesForAddress": #"{"result":[{"signature":"sig"}]}"#,
        ])
        #expect(try await chain.sight("A", on: .sol, contract: "M") == .init(units: 2_500_000, hash: "sig"))
    }

    @Test func enoughIsOnItsWayAndTooLittleSaysSo() {
        let now = Date()
        let leg = Activity.Leg(address: "a", out: Amount(units: 2_000_000, decimals: 6), deadline: now.addingTimeInterval(3600), state: .waiting)
        let enough = Deposit.sighted(.init(units: 2_000_000), leg, decimals: 6, now: now)
        #expect(enough.state == .moving && enough.found?.units == 2_000_000 && enough.received == nil && enough.landed == now)
        #expect(Deposit.sighted(.init(units: 1_985_000), leg, decimals: 6, now: now).state == .moving, "1Click takes one percent less")
        let little = Deposit.sighted(.init(units: 500_000), leg, decimals: 6, now: now)
        #expect(little.state == .short && little.received?.units == 500_000)
        #expect(Deposit.sighted(.init(units: 0), leg, decimals: 6, now: now) == leg)
    }
}
