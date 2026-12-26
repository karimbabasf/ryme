import Foundation
import Testing
@testable import Ryme

/// The door every question goes out by.
struct WebTests {
    @Test(arguments: [
        "http://mempool.space/api/tx/1", "https://mempool.space.evil.example/api", "https://evil.example/", "https://mempool.space:8443/api", "https://user@mempool.space/api", "ftp://mempool.space/x",
        "https://MEMPOOL.space.evil.example", "//mempool.space/api", "https://127.0.0.1/", "file:///etc/passwd", "https://mempool.space@evil.example/", "",
    ]) func onlyTheListedHostsOverHttps(address: String) async {
        let ear = Ear(), web = Web.fast(ear.http { _ in ("{}", 200) })
        await #expect(throws: Web.Problem.self) { _ = try await web.get(address) }
        #expect(ear.count == 0, "\(address) was asked")
    }

    @Test func anAnswerIsKeptForAMinuteAndNoLonger() async throws {
        let ear = Ear(), clock = HandClock()
        let web = Web(http: ear.http { _ in (#"{"a":1}"#, 200) }, now: { clock.time }, pause: { clock.time += $0 })
        for _ in 0..<5 { _ = try await web.get("https://mempool.space/api/a") }
        #expect(ear.count == 1)
        clock.time += .seconds(61)
        _ = try await web.get("https://mempool.space/api/a")
        #expect(ear.count == 2)
        await web.forget()
        _ = try await web.get("https://mempool.space/api/a")
        #expect(ear.count == 3)
    }

    @Test func eachHostIsAskedAtItsOwnPace() async throws {
        let ear = Ear(), clock = HandClock(), start = clock.time
        let web = Web(http: ear.http { _ in ("{}", 200) }, now: { clock.time }, pause: { clock.time += $0 })
        // Two at once and then one a second.
        for index in 0..<5 { _ = try await web.get("https://horizon.stellar.org/\(index)", keep: .zero) }
        for index in 0..<6 { _ = try await web.get("https://tonapi.io/\(index)", keep: .zero) }
        #expect(start.duration(to: clock.time) >= .seconds(4) && ear.count == 11)
        // Nobody waits ten seconds for a turn: the next service is asked instead.
        for index in 0..<3 { _ = try await web.get("https://api.blockchain.info/\(index)", keep: .zero) }
        await #expect(throws: Web.Problem.busy) { _ = try await web.get("https://api.blockchain.info/4", keep: .zero) }
    }

    @Test func aServiceThatAsksForRestGetsIt() async {
        let web = Web.fast(Ear().http { _ in ("", 429) })
        await #expect(throws: Web.Problem.busy) { _ = try await web.get("https://mempool.space/api/a") }
        await #expect(throws: Web.Problem.refused(500)) { _ = try await Web.fast(Ear().http { _ in ("", 500) }).get("https://mempool.space/api/a") }
        await #expect(throws: Web.Problem.unreadable) { _ = try await Web.fast(Ear().http { _ in ("<html>", 200) }).get("https://mempool.space/api/a") }
    }

    /// The real transport, over a made-up server.
    @Test func noRedirectIsFollowedAndNoAnswerIsEndless() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MadeUp.self]
        let http = HTTP.reading(configuration, cap: 1000)
        let (body, status) = try await http.send(URLRequest(url: URL(string: "https://mempool.space/fine")!))
        #expect(status == 200 && body.count == 1000)
        #expect(try await http.send(URLRequest(url: URL(string: "https://mempool.space/redirect")!)).1 == 302)
        #expect(!MadeUp.asked.contains("evil.example"))
        await #expect(throws: Web.Problem.unreadable) { _ = try await http.send(URLRequest(url: URL(string: "https://mempool.space/endless")!)) }
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await http.send(URLRequest(url: URL(string: "https://mempool.space/silent")!)) }
    }
}

final class HandClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current = ContinuousClock.now
    var time: ContinuousClock.Instant {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
}

final class MadeUp: URLProtocol {
    nonisolated(unsafe) static var asked: Set<String> = []
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        Self.asked.insert(url.host()!)
        func answer(_ status: Int, _ headers: [String: String] = [:]) -> HTTPURLResponse { HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers)! }
        switch url.lastPathComponent {
        case "redirect":
            let next = URLRequest(url: URL(string: "https://evil.example/")!)
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: answer(302, ["Location": "https://evil.example/"]))
            client?.urlProtocol(self, didReceive: answer(302), cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        case "silent": client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
        default:
            client?.urlProtocol(self, didReceive: answer(200), cacheStoragePolicy: .notAllowed)
            for _ in 0..<(url.lastPathComponent == "endless" ? 11 : 10) { client?.urlProtocol(self, didLoad: Data(repeating: 65, count: 100)) }
            client?.urlProtocolDidFinishLoading(self)
        }
    }
}
