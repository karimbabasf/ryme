import CryptoKit
import DeviceCheck
import Foundation
import Testing
@testable import Ryme

/// Apple's service and Ryme's server, as far as a phone sees them.
private final class PretendPhone: PhoneKey, @unchecked Sendable {
    let field = "attestation"
    var isSupported = true
    var made = 0, attested: [(String, Data)] = [], signed: [(String, Data)] = []
    var attestProblem: (any Error)?, signProblem: (any Error)?

    func make() async throws -> String {
        made += 1
        return "key \(made)"
    }

    func attest(_ name: String, _ hash: Data) async throws -> Data {
        if let problem = attestProblem { attestProblem = nil; throw problem }
        attested.append((name, hash))
        return Data("attested \(name)".utf8)
    }

    func sign(_ name: String, _ hash: Data) async throws -> Data {
        if let problem = signProblem { signProblem = nil; throw problem }
        signed.append((name, hash))
        return Data("signed".utf8)
    }
}

@Suite struct DeviceTests {
    private let phone = PretendPhone(), log = Log(), suite = freshSuite()
    private let server = URL(string: "https://ryme.example/functions/v1")!

    private final class Log: @unchecked Sendable {
        var asked: [(String, JSON)] = []
        var refuses = false
        var word = "device"
    }

    private func device() -> Device {
        Device(server: server, key: phone, suite: suite, http: HTTP { [log] request in
            log.asked.append((request.url!.path(), try JSON(request.httpBody!)))
            if request.url!.lastPathComponent == "code" { return (Data(#"{"code":"a code"}"#.utf8), 200) }
            return log.refuses ? (Data(#"{"error":"\#(log.word)"}"#.utf8), 401) : (Data(#"{"ok":true}"#.utf8), 200)
        })
    }

    private func request(_ path: String, _ body: String = "{}") -> URLRequest {
        var request = URLRequest(url: server.appending(path: path))
        (request.httpMethod, request.httpBody) = ("POST", Data(body.utf8))
        return request
    }

    @Test func thePhoneRegistersOnceAndThenSigns() async throws {
        let device = device()
        let first = try await device.signed(request("points/claim", "abc"))
        _ = try await device.signed(request("points/claim"))
        #expect(phone.made == 1)
        #expect(log.asked.map(\.0) == ["/functions/v1/device/code", "/functions/v1/device/register"])
        #expect(phone.attested.first?.1 == Data(SHA256.hash(data: Data("a code".utf8))))
        #expect(log.asked[1].1 == ["key": "key 1", "attestation": .string(Data("attested key 1".utf8).base64EncodedString()), "code": "a code"])
        #expect(first.value(forHTTPHeaderField: "X-Ryme-Device") == "key 1")
        #expect(first.value(forHTTPHeaderField: "X-Ryme-Assertion") == Data("signed".utf8).base64EncodedString())
        // sha256 of "abc", which the server works out the same way.
        let text = "POST /points/claim\nba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        #expect(phone.signed.first?.1 == Data(SHA256.hash(data: Data(text.utf8))))
    }

    @Test func theNextStartUsesTheSameKey() async throws {
        _ = try await device().signed(request("points/hello"))
        _ = try await device().signed(request("points/hello"))
        #expect(phone.made == 1)
        #expect(log.asked.count == 2)
    }

    @Test func requestsAtOnceShareOneRegistration() async throws {
        let device = device()
        try await withThrowingTaskGroup(of: Void.self) { group in
            for _ in 0..<8 { group.addTask { [self] in _ = try await device.signed(request("relay/chat")) } }
            try await group.waitForAll()
        }
        #expect(phone.made == 1)
        #expect(log.asked.count == 2)
        #expect(phone.signed.count == 8)
    }

    @Test func aPhoneTheServerForgotRegistersAgainWithANewKey() async throws {
        let device = device()
        _ = try await device.signed(request("points/hello"))
        await device.forget()
        #expect(try await device.signed(request("points/hello")).value(forHTTPHeaderField: "X-Ryme-Device") == "key 2")
    }

    @Test func aKeyThatIsGoneIsReplaced() async throws {
        let device = device()
        _ = try await device.signed(request("points/hello"))
        phone.signProblem = DCError(.invalidKey)
        #expect(try await device.signed(request("points/hello")).value(forHTTPHeaderField: "X-Ryme-Device") == "key 2")
    }

    /// Apple asks for both: the same key again when its service is away, a new one after any other trouble.
    @Test func applesServiceBeingAwayKeepsTheKey() async throws {
        let device = device()
        phone.attestProblem = DCError(.serverUnavailable)
        await #expect(throws: HTTP.NoAnswer.self) { try await device.signed(request("points/hello")) }
        #expect(try await device.signed(request("points/hello")).value(forHTTPHeaderField: "X-Ryme-Device") == "key 1")
        await device.forget()
        phone.attestProblem = DCError(.invalidInput)
        await #expect(throws: (any Error).self) { try await device.signed(request("points/hello")) }
        #expect(try await self.device().signed(request("points/hello")).value(forHTTPHeaderField: "X-Ryme-Device") == "key 3")
    }

    /// Apple counts the keys a phone made in the last 30 days. One more at every start would keep the count up for ever.
    @Test func aPhoneWithTooManyKeysMakesNoMoreForAMonth() async throws {
        (log.refuses, log.word) = (true, "keys")
        // Three starts of the app, and one key.
        for _ in 0..<3 { await #expect(throws: Device.Problem.refused) { try await device().signed(request("relay/a")) } }
        #expect(phone.made == 1)
        // A month later, or after the phone's clock was set back, it may try once more.
        for (days, made) in [(-31.0, 2), (1, 3)] {
            UserDefaults(suiteName: suite)!.set(Date.now.addingTimeInterval(days * 86_400), forKey: "phone.restsSince")
            await #expect(throws: Device.Problem.refused) { try await device().signed(request("relay/a")) }
            #expect(phone.made == made)
        }
    }

    @Test func aPhoneThatCannotProveAnythingSaysSo() async throws {
        phone.isSupported = false
        await #expect(throws: Device.Problem.cannotProve) { try await device().signed(request("points/hello")) }
        phone.isSupported = true
        log.refuses = true
        let device = device()
        await #expect(throws: Device.Problem.refused) { try await device.signed(request("points/hello")) }
        // It doesn't try again with every request, or Apple would see a phone that makes keys all day.
        let asked = log.asked.count
        for _ in 0..<5 { await #expect(throws: Device.Problem.refused) { try await device.signed(request("points/hello")) } }
        #expect(log.asked.count == asked && phone.made == 1)
    }

    @Test func withoutAServerNothingIsAsked() async throws {
        let device = Device(server: nil, key: phone, suite: suite, http: HTTP { _ in throw HTTP.NoAnswer() })
        await #expect(throws: Device.Problem.cannotProve) { try await device.signed(request("points/hello")) }
        #expect(phone.made == 0)
    }
}
