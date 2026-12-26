import Foundation

/// The door to every service that only answers questions: chains, prices, candles and news. It goes to the hosts on this
/// list, letter for letter, and nowhere else. No link from a chat, a chain or a page can name another one, no answer can
/// send it elsewhere, and nothing about this app or its owner goes along.
actor Web {
    enum Problem: Error, Equatable {
        case notListed(String)
        /// Asked as often as this service allows, or it said so itself.
        case busy
        case refused(Int)
        case unreadable
    }

    /// Requests a second, and how many at once after a quiet while. Under the limits seen live.
    private struct Pace { let perSecond: Double, burst: Double }

    /// One for the whole app: the limits count per phone and not per question.
    static let shared = Web()

    private let http: HTTP
    private let now: @Sendable () -> ContinuousClock.Instant
    private let pause: @Sendable (Duration) async throws -> Void
    private var slots: [String: (left: Double, at: ContinuousClock.Instant)] = [:]
    private var kept: [String: (data: Data, until: ContinuousClock.Instant)] = [:]
    private var order: [String] = []
    private static let mostKept = 200
    /// Longer than this nobody waits for a turn.
    private static let mostWait: Duration = .seconds(4)

    init(
        http: HTTP = .reading, now: @escaping @Sendable () -> ContinuousClock.Instant = { .now },
        pause: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) { (self.http, self.now, self.pause) = (http, now, pause) }

    // MARK: Asking

    func get(_ address: String, keep: Duration = .seconds(60), timeout: TimeInterval = 8) async throws -> JSON {
        try Self.json(await data(address, keep: keep, timeout: timeout))
    }

    func post(_ address: String, _ body: JSON, keep: Duration = .seconds(60), timeout: TimeInterval = 8) async throws -> JSON {
        try Self.json(await data(address, body: body, keep: keep, timeout: timeout))
    }

    /// The bytes of an answer, for what isn't JSON.
    func data(_ address: String, body: JSON? = nil, keep: Duration = .seconds(60), timeout: TimeInterval = 8) async throws -> Data {
        guard let url = URL(string: address), url.scheme == "https", url.port == nil, url.user == nil, let host = url.host(percentEncoded: true),
              let pace = Self.hosts[host] else { throw Problem.notListed(URL(string: address)?.host() ?? "") }
        let key = address + (body.map { " " + $0.stableText } ?? "")
        if let row = kept[key], row.until > now() { return row.data }
        try await turn(host, pace)
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.setValue("application/json, application/rss+xml;q=0.9, */*;q=0.5", forHTTPHeaderField: "Accept")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body.data
        }
        let (data, status) = try await http.send(request)
        guard status != 429 else {
            // It wants a rest, so the next question waits as well.
            slots[host] = (0, now())
            throw Problem.busy
        }
        // Some nodes put their answer about a wrong question under 4xx, and that is an answer too.
        guard (200..<300).contains(status) else { throw Problem.refused(status) }
        keepFor(keep, key, data)
        return data
    }

    private func turn(_ host: String, _ pace: Pace) async throws {
        while true {
            let time = now(), slot = slots[host] ?? (pace.burst, time)
            let gone = slot.at.duration(to: time), left = min(pace.burst, slot.left + (Double(gone.components.seconds) + Double(gone.components.attoseconds) / 1e18) * pace.perSecond)
            if left >= 1 {
                slots[host] = (left - 1, time)
                return
            }
            slots[host] = (left, time)
            let wait: Duration = .seconds((1 - left) / pace.perSecond)
            guard wait <= Self.mostWait else { throw Problem.busy }
            try await pause(wait)
        }
    }

    private func keepFor(_ life: Duration, _ key: String, _ data: Data) {
        guard life > .zero, data.count < 1_000_000 else { return }
        if kept.updateValue((data, now() + life), forKey: key) == nil { order.append(key) }
        while order.count > Self.mostKept { kept[order.removeFirst()] = nil }
    }

    /// Nothing that was looked up stays behind after a log out.
    func forget() { (kept, order) = ([:], []) }

    private static func json(_ data: Data) throws -> JSON {
        do { return try JSON(data) } catch { throw Problem.unreadable }
    }

    static func isListed(_ host: String) -> Bool { hosts[host] != nil }

    private static let hosts: [String: Pace] = {
        let quick = Pace(perSecond: 5, burst: 8), calm = Pace(perSecond: 2, burst: 4), slow = Pace(perSecond: 1, burst: 2)
        return [
            // EVM chains
            "eth.drpc.org": quick, "base.drpc.org": quick, "arbitrum.drpc.org": quick, "optimism.drpc.org": quick, "polygon.drpc.org": quick,
            "avalanche.drpc.org": quick, "bsc.drpc.org": calm, "ethereum-rpc.publicnode.com": quick, "base-rpc.publicnode.com": quick,
            "polygon-bor-rpc.publicnode.com": quick, "bsc-rpc.publicnode.com": quick, "mainnet.base.org": Pace(perSecond: 4, burst: 8),
            "arb1.arbitrum.io": quick, "mainnet.optimism.io": Pace(perSecond: 4, burst: 8), "bsc-dataseed.bnbchain.org": quick, "api.avax.network": quick,
            "data-api.avax.network": calm, "eth.blockscout.com": calm, "base.blockscout.com": calm, "arbitrum.blockscout.com": calm,
            "explorer.optimism.io": calm, "polygon.blockscout.com": calm, "api.4byte.sourcify.dev": calm, "api.gopluslabs.io": slow,
            "metadata.services.blockscout.com": calm,
            // The others
            "api.mainnet-beta.solana.com": Pace(perSecond: 4, burst: 8), "solana-rpc.publicnode.com": quick,
            "free.rpc.fastnear.com": quick, "archival-rpc.mainnet.fastnear.com": calm, "api.nearblocks.io": Pace(perSecond: 0.5, burst: 2),
            "1click.chaindefuser.com": calm, "mempool.space": quick, "blockstream.info": calm, "litecoinspace.org": calm,
            "api.blockcypher.com": Pace(perSecond: 100 / 3600, burst: 4), "api.blockchair.com": Pace(perSecond: 0.2, burst: 2),
            "rest1.biggestfan.net": calm, "api.blockchain.info": Pace(perSecond: 0.1, burst: 3), "mainnet.zcashexplorer.app": calm, "api.zecblock.com": calm,
            "api.trongrid.io": Pace(perSecond: 2, burst: 3), "tron-rpc.publicnode.com": quick, "xrplcluster.com": quick, "s1.ripple.com": calm,
            "tonapi.io": slow, "toncenter.com": Pace(perSecond: 0.75, burst: 1), "api.koios.rest": Pace(perSecond: 3, burst: 6), "graphql.mainnet.sui.io": calm,
            "api.mainnet.aptoslabs.com": calm, "horizon.stellar.org": calm, "rpc.hyperliquid.xyz": calm,
            // Prices, candles, news
            "api.hyperliquid.xyz": calm, "api.kraken.com": slow, "api.exchange.coinbase.com": quick, "coins.llama.fi": calm,
            "api.dexscreener.com": calm, "api.geckoterminal.com": Pace(perSecond: 0.2, burst: 3),
            "www.theblock.co": slow, "decrypt.co": slow, "blockworks.com": slow, "cointelegraph.com": slow, "thedefiant.io": slow, "crypto.news": slow,
            "news.google.com": slow,
        ]
    }()
}

extension HTTP {
    /// For services that only answer questions: a redirect is not followed, no cookie is kept, and an answer stops being
    /// read once it is larger than anything these services send.
    static let reading: HTTP = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpAdditionalHeaders = ["User-Agent": "CFNetwork"]
        return reading(configuration)
    }()

    static func reading(_ configuration: URLSessionConfiguration, cap: Int = 4_000_000) -> HTTP { reading(URLSession(configuration: configuration), cap: cap) }

    static func reading(_ session: URLSession, cap: Int, followsRedirects: Bool = false) -> HTTP {
        HTTP { request in
            let read = CappedRead(cap: cap, followsRedirects: followsRedirects)
            let task = session.dataTask(with: request)
            task.delegate = read
            return try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { read.start(task, $0) }
            } onCancel: { task.cancel() }
        }
    }
}

private final class CappedRead: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let cap: Int
    private let followsRedirects: Bool
    private let lock = NSLock()
    private var data = Data(), status = 0, isTooBig = false
    private var waiting: CheckedContinuation<(Data, Int), any Error>?

    init(cap: Int, followsRedirects: Bool) { (self.cap, self.followsRedirects) = (cap, followsRedirects) }

    func start(_ task: URLSessionDataTask, _ waiting: CheckedContinuation<(Data, Int), any Error>) {
        lock.withLock { self.waiting = waiting }
        task.resume()
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) { completionHandler(followsRedirects ? request : nil) }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        lock.withLock {
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            isTooBig = response.expectedContentLength > Int64(cap)
        }
        completionHandler(lock.withLock { isTooBig } ? .cancel : .allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive more: Data) {
        let stops = lock.withLock {
            data.append(more)
            isTooBig = isTooBig || data.count > cap
            return isTooBig
        }
        if stops { dataTask.cancel() }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        let (answer, waiting) = lock.withLock { () -> (Result<(Data, Int), any Error>, CheckedContinuation<(Data, Int), any Error>?) in
            defer { self.waiting = nil }
            if isTooBig { return (.failure(Web.Problem.unreadable), self.waiting) }
            if let error { return (.failure((error as? URLError)?.code == .cancelled ? CancellationError() : HTTP.NoAnswer()), self.waiting) }
            return (status == 0 ? .failure(HTTP.NoAnswer()) : .success((data, status)), self.waiting)
        }
        waiting?.resume(with: answer)
    }
}
