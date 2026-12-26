import Foundation

/// Tells Ryme's server once a day that somebody, somewhere, opened the app. The server adds one to the day's number and keeps nothing else. The
/// message is empty: no address, no key and no proof, so nothing in it fits together with anything the server knows or gets to know. Anybody could
/// send it as well, and the number is a hint for that reason.
actor Opens {
    static let shared = Opens(server: Config.guardedServer)

    private let server: URL?
    private let defaults: UserDefaults
    private let http: HTTP
    /// The last day that was told. The phone keeps it, because the server can't know who has been counted.
    private static let dayKey = "opened.day"

    init(server: URL?, suite: String? = nil, http: HTTP = .nameless) {
        (self.server, self.http) = (server, http)
        defaults = suite.flatMap(UserDefaults.init) ?? .standard
    }

    func tell(today: Date = .now) async {
        let day = today.formatted(.iso8601.year().month().day())
        guard let server, defaults.string(forKey: Self.dayKey) != day else { return }
        // Before anything is sent, because the app may be opened again while this is on its way.
        defaults.set(day, forKey: Self.dayKey)
        // Nobody heard it, so the next opening says it.
        do { _ = try await http.post(server.appending(path: "device/open"), [:]) } catch { defaults.removeObject(forKey: Self.dayKey) }
    }
}
