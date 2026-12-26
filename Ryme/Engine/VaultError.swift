import Foundation

enum VaultError: Error, Equatable {
    case noWallet
    case walletExists
    case wrongPassword
    case passwordTooShort
    case passwordTooEasy
    /// Too many wrong ones in a row. Face ID still works.
    case waitToTry(seconds: Double)
    case words(WordsProblem)
    /// Face ID is off, not allowed for this app, or locked after too many misses. The password still works.
    case faceUnavailable
    /// The face on this phone changed, which destroys the Face ID copy. The password can make a new one.
    case faceChanged
    /// The password alone is not enough for this.
    case needsFace
    case cancelled
    /// The phone is locked, so nothing can be said about the wallet yet.
    case phoneLocked
    /// The secret that opened is not the one this wallet was made with.
    case damaged
    case keychain(OSStatus)
}

/// What is wrong with the backup words somebody typed.
enum WordsProblem: Error, Equatable {
    /// Not 12, 15, 18, 21 or 24 of them.
    case count
    case unknown(String)
    /// Every word is real, but one is wrong or out of place.
    case checksum
    /// Good words, of another wallet.
    case otherWallet
}
