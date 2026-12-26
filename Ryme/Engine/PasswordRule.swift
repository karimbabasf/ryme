import Foundation

/// Whether a password is worth anything as the second way into the wallet. Only asked when one is chosen: a wallet that
/// has a weaker one still opens with it.
enum PasswordRule {
    enum Problem: Equatable, Sendable { case short, easy }

    static let least = 10

    static func problem(_ password: String) -> Problem? {
        guard password.count >= least else { return .short }
        let lower = password.lowercased()
        // "aaaaaaaaaa", "1212121212", "          ".
        if Set(lower).count < 5 { return .easy }
        if isRun(lower) || common.contains(lower) { return .easy }
        // "Password123!" is "password" with the tail everybody adds. Four letters or fewer around a long one change nothing.
        let core = lower.trimmingCharacters(in: CharacterSet.letters.inverted)
        if core.count >= 4, common.contains(core), lower.filter(\.isLetter).count == core.count { return .easy }
        // "qwertyqwerty": a short piece said again.
        for size in 1...max(1, lower.count / 2) where lower.count.isMultiple(of: size) {
            if String(repeating: String(lower.prefix(size)), count: lower.count / size) == lower { return .easy }
        }
        return nil
    }

    /// "abcdefghij", "9876543210", "qwertyuiop".
    private static func isRun(_ text: String) -> Bool {
        let rows = ["abcdefghijklmnopqrstuvwxyz", "01234567890123456789", "qwertyuiopasdfghjklzxcvbnm", "1234567890qwertyuiop"]
        return rows.contains { $0.contains(text) || String($0.reversed()).contains(text) }
    }

    private static let common: Set<String> = {
        guard let url = Bundle.main.url(forResource: "common-passwords", withExtension: "txt"), let text = try? String(contentsOf: url, encoding: .utf8) else {
            preconditionFailure("The list of common passwords is missing")
        }
        return Set(text.split(separator: "\n").map(String.init))
    }()
}

/// Wrong passwords in a row, kept in the Keychain so that neither a restart nor a new install forgets them.
struct Misses: Codable, Equatable, Sendable {
    static let name = "misses"
    /// A few slips are free. Then every one costs more, up to an hour.
    static let free = 5
    private static let waits: [Double] = [30, 60, 300, 900, 3600]

    var count = 0
    /// By a clock that runs while the phone sleeps and that nobody can set. It starts over when the phone restarts.
    var last = 0.0

    var wait: Double { count < Self.free ? 0 : Self.waits[min(count - Self.free, Self.waits.count - 1)] }

    /// What is left of the wait. After a restart the clock is behind the last miss, and the whole wait starts again.
    func left(at now: Double) -> Double { now < last ? wait : max(0, last + wait - now) }

    static func uptime() -> Double { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000 }
}
