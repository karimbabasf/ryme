import Foundation

/// An exact number of points. One point is 1,296,000 units, so a second of the drip is 5, a day of it a third of a point and a dollar swapped
/// 129,600, all whole. The server counts in the same units.
struct Points: Hashable, Comparable, Codable, Sendable {
    static let one: Int64 = 1_296_000
    /// What shows as 0.01, and the least that can be claimed.
    static let smallest = Points(units: one / 100)

    var units: Int64 = 0

    static func < (a: Self, b: Self) -> Bool { a.units < b.units }
    static func + (a: Self, b: Self) -> Self { Self(units: a.units + b.units) }

    /// Cut to hundredths and never rounded up: a third of a point is 0.33, and 0.99 never reads as 1.
    var decimal: Decimal { Decimal(units / Self.smallest.units) / 100 }

    /// To the hundred-thousandth, cut the same way, for a drip that is seen running.
    var fine: String {
        let whole = units * 100_000 / Self.one
        return "\(whole / 100_000)\(Locale.current.decimalSeparator ?? ".")" + String(format: "%05lld", whole % 100_000)
    }
}

/// What the server last said about a wallet's points. Every number in it is the server's, and so is the clock.
struct PointsState: Equatable, Codable, Sendable {
    struct Task: Identifiable, Equatable, Codable, Sendable {
        enum Measure: String, Codable, Sendable { case dollars, coins, weeks, days }

        let id: String
        let points: Points
        let goal: Decimal
        let reached: Decimal
        let measure: Measure
        let isDone: Bool
    }

    /// Full after a day, then it waits.
    static let day: TimeInterval = 86_400

    /// Claimed.
    var balance = Points()
    /// Earned by swaps and by tasks, and not claimed yet.
    var fromSwaps = Points()
    var fromTasks = Points()
    /// How long the drip had been running when the server answered, in seconds. Nil when it didn't say.
    var dripped: TimeInterval?
    /// Dollars swapped that count.
    var swapped = Decimal()
    var tasks: [Task] = []
    /// What this very answer claimed.
    var claimed: Points?

    /// The drip, `later` seconds after the answer.
    func drip(later: TimeInterval = 0) -> Points {
        // Five units a second, a unit every fifth of one, so it can be seen running.
        Points(units: Int64(min(Self.day, max(0, (dripped ?? 0) + (dripped == nil ? 0 : later))) * 5))
    }

    func ready(later: TimeInterval = 0) -> Points { drip(later: later) + fromSwaps + fromTasks }
}

/// What can be asked of the points server.
enum PointsAsk: Equatable, Sendable {
    /// After the yes, and when a move has ended: this wallet counts points, and these are its new moves.
    case hello
    /// The points page is open.
    case visit
    case claim
    /// One task, counted again now.
    case check(String)

    var path: String {
        switch self {
        case .hello: "hello"
        case .visit: "visit"
        case .claim: "claim"
        case .check: "check"
        }
    }
}

enum PointsProblem: Error, Equatable, Sendable {
    /// There is no server yet.
    case closed
    /// Nobody answered, or it was too busy to.
    case offline
    /// Less than 0.01 is ready.
    case nothing
    /// This phone has no points key yet. It is made the next time the wallet is unlocked.
    case locked
    /// The server said no to this wallet or this app.
    case refused
    /// This phone started points for as many new wallets as it may in a day. Only this one's points wait, the wallet needs nothing from the server.
    case tomorrow
}

/// The points server as the phone sees it. What goes out is the wallet's public address, the one-time addresses of its finished moves and the
/// signature of a key that moves nothing. No amounts, no clock and no names: the server counts by itself.
actor PointsServer {
    /// A move that is over on this phone, by the address 1Click knows it by.
    struct Move: Hashable, Sendable {
        let address: String
        var memo: String?
    }

    private let url: URL?
    private let http: HTTP
    private let device: Device?
    private let defaults: UserDefaults
    /// The code the last answer brought, so the next request needs no extra trip.
    private var code: (text: String, came: ContinuousClock.Instant)?
    /// Moves the server has a last word on. They are never sent again.
    private static let toldKey = "points.told"
    private static let codeLife: Duration = .seconds(240), most = 20

    init(url: URL? = Config.server, http: HTTP = .live, device: Device? = .shared, suite: String? = nil) {
        (self.url, self.http, self.device) = (url, http, device)
        defaults = suite.flatMap(UserDefaults.init) ?? .standard
    }

    nonisolated var isOpen: Bool { url != nil }

    /// Everything that is new goes along, twenty at a time.
    func ask(_ ask: PointsAsk, for pass: PointsPass, moves: [Move]) async throws(PointsProblem) -> PointsState {
        var told = Set(defaults.stringArray(forKey: Self.toldKey) ?? [])
        var left = moves.filter { !told.contains($0.address) }, batch = Array(left.prefix(Self.most))
        // A claim takes what is there. The rest of a long past is counted around it.
        var state = try await once(ask, pass, batch, &told)
        // Until everything is through, or the server settles nothing more: 1Click is away, or it was asked enough for today.
        while left.count > Self.most, batch.contains(where: { told.contains($0.address) }) {
            left.removeFirst(Self.most)
            batch = Array(left.prefix(Self.most))
            let claimed = state.claimed
            guard var next = try? await once(.hello, pass, batch, &told) else { break }
            next.claimed = claimed
            state = next
        }
        return state
    }

    /// With the wallet.
    func forget() {
        defaults.removeObject(forKey: Self.toldKey)
        code = nil
    }

    private func once(_ ask: PointsAsk, _ pass: PointsPass, _ moves: [Move], _ told: inout Set<String>) async throws(PointsProblem) -> PointsState {
        guard let url else { throw .closed }
        // One more try each for a code that got too old on the way, and for a phone the server has forgotten.
        for attempt in 0..<3 {
            let code = try await freshCode(url)
            var fields: [String: JSON] = ["wallet": .string(pass.wallet), "key": .string(pass.key.name), "link": .string(pass.link), "code": .string(code)]
            if !moves.isEmpty {
                fields["moves"] = .array(moves.map { move in
                    var entry: [String: JSON] = ["address": .string(move.address)]
                    if let memo = move.memo { entry["memo"] = .string(memo) }
                    return entry.json
                })
            }
            if case .check(let task) = ask { fields["task"] = .string(task) }
            var request = URLRequest(url: url.appending(path: "points/\(ask.path)"), timeoutInterval: 20)
            (request.httpMethod, request.httpBody) = ("POST", fields.json.data)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            guard let signature = try? pass.key.sign(path: Device.path(request.url), body: request.httpBody!) else { throw .locked }
            request.setValue(signature, forHTTPHeaderField: "X-Ryme-Signature")
            // A phone that can't prove itself goes without. The server writes that down and counts all the same.
            if let device, let proven = try? await device.signed(request) { request = proven }

            guard let (data, status) = try? await http.send(request), let said = try? JSON(data) else { throw .offline }
            if status == 200 {
                guard let state = PointsState(said) else { throw .offline }
                self.code = said["code"]?.text.map { ($0, .now) }
                told.formUnion((said["told"]?.list ?? []).compactMap(\.text))
                defaults.set(Array(told), forKey: Self.toldKey)
                return state
            }
            switch (said["error"]?.text, attempt) {
            case ("nothing", _): throw .nothing
            case ("wallets", _): throw .tomorrow
            case ("code", 0...1): continue
            case ("device", 0...1): await device?.forget()
            case _ where status == 429 || status >= 500: throw .offline
            default: throw .refused
            }
        }
        throw .offline
    }

    private func freshCode(_ url: URL) async throws(PointsProblem) -> String {
        if let kept = code, kept.came.duration(to: .now) < Self.codeLife {
            code = nil
            return kept.text
        }
        guard let (data, status) = try? await http.post(url.appending(path: "points/code"), [:]), status == 200, let fresh = try? JSON(data)["code"]?.text else { throw .offline }
        return fresh
    }
}

extension Activity {
    /// The one-time addresses of its parts that are over, which the server can look up. NEAR that was brought in has none, and neither has GRAM the Telegram app sent: its
    /// address is somebody else's. The server refuses a whole request for one address it can't read, and a record from another device can hold any, so such a one stays here.
    var countable: [PointsServer.Move] {
        guard kind != .nearDeposit else { return [] }
        return legs.filter { [.done, .returned, .held].contains($0.state) && !$0.isOwnPayment && $0.isReadable }.map { .init(address: $0.address, memo: $0.memo) }
    }
}

extension PointsState {
    /// Nil when anything is missing or odd, because half an answer would show as lost points.
    init?(_ said: JSON) {
        func points(_ field: String) -> Points? { said[field]?.text.flatMap(Int64.init).flatMap { $0 >= 0 ? Points(units: $0) : nil } }
        func seconds(_ field: String) -> TimeInterval? { said[field]?.units.map(TimeInterval.init) }
        func number(_ value: JSON?) -> Decimal? { value?.text.flatMap { Decimal(string: $0, locale: Locale(identifier: "en_US_POSIX")) } }
        guard let balance = points("balance"), let swaps = points("swaps"), let tasks = points("tasks_ready"), let swapped = number(said["swapped"]),
              let now = seconds("now"), let list = said["tasks"]?.list else { return nil }
        (self.balance, fromSwaps, fromTasks, self.swapped, claimed) = (balance, swaps, tasks, swapped, points("claimed"))
        dripped = seconds("drip_from").map { max(0, now - $0) }
        self.tasks = list.compactMap { row in
            guard let id = row["id"]?.text, let units = row["units"]?.text.flatMap(Int64.init), let goal = number(row["goal"]), goal > 0, let reached = number(row["reached"]),
                  let measure = row["measure"]?.text.flatMap(Task.Measure.init), let isDone = row["done"]?.flag else { return nil }
            return Task(id: id, points: Points(units: units), goal: goal, reached: reached, measure: measure, isDone: isDone)
        }
    }
}
