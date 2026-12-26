import Foundation

/// What Ryme takes from a swap, and only from a swap. 1Click keeps half of what it is asked for, so twice the share is asked.
struct Fee: Equatable, Sendable {
    /// The NEAR Intents account it is paid into. Public, and nobody on this phone holds its key.
    let account: String
    /// Ryme's own share, in hundredths of a percent.
    var share = 25

    var asked: Int { share * 2 }

    /// Nil until there is an account to pay it into, and then no swap asks for one.
    static let ryme: Fee? = Config.feeAccount.map { Fee(account: $0) }

    /// The name every quote goes by, so that deposits and sends can be counted without knowing whose they are.
    static let name = "ryme"
}
