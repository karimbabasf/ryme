import Foundation

/// A way that NEAR Intents has closed right now. It only informs. A price that comes is a price whatever this says, and without an answer nothing is said: a status page must
/// never be able to keep anybody from their money.
struct Outage: Equatable, Sendable {
    enum Reach: Equatable, Sendable {
        /// Swaps too.
        case everything
        /// Every way in and out, and swaps inside go on.
        case everyNetwork
        case network(Network)
    }

    enum Way: Sendable { case into, out, both }

    let of: Reach
    let way: Way
    let since: Date?

    /// The page's open incidents, those that this app can say something true about. One about a bridge, a token or an address is left out: the quote says it when it matters. Nil
    /// for an answer that is none.
    static func read(_ answer: JSON?) -> [Outage]? {
        answer?["activeIncidents"]?.list?.compactMap { row in
            guard row["status"]?.text == "active", let way = ways[row["direction"]?.text ?? "*"] else { return nil }
            let since = row["createdAt"]?.text.flatMap(Date.init(iso:))
            switch row["scopeType"]?.text {
            case "chain": return row["scopeValue"]?.text.flatMap { Network(rawValue: $0.lowercased()) }.map { Outage(of: .network($0), way: way, since: since) }
            case "intents": return Outage(of: .everything, way: way, since: since)
            case "chain_all": return Outage(of: .everyNetwork, way: way, since: since)
            default: return nil
            }
        }
    }

    private static let ways: [String: Way] = ["*": .both, "deposit": .into, "withdraw": .out]
}

/// What the status page of NEAR Intents reads (partners.near-intents.org/shield/status). Asked twice a minute at most. After no answer the last one stands for a few minutes, and
/// then nothing is said.
actor StatusPage {
    static let url = URL(string: "https://shield.chaindefuser.com/public/status")!

    private let http: HTTP
    private let clock: @Sendable () -> ContinuousClock.Instant
    private var last: (found: [Outage], asked: ContinuousClock.Instant, read: ContinuousClock.Instant)?

    init(http: HTTP = .reading(.quiet, cap: 200_000), clock: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) { (self.http, self.clock) = (http, clock) }

    func outages() async -> [Outage] {
        if let last, last.asked.duration(to: clock()) < .seconds(30) { return last.found }
        let answer = try? await http.get(Self.url, timeout: 5), now = clock()
        if let answer, answer.1 == 200, let found = Outage.read(try? JSON(answer.0)) {
            last = (found, now, now)
        } else if let old = last, old.read.duration(to: now) <= .seconds(300) {
            last = (old.found, now, old.read)
        } else {
            last = ([], now, last?.read ?? now)
        }
        return last?.found ?? []
    }
}

/// Who did not answer, for those that have a name on the screens.
extension HTTP {
    enum Service: String, Sendable { case intents = "NEAR Intents", near = "NEAR", ton = "TON" }

    /// The same, and its silence bears this name.
    func named(_ service: Service) -> HTTP {
        HTTP { [send] request in do { return try await send(request) } catch is NoAnswer { throw NoAnswer(service: service) } }
    }
}
