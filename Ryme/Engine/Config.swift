import Foundation

/// What only Ryme's owner can give, in the one file the server reads too: server/supabase/functions/_shared/ryme.json. Empty until
/// then, and the app works fully without any of it.
enum Config {
    /// Where the functions live, ".../functions/v1". With none nothing is ever sent, and the points page says that it isn't open yet.
    static let server: URL? = {
        #if DEBUG
        // Screen tests bring a server of their own.
        if let at = CommandLine.arguments.firstIndex(of: "-server"), CommandLine.arguments.indices.contains(at + 1) {
            return URL(string: CommandLine.arguments[at + 1])?.appending(path: "functions/v1")
        }
        #endif
        return text("server").flatMap(URL.init).flatMap { $0.scheme == "https" ? $0.appending(path: "functions/v1") : nil }
    }()

    /// The same server, for what no test may ever leave there: a simulator only knows one on its own Mac.
    static let guardedServer: URL? = {
        #if targetEnvironment(simulator)
        server.flatMap { $0.scheme == "http" ? $0 : nil }
        #else
        server
        #endif
    }()

    /// The NEAR Intents account the fee goes to.
    static let feeAccount = text("feeAccount")
    /// The team and the bundle, which is how Apple's App Attest names this app.
    static let app = text("app") ?? ""

    private static let file: JSON = {
        guard let url = Bundle.main.url(forResource: "ryme", withExtension: "json"), let found = try? JSON(Data(contentsOf: url)) else {
            preconditionFailure("ryme.json is missing or damaged")
        }
        return found
    }()

    private static func text(_ field: String) -> String? { file[field]?.text.flatMap { $0.isEmpty ? nil : $0 } }
}
