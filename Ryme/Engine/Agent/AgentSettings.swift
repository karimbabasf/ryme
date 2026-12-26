import Foundation
import Observation

/// What the agent may set up, and whether it may be asked at all. On this phone it starts at $10 a move, and Face ID has the last word on
/// every move. Kept on this phone.
@MainActor
@Observable
final class AgentSettings {
    struct Values: Codable, Equatable, Sendable {
        var allowsSwaps = true
        var allowsSends = true
        /// In dollars. Nil is no limit.
        var mostPerMove: Decimal?
        var onlyPaidBefore = false
    }

    /// What a phone starts with. `Values()` itself stays open, for the rules that are handed settings.
    static let start = Values(mostPerMove: 10)

    private static let key = "agent.settings", yesKey = "agent.agreed"
    private let defaults: UserDefaults

    /// Their yes to words and balances going to the model. `Brain` asks nobody anything without it.
    var isAgreed: Bool { didSet { defaults.set(isAgreed, forKey: Self.yesKey) } }

    var values: Values {
        didSet { defaults.set(try? JSONEncoder().encode(values), forKey: Self.key) }
    }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        isAgreed = defaults.bool(forKey: Self.yesKey)
        values = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Values.self, from: $0) } ?? Self.start
    }

    /// Back to how it was, for whoever uses this phone next.
    func reset() {
        (values, isAgreed) = (Self.start, false)
        for key in [Self.key, Self.yesKey] { defaults.removeObject(forKey: key) }
    }
}
