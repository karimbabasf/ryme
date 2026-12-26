import Foundation
import LocalAuthentication
import Security

/// Where the wallet's secret is kept. The live one is the Keychain; tests use one in memory.
protocol SecretStore: Sendable {
    /// Whether Face ID is set up and this app may use it.
    var canUseFace: Bool { get }
    func add(_ secret: Data, _ name: String, lock: SecretLock) throws(VaultError)
    /// Swaps an open item's bytes in one step, so a crash leaves the old or the new, never neither.
    func replace(_ name: String, with secret: Data) throws(VaultError)
    func read(_ name: String, lock: SecretLock) throws(VaultError) -> Data
    func remove(_ name: String) throws(VaultError)
    func names() throws(VaultError) -> Set<String>
}

enum SecretLock: Sendable {
    /// Readable whenever the phone is unlocked. Only for what is public.
    case open
    case face(reason: String)
    case password(Data)
}

/// Items on this device only: never synced, never restored to another phone.
struct Keychain: SecretStore {
    let service: String

    var canUseFace: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }

    func add(_ secret: Data, _ name: String, lock: SecretLock) throws(VaultError) {
        var item = item(name)
        item[kSecValueData] = secret
        switch lock {
        case .open:
            item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        case .face:
            // biometryCurrentSet has no passcode fallback, and a changed face destroys the item.
            item[kSecAttrAccessControl] = try access(.biometryCurrentSet)
        case .password(let password):
            item[kSecAttrAccessControl] = try access(.applicationPassword)
            item[kSecUseAuthenticationContext] = context(password)
        }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw problem(status, lock) }
    }

    func replace(_ name: String, with secret: Data) throws(VaultError) {
        let status = SecItemUpdate(item(name) as CFDictionary, [kSecValueData: secret] as CFDictionary)
        guard status == errSecSuccess else { throw problem(status, .open) }
    }

    func read(_ name: String, lock: SecretLock) throws(VaultError) -> Data {
        var query = item(name)
        query[kSecReturnData] = true
        switch lock {
        case .open: break
        case .face(let reason): query[kSecUseAuthenticationContext] = try face(reason)
        case .password(let password): query[kSecUseAuthenticationContext] = context(password)
        }
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        guard status == errSecSuccess, let data = found as? Data else { throw problem(status, lock) }
        return data
    }

    func remove(_ name: String) throws(VaultError) {
        let status = SecItemDelete(item(name) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw problem(status, .open) }
    }

    func names() throws(VaultError) -> Set<String> {
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecMatchLimit: kSecMatchLimitAll,
            kSecReturnAttributes: true,
            kSecUseAuthenticationContext: quiet,
        ]
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let items = found as? [[CFString: Any]] else { throw problem(status, .open) }
        return Set(items.compactMap { $0[kSecAttrAccount] as? String })
    }

    private func item(_ name: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: name,
            kSecAttrSynchronizable: false,
        ]
    }

    private func access(_ flags: SecAccessControlCreateFlags) throws(VaultError) -> SecAccessControl {
        guard let control = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, nil) else {
            throw .keychain(errSecParam)
        }
        return control
    }

    /// Asks for the face first, then hands the answer to the Keychain, so there is one prompt and a miss has a
    /// name. The item's own lock still decides. Blocks: callers are off the main thread.
    private func face(_ reason: String) throws(VaultError) -> LAContext {
        let context = LAContext()
        context.localizedFallbackTitle = ""
        let done = DispatchSemaphore(value: 0)
        nonisolated(unsafe) var refusal: Error?
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { _, error in
            refusal = error
            done.signal()
        }
        done.wait()
        switch (refusal as? LAError)?.code {
        case nil where refusal == nil: return context
        case .userCancel, .systemCancel, .appCancel: throw .cancelled
        default: throw .faceUnavailable
        }
    }

    /// The password as the item's own lock. Interaction is off, or iOS would put up a password prompt of its own.
    private func context(_ password: Data) -> LAContext {
        let context = LAContext()
        context.interactionNotAllowed = true
        context.setCredential(password, type: .applicationPassword)
        return context
    }

    private func problem(_ status: OSStatus, _ lock: SecretLock) -> VaultError {
        switch (lock, status) {
        case (_, errSecUserCanceled): .cancelled
        case (.face, errSecItemNotFound), (.face, errSecAuthFailed): .faceChanged
        case (.password, errSecAuthFailed), (.password, errSecInteractionNotAllowed): .wrongPassword
        case (_, errSecInteractionNotAllowed): .phoneLocked
        case (_, errSecItemNotFound): .noWallet
        default: .keychain(status)
        }
    }
}
