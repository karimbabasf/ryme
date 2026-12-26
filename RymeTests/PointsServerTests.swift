import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

@Suite struct PointsStateTests {
    @Test func aThirdOfAPointReadsWell() {
        let day = Points(units: 432_000)
        #expect([day, day + day, day + day + day].map(\.decimal) == [Decimal(string: "0.33")!, Decimal(string: "0.66")!, 1])
        #expect(Points(units: Points.one - 1).decimal == Decimal(string: "0.99")!)
        #expect(Points(units: Points.smallest.units - 1).decimal == 0)
        #expect(Points.smallest.decimal == Decimal(string: "0.01")!)
    }

    @Test func theDripFillsForADayAndThenWaits() {
        var state = PointsState(dripped: 3600)
        #expect(state.drip().units == 18_000)
        #expect(state.drip(later: 3600).units == 36_000)
        #expect(state.drip(later: 1_000_000).units == 432_000)
        #expect(state.drip(later: -50_000).units == 0)
        state.dripped = nil
        #expect(state.drip(later: 5000).units == 0)
    }
}

/// Ryme's server as the phone sees it: it keeps what was asked and gives the answers it was told to.
private final class PretendServer: @unchecked Sendable {
    var asked: [(path: String, body: JSON, signature: String?)] = []
    var answers: [(String, Int)] = []
    var isAway = false
    private var codes = 0
    static let good = #"{"now":1797743881,"drip_from":1797740281,"balance":"432000","swaps":"1296000","tasks_ready":"0","swapped":"10.5","told":[],"code":"next","tasks":[{"id":"swap","units":"1296000","goal":"5","reached":"3.20","measure":"dollars","done":false}]}"#

    var http: HTTP {
        HTTP { [self] request in
            if isAway { throw HTTP.NoAnswer() }
            let path = request.url!.path()
            asked.append((path, try JSON(request.httpBody!), request.value(forHTTPHeaderField: "X-Ryme-Signature")))
            if path.hasSuffix("/code") {
                codes += 1
                return (Data(#"{"code":"code \#(codes)"}"#.utf8), 200)
            }
            let (text, status) = answers.isEmpty ? (Self.good, 200) : answers.removeFirst()
            return (Data(text.utf8), status)
        }
    }
    var paths: [String] { asked.map { String($0.path.dropFirst("/functions/v1/".count)) } }
}

@Suite struct PointsServerTests {
    private let server = PretendServer(), suite = freshSuite(), pass = try! PointsPass(HDWallet(mnemonic: phrase, passphrase: "")!)
    private func phone(url: String? = "https://ryme.example/functions/v1") -> PointsServer {
        PointsServer(url: url.flatMap(URL.init), http: server.http, device: nil, suite: suite)
    }
    private func moves(_ count: Int) -> [PointsServer.Move] { (0..<count).map { .init(address: "address\($0)") } }

    @Test func nothingLeavesThePhoneButAddressesAndSignatures() async throws {
        let state = try await phone().ask(.check("swap"), for: pass, moves: [.init(address: "one", memo: "77"), .init(address: "two")])
        #expect(server.paths == ["points/code", "points/check"])
        let sent = try #require(server.asked.last)
        #expect(sent.body == [
            "wallet": .string(pass.wallet), "key": .string(pass.key.name), "link": .string(pass.link), "code": "code 1", "task": "swap",
            "moves": [["address": "one", "memo": "77"], ["address": "two"]],
        ])
        // The very words the server checks, with its own path.
        let text = "Ryme points request\n/points/check\n" + Data(SHA256.hash(data: sent.body.data)).hex
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: try #require(Data(hex: pass.key.name)))
        #expect(key.isValidSignature(try #require(Data(base64Encoded: sent.signature ?? "")), for: Data(text.utf8)))
        #expect(state.dripped == 3600)
        #expect(state.ready().decimal == Decimal(string: "1.01")!)
        #expect(state.tasks.first?.reached == Decimal(string: "3.2")!)
    }

    @Test func theNextRequestUsesTheCodeOfTheLastAnswer() async throws {
        let phone = phone()
        _ = try await phone.ask(.hello, for: pass, moves: [])
        _ = try await phone.ask(.visit, for: pass, moves: [])
        #expect(server.paths == ["points/code", "points/hello", "points/visit"])
        #expect(server.asked.last?.body["code"] == "next")
    }

    @Test func aCodeThatWasTooOldIsReplacedOnce() async throws {
        server.answers = [(#"{"error":"code"}"#, 401)]
        _ = try await phone().ask(.claim, for: pass, moves: [])
        #expect(server.paths == ["points/code", "points/claim", "points/code", "points/claim"])
        server.answers = Array(repeating: (#"{"error":"code"}"#, 401), count: 5)
        await #expect(throws: PointsProblem.refused) { try await phone().ask(.claim, for: pass, moves: []) }
    }

    @Test func aMoveTheServerHasSettledIsNeverSentAgain() async throws {
        server.answers = [(PretendServer.good.replacing(#""told":[]"#, with: #""told":["address0"]"#), 200)]
        _ = try await phone().ask(.hello, for: pass, moves: moves(2))
        // Also after a restart.
        _ = try await phone().ask(.hello, for: pass, moves: moves(2))
        #expect(server.asked.last?.body["moves"] == [["address": "address1"]])
        let again = phone()
        await again.forget()
        _ = try await again.ask(.hello, for: pass, moves: moves(2))
        #expect(server.asked.last?.body["moves"]?.list?.count == 2)
    }

    /// An answer that settles these.
    private func settling(_ numbers: Range<Int>, claimed: String = "") -> (String, Int) {
        (PretendServer.good.replacing(#""told":[]"#, with: #""told":[\#(numbers.map { #""address\#($0)""# }.joined(separator: ","))]\#(claimed)"#), 200)
    }

    @Test func aLongPastStopsWhenNothingMoreIsSettled() async throws {
        server.answers = [settling(0..<20), settling(0..<0)]
        _ = try await phone().ask(.hello, for: pass, moves: moves(100))
        #expect(server.paths.filter { $0 == "points/hello" }.count == 2)
        // And a claim that went through stays one when the rest doesn't.
        server.answers = [settling(20..<40, claimed: #","claimed":"5000""#), ("{}", 500)]
        #expect(try await phone().ask(.claim, for: pass, moves: moves(100)).claimed == Points(units: 5000))
    }

    @Test func aLongPastGoesInPartsAndTheClaimStaysAClaim() async throws {
        server.answers = [settling(0..<20, claimed: #","claimed":"5000""#), settling(20..<40), settling(40..<45)]
        let state = try await phone().ask(.claim, for: pass, moves: moves(45))
        #expect(server.paths.filter { $0 != "points/code" } == ["points/claim", "points/hello", "points/hello"])
        #expect(server.asked.compactMap { $0.body["moves"]?.list?.count } == [20, 20, 5])
        #expect(state.claimed == Points(units: 5000))
    }

    @Test(arguments: [
        (#"{"error":"nothing"}"#, 409, PointsProblem.nothing), (#"{"error":"busy"}"#, 429, .offline), (#"{"error":"wallets"}"#, 429, .tomorrow), (#"{"error":"trouble"}"#, 500, .offline),
        ("<html>", 502, .offline), (#"{"error":"linked"}"#, 409, .refused), (#"{"error":"signature"}"#, 401, .refused),
        (#"{"now":1,"balance":"5"}"#, 200, .offline), (PretendServer.good.replacing("432000", with: "-5"), 200, .offline),
    ]) func everyOtherAnswerHasItsProblem(_ text: String, _ status: Int, _ problem: PointsProblem) async {
        server.answers = [(text, status)]
        await #expect(throws: problem) { try await phone().ask(.visit, for: pass, moves: []) }
    }

    @Test func withoutAServerNothingIsSent() async {
        await #expect(throws: PointsProblem.closed) { try await phone(url: nil).ask(.hello, for: pass, moves: moves(3)) }
        #expect(server.asked.isEmpty)
        server.isAway = true
        await #expect(throws: PointsProblem.offline) { try await phone().ask(.hello, for: pass, moves: []) }
    }
}
