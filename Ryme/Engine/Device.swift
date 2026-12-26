import CryptoKit
import DeviceCheck
import Foundation

/// A key that lives in the phone and can be vouched for. The real one is Apple's App Attest.
protocol PhoneKey: Sendable {
    var isSupported: Bool { get }
    /// What the server calls the proof that the key is real.
    var field: String { get }
    /// Makes a key and returns its name.
    func make() async throws -> String
    func attest(_ name: String, _ hash: Data) async throws -> Data
    func sign(_ name: String, _ hash: Data) async throws -> Data
}

/// Proves to Ryme's server that a request comes from a real copy of this app on a real phone. It says nothing about who is holding it,
/// and it stays with the phone when a wallet logs out.
actor Device {
    enum Problem: Error, Equatable {
        /// No server yet, or a phone that has no App Attest. Where it is allowed, the request goes without a proof.
        case cannotProve
        /// The server doesn't take this phone.
        case refused
    }

    static let shared = Device(server: Config.server, key: live)

    private let server: URL?
    private let key: any PhoneKey
    /// Goes with the app, as the key does.
    private let defaults: UserDefaults
    private let http: HTTP
    private var registering: Task<String, any Error>?
    /// A no doesn't turn into a yes by asking again, and every try makes another key that Apple counts. An hour later it may.
    private var refused: (problem: any Error, at: ContinuousClock.Instant)?
    /// Since when this phone has too many keys. Apple counts the ones of the last 30 days, so another one before that would only keep the count up.
    private static let nameKey = "phone.key", knownKey = "phone.isKnown", restKey = "phone.restsSince", rest: TimeInterval = 30 * 86_400

    init(server: URL?, key: any PhoneKey, suite: String? = nil, http: HTTP = .live) {
        (self.server, self.key, self.http) = (server, key, http)
        defaults = suite.flatMap(UserDefaults.init) ?? .standard
    }

    /// The request with this phone's two headers, which cover its method, path and body. The first time, the phone registers.
    func signed(_ request: URLRequest) async throws -> URLRequest {
        let name = try await registered()
        do { return try await sign(request, name) } catch let problem as DCError where problem.code == .invalidKey {
            // Files move to a new phone and the key does not.
            forget()
            return try await sign(request, try await registered())
        }
    }

    /// The server answered "device": it doesn't know this phone any more.
    func forget() {
        defaults.removeObject(forKey: Self.nameKey)
        defaults.removeObject(forKey: Self.knownKey)
    }

    private func sign(_ request: URLRequest, _ name: String) async throws -> URLRequest {
        let body = Data(SHA256.hash(data: request.httpBody ?? Data())).hex
        let proof = try await key.sign(name, Data(SHA256.hash(data: Data("\(request.httpMethod ?? "GET") \(Self.path(request.url))\n\(body)".utf8))))
        var request = request
        request.setValue(name, forHTTPHeaderField: "X-Ryme-Device")
        request.setValue(proof.base64EncodedString(), forHTTPHeaderField: "X-Ryme-Assertion")
        return request
    }

    /// From the function's own name on, which is all of it the server gets to see.
    static func path(_ url: URL?) -> String {
        guard let url else { return "" }
        let path = url.path(percentEncoded: true), start = "/functions/v1"
        return (path.hasPrefix(start) ? String(path.dropFirst(start.count)) : path) + (url.query(percentEncoded: true).map { "?" + $0 } ?? "")
    }

    private func registered() async throws -> String {
        if defaults.bool(forKey: Self.knownKey), let name = defaults.string(forKey: Self.nameKey) { return name }
        if let since = defaults.object(forKey: Self.restKey) as? Date, (0..<Self.rest).contains(Date().timeIntervalSince(since)) { throw Problem.refused }
        if let registering { return try await registering.value }
        if let refused, refused.at.duration(to: .now) < .seconds(3600) { throw refused.problem }
        let first = Task { try await register() }
        registering = first
        defer { registering = nil }
        do { return try await first.value } catch {
            // Nobody answering is no refusal.
            if !(error is HTTP.NoAnswer) { refused = (error, .now) }
            throw error
        }
    }

    private func register() async throws -> String {
        guard let server, key.isSupported else { throw Problem.cannotProve }
        let name: String
        if let made = defaults.string(forKey: Self.nameKey) { name = made } else {
            name = try await key.make()
            defaults.set(name, forKey: Self.nameKey)
        }
        let (asked, _) = try await http.post(server.appending(path: "device/code"), [:])
        guard let code = try? JSON(asked)["code"]?.text else { throw HTTP.NoAnswer() }
        let proof: Data
        do { proof = try await key.attest(name, Data(SHA256.hash(data: Data(code.utf8)))) } catch let problem as DCError where problem.code == .serverUnavailable {
            // Apple's service is away. It asks for the same key again later.
            throw HTTP.NoAnswer()
        } catch {
            forget()
            throw error
        }
        let body: [String: JSON] = ["key": .string(name), key.field: .string(proof.base64EncodedString()), "code": .string(code)]
        let (said, status) = try await http.post(server.appending(path: "device/register"), body.json, timeout: 20)
        switch status {
        case 200: defaults.set(true, forKey: Self.knownKey)
        case 400..<500:
            forget()
            if (try? JSON(said))?["error"]?.text == "keys" { defaults.set(Date(), forKey: Self.restKey) }
            throw Problem.refused
        default: throw HTTP.NoAnswer()
        }
        return name
    }

    private static var live: any PhoneKey {
        #if targetEnvironment(simulator)
        SimulatorKey()
        #else
        AppAttest()
        #endif
    }
}

/// The key sits in the Secure Enclave, and Apple signs that it does.
private struct AppAttest: PhoneKey {
    private var service: DCAppAttestService { .shared }
    let field = "attestation"
    var isSupported: Bool { service.isSupported }
    func make() async throws -> String { try await service.generateKey() }
    func attest(_ name: String, _ hash: Data) async throws -> Data { try await service.attestKey(name, clientDataHash: hash) }
    func sign(_ name: String, _ hash: Data) async throws -> Data { try await service.generateAssertion(name, clientDataHash: hash) }
}

#if targetEnvironment(simulator)
/// A simulator has no App Attest. This signs the same way with a key anybody could make, and only a server on the same Mac takes it.
struct SimulatorKey: PhoneKey {
    private static let secretKey = "phone.simulator", countKey = "phone.simulatorCount"
    private static let lock = NSLock()
    let field = "simulator"
    let isSupported = true

    private func secret() throws -> P256.Signing.PrivateKey {
        guard let raw = UserDefaults.standard.data(forKey: Self.secretKey) else { throw DCError(.invalidKey) }
        return try P256.Signing.PrivateKey(rawRepresentation: raw)
    }

    func make() async throws -> String {
        let key = P256.Signing.PrivateKey()
        UserDefaults.standard.set(key.rawRepresentation, forKey: Self.secretKey)
        return Data(SHA256.hash(data: key.publicKey.x963Representation)).base64EncodedString()
    }

    func attest(_ name: String, _ hash: Data) async throws -> Data { try secret().publicKey.x963Representation }

    func sign(_ name: String, _ hash: Data) async throws -> Data {
        let count = Self.lock.withLock {
            let next = UserDefaults.standard.integer(forKey: Self.countKey) + 1
            UserDefaults.standard.set(next, forKey: Self.countKey)
            return UInt32(next)
        }
        let about = Data(SHA256.hash(data: Data(Config.app.utf8))) + [0x40] + withUnsafeBytes(of: count.bigEndian) { Data($0) }
        let signature = try secret().signature(for: Data(SHA256.hash(data: about + hash))).derRepresentation
        // CBOR by hand: a map of two, each a word and some bytes.
        func pair(_ word: String, _ bytes: Data) -> Data { Data([0x60 + UInt8(word.utf8.count)]) + Data(word.utf8) + [0x58, UInt8(bytes.count)] + bytes }
        return Data([0xA2]) + pair("signature", signature) + pair("authenticatorData", about)
    }
}
#endif
