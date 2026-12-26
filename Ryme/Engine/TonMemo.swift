import Foundation

/// Exchanges on TON give everybody one address and tell deposits apart by a memo, which 1Click cannot carry. tonapi keeps a list of
/// those addresses.
enum TonMemo {
    /// Whether money sent here without a memo would be nobody's. No answer is no yes: then nothing is sent.
    static func isNeeded(at address: String, _ web: Web) async throws -> Bool {
        do {
            let account = try await web.get("https://tonapi.io/v2/accounts/\(address)")
            guard account["status"]?.text != nil else { throw HTTP.NoAnswer(service: .ton) }
            // An address nobody has used yet has no such line.
            return account["memo_required"]?.flag == true
        } catch is Web.Problem { throw HTTP.NoAnswer(service: .ton) }
    }
}
