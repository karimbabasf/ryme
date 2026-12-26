import Foundation
import Testing
import WalletCore
@testable import Ryme

private let local = ProcessInfo.processInfo.environment["RYME_SERVER"]

/// The app's own code against the real functions on this Mac, which is the only way to know that both sides sign and read the same bytes:
/// `server/start.sh`, then `TEST_RUNNER_RYME_SERVER=http://127.0.0.1:57321 xcodebuild test ... -only-testing:RymeTests/PointsLiveTests`.
@Suite(.enabled(if: local != nil), .serialized) struct PointsLiveTests {
    private var url: URL { URL(string: local!)!.appending(path: "functions/v1") }
    private func wallet() throws -> PointsPass { try PointsPass(#require(HDWallet(strength: 128, passphrase: ""))) }

    @Test func aNewWalletSaysHelloVisitsAndFindsNothingToClaim() async throws {
        let suite = freshSuite(), pass = try wallet()
        let phone = PointsServer(url: url, device: Device(server: url, key: SimulatorKey(), suite: suite), suite: suite)
        let hello = try await phone.ask(.hello, for: pass, moves: [])
        #expect(hello.balance.units == 0 && hello.dripped != nil && hello.tasks.count == 8)
        // Every task the server knows has words in this app.
        for task in hello.tasks { #expect(TaskWords(task) != nil, "\(task.id)") }
        let visit = try await phone.ask(.visit, for: pass, moves: [])
        #expect(visit.dripped != nil && visit.dripped! < 5)
        await #expect(throws: PointsProblem.nothing) { try await phone.ask(.claim, for: pass, moves: []) }
        _ = try await phone.ask(.check("hold"), for: pass, moves: [.init(address: "0x8ba1f109551bd432803012645ac136ddd64dba72", memo: "12345")])
    }

    /// The server takes the words of an opening as this app writes them.
    @Test func anOpeningIsHeard() async throws {
        let answers = Answers()
        let http = HTTP { request in
            let (data, status) = try await HTTP.nameless.send(request)
            answers.all.append("\(request.url!.lastPathComponent) \(status)")
            return (data, status)
        }
        let opens = Opens(server: url, suite: freshSuite(), http: http)
        await opens.tell()
        await opens.tell()
        #expect(answers.all == ["open 200"])
    }

    private final class Answers: @unchecked Sendable { var all: [String] = [] }

    /// The simulator's software key passes the same checks of every request as the Secure Enclave's, after another way in.
    @Test func thePhoneSignsWhatTheServerReads() async throws {
        let device = Device(server: url, key: SimulatorKey(), suite: freshSuite())
        func check(_ body: String, sent: String? = nil) async throws -> Int {
            var request = URLRequest(url: url.appending(path: "device/check"))
            (request.httpMethod, request.httpBody) = ("POST", Data(body.utf8))
            request = try await device.signed(request)
            if let sent { request.httpBody = Data(sent.utf8) }
            return try await HTTP.live.send(request).1
        }
        #expect(try await check("{}") == 200)
        #expect(try await check("{\"a\":1}") == 200)
        #expect(try await check("{}", sent: "{ }") == 401)
    }
}
