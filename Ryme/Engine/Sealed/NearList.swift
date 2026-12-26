import CryptoKit
import Foundation

/// NEAR's public list of what its machines may run (github.com/nearai/golden-measurements): the system images, the model files and the key
/// services. The workflow that publishes it signs it through Sigstore, and the signature goes into a public log. This phone checks all of that by
/// itself, so something new at NEAR needs no new app, and nobody has to take Ryme's word for what is on the list.
struct NearList: Sendable {
    enum Problem: Error, Equatable {
        case notSigned(String)
        case unreadable
    }

    /// Never goes back from one list to the next.
    let published: Date
    /// The name of NEAR's application for models, and the key services that may give it its keys.
    let app: String, keyServices: Set<String>
    private let facts: JSON

    init(_ list: Data, signature: Data) throws {
        try Self.check(list, signature)
        try self.init(JSON(list))
    }

    /// What a list says, once it is known to be NEAR's.
    private init(_ list: JSON) throws {
        facts = list
        guard facts["schema_version"]?.whole == 1, facts["environment"]?.text == "prod", let published = facts["published_at"]?.text.flatMap(Date.init(iso:)),
              let app = facts.at("keys.app_ids.inference")?.text, let services = facts.at("keys.accepted_mr_kms")?.list?.compactMap(\.text), !services.isEmpty else { throw Problem.unreadable }
        (self.published, self.app, keyServices) = (published, app, Set(services))
    }

    #if DEBUG
    /// For tests about the words of a list, which nobody but NEAR can sign.
    static func unsigned(_ list: JSON) throws -> NearList { try NearList(list) }
    #endif

    // MARK: What is on it

    /// Whether a machine for models may have started like this. `registers` are its four start-up fingerprints, in hex.
    func hasSystem(_ registers: [String], at now: Date) -> Bool {
        guard case .object(let systems)? = facts["os_images"] else { return false }
        return systems.values.contains { system in
            system["kind"]?.text == "inference" && Self.counts(system, at: now) && (system["shapes"]?.list ?? []).contains { shape in
                ["mrtd", "rtmr0", "rtmr1", "rtmr2"].map { shape[$0]?.text } == registers && (shape["valid_from"] == nil || Self.counts(shape, at: now))
            }
        }
    }

    /// Whether this is a file NEAR starts its models from, by the hash of its bytes.
    func hasFile(_ hash: String, named path: String, at now: Date) -> Bool {
        guard let file = facts["compose_files"]?[hash] else { return false }
        return file["path"]?.text == path && Self.counts(file, at: now)
    }

    /// Whether NEAR lets a program run, by its name and the hash of its image.
    func hasImage(_ name: String, _ hash: String, at now: Date) -> Bool { facts["images"]?[name]?[hash].map { Self.counts($0, at: now) } ?? false }

    /// New entries count four hours after they are published, and one that was taken back says since when.
    private static func counts(_ entry: JSON, at now: Date) -> Bool {
        guard let from = entry["valid_from"]?.text.flatMap(Date.init(iso:)), from <= now else { return false }
        guard let end = entry["revoked_at"] else { return true }
        return end.text.flatMap(Date.init(iso:)).map { now < $0 } ?? false
    }

    // MARK: Who signed it

    /// The one workflow on NEAR's main branch that may, and who vouches for it being that one.
    private static let signer = "https://github.com/nearai/golden-measurements/.github/workflows/publish.yml@refs/heads/main"
    private static let voucher = "https://token.actions.githubusercontent.com"
    /// Sigstore's two keys, from its trusted root (sigstore/root-signing): the log, and the authority that makes a certificate for each run.
    private static let log = try! P256.Signing.PublicKey(derRepresentation: Data(base64Encoded: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2G2Y+2tabdTV5BcGiBIx0a9fAFwrkBbmLSGtks4L3qX6yYY0zufBnhC8Ur/iy55GhWP/9A/bY2LhC30M9+RYtw==")!)
    private static let authority = try! P384.Signing.PublicKey(derRepresentation: Data(base64Encoded: "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAE8RVS/ysH+NOvuDZyPIZtilgUF9NlarYpAd9HP1vBBH1U5CV77LSS7s0ZiH4nE7Hv7ptS6LvvR/STk798LVgMzLlJ4HeIfF3tHSaexLcYpSASr1kS0N/RgBJz/9jWCiXn")!)

    /// As `cosign verify-blob` does it: the log saw this signature at a time when the certificate was good, and the certificate belongs to NEAR.
    private static func check(_ list: Data, _ signature: Data) throws {
        let bundle = try JSON(signature)
        func bytes(_ path: String, in json: JSON?) -> Data? { json?.at(path)?.text.flatMap { Data(base64Encoded: $0) } }
        guard let entry = bundle.at("verificationMaterial.tlogEntries")?.list?.first, let body = entry["canonicalizedBody"]?.text, let time = entry["integratedTime"]?.units, let index = entry["logIndex"]?.units,
              let stamp = bytes("inclusionPromise.signedEntryTimestamp", in: entry), let certificate = bytes("verificationMaterial.certificate.rawBytes", in: bundle), let mark = bytes("messageSignature.signature", in: bundle) else { throw Problem.unreadable }
        let logName = Data(SHA256.hash(data: log.derRepresentation)).hex
        guard log.isValidSignature(try .init(derRepresentation: stamp), for: Data(#"{"body":"\#(body)","integratedTime":\#(time),"logID":"\#(logName)","logIndex":\#(index)}"#.utf8)) else { throw Problem.notSigned("log") }

        let row = try JSON(Data(base64Encoded: body) ?? Data()), pem = String(decoding: bytes("spec.signature.publicKey.content", in: row) ?? Data(), as: UTF8.self)
        guard row["kind"]?.text == "hashedrekord", row.at("spec.data.hash.algorithm")?.text == "sha256", row.at("spec.data.hash.value")?.text == Data(SHA256.hash(data: list)).hex,
              bytes("spec.signature.content", in: row) == mark, DER.certificates(in: pem) == [certificate] else { throw Problem.notSigned("entry") }

        let run = try Run(certificate), seen = Date(timeIntervalSince1970: TimeInterval(time))
        guard run.from <= seen, seen <= run.until else { throw Problem.notSigned("time") }
        guard run.key.isValidSignature(try .init(derRepresentation: mark), for: list) else { throw Problem.notSigned("list") }
    }

    /// The certificate of one run of a workflow. It lives ten minutes, and its name is the workflow's.
    struct Run {
        let key: P256.Signing.PublicKey, from: Date, until: Date

        init(_ certificate: Data) throws {
            var outer = DER(certificate), parts = DER(try outer.next(0x30).body)
            let body = try parts.next(0x30), _ = try parts.next(0x30)
            // One byte of unused bits, then the signature in DER.
            guard NearList.authority.isValidSignature(try .init(derRepresentation: try parts.next(0x03).body.dropFirst()), for: body.whole) else { throw Problem.notSigned("certificate") }
            var fields = DER(body.body)
            // Version, number, algorithm and issuer. The signature already said who issued it.
            for tag: UInt8 in [0xA0, 0x02, 0x30, 0x30] { _ = try fields.next(tag) }
            var life = DER(try fields.next(0x30).body)
            guard let from = try life.next().date, let until = try life.next().date else { throw Problem.unreadable }
            (self.from, self.until) = (from, until)
            _ = try fields.next(0x30)
            key = try P256.Signing.PublicKey(derRepresentation: try fields.next(0x30).whole)

            var wrapped = DER(try fields.next(0xA3).body), list = DER(try wrapped.next(0x30).body), extensions: [Data: Data] = [:]
            while list.tag != nil {
                var row = DER(try list.next(0x30).body)
                let name = try row.next(0x06).body
                if row.tag == 0x01 { _ = try row.next() }
                guard extensions.updateValue(try row.next(0x04).body, forKey: name) == nil else { throw Problem.unreadable }
            }
            // Byte for byte, so it has this one name and no other: the workflow as a link, GitHub as the one who vouches, and signing code as its only use.
            func short(_ tag: UInt8, _ body: Data) -> Data { Data([tag, UInt8(body.count)]) + body }
            guard extensions[Data([0x55, 0x1D, 0x11])] == short(0x30, short(0x86, Data(NearList.signer.utf8))), extensions[Data([0x2B, 6, 1, 4, 1, 0x83, 0xBF, 0x30, 1, 8])] == short(0x0C, Data(NearList.voucher.utf8)),
                  extensions[Data([0x55, 0x1D, 0x25])] == short(0x30, short(0x06, Data([0x2B, 6, 1, 5, 5, 7, 3, 3]))) else { throw Problem.notSigned("name") }
        }
    }
}
