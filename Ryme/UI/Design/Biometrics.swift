import LocalAuthentication

/// What this phone calls it. The iPhone SE still has Touch ID.
enum Biometrics {
    static let isFace: Bool = {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        return context.biometryType != .touchID
    }()
    static let name = isFace ? String(localized: "Face ID") : String(localized: "Touch ID")

    /// Whether the phone has a face or a finger to ask for. One that is locked after too many misses still counts.
    static var isSetUp: Bool {
        var problem: NSError?
        return LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &problem) || problem?.code == LAError.biometryLockout.rawValue
    }
}

/// Whoever this phone belongs to: its face, or else its passcode. Not the wallet's own lock, which is for those who can open it.
enum PhoneOwner {
    static func confirm(_ reason: String) async -> Bool {
        let context = LAContext()
        // Without a passcode the phone can't tell its owner from anybody else, and whoever holds it could put a wallet of their own in the place of this one.
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return false }
        return (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) == true
    }
}
