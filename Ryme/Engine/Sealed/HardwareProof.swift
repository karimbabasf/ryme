import CryptoKit
import Foundation
import Security

/// What Intel publishes about its chips: which are safe, which have been taken back, and who signed that.
struct IntelPapers: Codable, Equatable, Sendable {
    /// The whole answers, as they were signed.
    var tcb: String, tcbChain: String
    var qe: String, qeChain: String
    /// In DER.
    var pckCRL: Data, pckCRLChain: String
    var rootCRL: Data
}

/// Checks the proof a model's machine gives of itself: that a real Intel chip sealed it, that nothing in it was changed,
/// that it was made for our question just now, and that it runs what NEAR's own key service hands its keys to. The rules are
/// Intel's, as in Phala's dcap-qvl 0.7.5 (Apache-2.0), and tested against it. All of the cryptography is Apple's.
enum HardwareProof {
    enum Problem: Error, Equatable {
        case unreadable(String)
        /// A signature or a certificate does not hold.
        case notSigned(String)
        case outOfDate(String)
        /// It is real, and not the machine, the key or the question it should be about.
        case notOurs(String)
    }

    /// The machine's fingerprints, as the chip signed them.
    struct Machine: Equatable, Sendable {
        let start: Data, registers: [Data], config: Data, report: Data, isDebug: Bool
        /// Intel's own word for how safe the chip's version is.
        let status: String
    }

    /// Intel SGX Root CA. Everything hangs on this one key.
    private static let rootKey = Data(hex: "0ba9c4c0c0c86193a3fe23d6b02cda10a8bbd4e88e48b4458561a36e705525f567918e2edc88e40d860bd0cc4ee26aacc988e505a953558c453f6b0904ae7394")!

    // MARK: A model's report

    /// The public key of the key service NEAR's machines get their secrets from. Another copy of the same service would have another one.
    private static let keyServiceKey = "3059301306072a8648ce3d020106082a8648ce3d03010703420004394aaed2c745e6a457cb835f7f47423f57ff3ead71b92abff6bdc14d905b319f2e13961b42c50740dae4498d9c51dd7a2e227660c9e5c504083cda06b6c11682"

    /// The model's key, proven to live in the memory of one sealed machine that runs what is on NEAR's list, for this very nonce.
    static func modelKey(_ report: JSON, model: String, nonce: Data, papers: IntelPapers, list: NearList, now: Date) throws -> Data {
        guard report["signing_algo"]?.text == "ed25519", report["key_mode"]?.text == "ephemeral", let key = report["signing_public_key"]?.text.flatMap({ Data(hex: $0) }), key.count == 32,
              report["signing_address"]?.text?.lowercased() == key.hex else { throw Problem.unreadable("key") }
        guard report["model_name"]?.text == model, report["request_nonce"]?.text?.lowercased() == nonce.hex else { throw Problem.notOurs("question") }
        // Another kind of evidence in the same answer has rules of its own, and none of them are known here.
        guard report["dstack_attestation"] == nil, let quote = report["intel_quote"]?.text.flatMap({ Data(hex: $0) }) else { throw Problem.unreadable("quote") }
        guard let facts = report.at("info.tcb_info").flatMap({ $0.text.map { try? JSON(Data($0.utf8)) } ?? $0 }), let configuration = facts["app_compose"]?.text else { throw Problem.unreadable("configuration") }

        let machine = try check(quote, papers, now: now)
        guard machine.report == binding(key, model) + nonce else { throw Problem.notOurs("key") }
        let name = try start(of: machine, report["event_log"], configuration, list, now: now)
        try checkPrograms(configuration, list, now: now)
        try checkFiles(report["compose_manager_attestation"], of: name, configuration, nonce: nonce, papers, list, now: now)
        return key
    }

    /// What the chip signs for a key that one process made for itself and nobody else has (nearai/inference-proxy, docs/e2ee.md).
    static func binding(_ key: Data, _ model: String) -> Data {
        let name = Data(model.utf8), length = withUnsafeBytes(of: UInt32(name.count).bigEndian) { Data($0) }
        return Data(SHA256.hash(data: Data("nearai-ephemeral-ed25519-model-key-v1\0".utf8) + key + length + name + [0]))
    }

    /// Everything from the machine's firmware up to its application: one of NEAR's systems, NEAR's application, and secrets from NEAR's key
    /// service. Returns the machine's own name.
    private static func start(of machine: Machine, _ log: JSON?, _ configuration: String, _ list: NearList, now: Date) throws -> String {
        let hash = Data(SHA256.hash(data: Data(configuration.utf8)))
        guard machine.config == Data([1]) + hash + Data(count: 15) else { throw Problem.notOurs("configuration") }
        let events = try replay(log, onto: machine.registers[3])
        func event(_ name: String) -> Data? { events.filter { $0.name == name }.count == 1 ? events.first { $0.name == name }?.payload : nil }
        guard event("app-id")?.hex == list.app, event("compose-hash") == hash, let name = event("instance-id"), name.count == 20 else { throw Problem.notOurs("application") }
        guard let service = event("mr-kms"), list.keyServices.contains(service.hex), let provider = event("key-provider").flatMap({ try? JSON($0) }), provider["name"]?.text == "kms", provider["id"]?.text == keyServiceKey else { throw Problem.notOurs("key service") }
        guard list.hasSystem(([machine.start] + machine.registers.prefix(3)).map(\.hex), at: now) else { throw Problem.notOurs("system") }
        return name.hex
    }

    /// The programs it starts with are named by the hash of their image, each one, and every one is on the list.
    private static func checkPrograms(_ configuration: String, _ list: NearList, now: Date) throws {
        guard let file = (try? JSON(Data(configuration.utf8)))?["docker_compose_file"]?.text?.lowercased() else { throw Problem.unreadable("configuration") }
        let images = file.matches(of: #/(?:\$\{[a-z_][a-z0-9_]*:?-)?([a-z0-9][a-z0-9._:\/\-]*)@(sha256:[0-9a-f]{64})\b/#)
        guard !images.isEmpty, images.count == file.ranges(of: "@sha256:").count, images.allSatisfy({ isListed(String($0.1), String($0.2), list, now) }) else { throw Problem.notOurs("programs") }
    }

    private static func isListed(_ name: String, _ hash: String, _ list: NearList, _ now: Date) -> Bool {
        list.hasImage(name.replacing(#/^(?:index\.|registry-1\.)?docker\.io\/(?:library\/)?/#, with: "").replacing(#/:[^\/]*$/#, with: ""), hash, at: now)
    }

    /// The machine's own diary of every file it was told to start something from, the model servers too, signed by the same chip for the same
    /// question. What runs now has to be on NEAR's list.
    private static func checkFiles(_ proof: JSON?, of name: String, _ configuration: String, nonce: Data, _ papers: IntelPapers, _ list: NearList, now: Date) throws {
        guard let proof, let quote = proof["quote"]?.text.flatMap({ Data(hex: $0) }), let diary = proof["actions"], let rows = diary.list else { throw Problem.unreadable("files") }
        let machine = try check(quote, papers, now: now)
        guard machine.report == Data(SHA256.hash(data: diary.data)) + nonce, try start(of: machine, proof["event_log"], configuration, list, now: now) == name else { throw Problem.notOurs("diary") }
        var last: [String: JSON] = [:]
        for row in rows {
            switch row["action"]?.text {
            case "compose_up", "compose_down":
                guard let path = row["file"]?.text else { throw Problem.unreadable("files") }
                last[path] = row
            case "compose_manager_started":
                let image = (row["image"]?.text ?? "").split(separator: "@", maxSplits: 1).map(String.init)
                guard image.count == 2, isListed(image[0], image[1], list, now) else { throw Problem.notOurs("programs") }
            default: break
            }
        }
        let running = last.filter { $0.value["action"]?.text == "compose_up" }
        guard !running.isEmpty, running.allSatisfy({ list.hasFile($0.value["file_sha256"]?.text ?? "", named: $0.key, at: now) }) else { throw Problem.notOurs("files") }
    }

    /// Adds up the log of what the machine started. Only the true log comes to the number the chip signed.
    private static func replay(_ log: JSON?, onto register: Data) throws -> [(name: String, payload: Data)] {
        guard let rows = log?.list ?? log?.text.flatMap({ try? JSON(Data($0.utf8)) })?.list else { throw Problem.unreadable("log") }
        var sum = Data(count: 48), events: [(String, Data)] = []
        for row in rows where row["imr"]?.whole == 3 {
            guard let type = row["event_type"]?.units.flatMap({ UInt32(exactly: $0) }), let name = row["event"]?.text, let payload = Data(hex: row["event_payload"]?.text ?? "") else { throw Problem.unreadable("log") }
            let digest = Data(SHA384.hash(data: withUnsafeBytes(of: type.littleEndian) { Data($0) } + Data(":".utf8) + Data(name.utf8) + Data(":".utf8) + payload))
            if let said = row["digest"]?.text, !said.isEmpty, said.lowercased() != digest.hex { throw Problem.notOurs("log") }
            sum = Data(SHA384.hash(data: sum + digest))
            events.append((name, payload))
        }
        guard sum == register else { throw Problem.notOurs("log") }
        return events
    }

    // MARK: Intel's quote

    /// Which of Intel's papers are about this chip, in hex.
    static func family(of quote: Data) -> String? {
        // The chip's certificate travels as text at the end of the quote, and its name for the family is the same in every one.
        guard quote.count > 1000, let found = DER.certificates(in: String(decoding: quote.dropFirst(1000), as: UTF8.self))?.first else { return nil }
        return part([4], of: found).flatMap { $0.count == 6 ? $0.hex : nil }
    }

    /// Intel writes the chip's version into its certificate, each part behind a name of its own.
    private static func part(_ tail: [UInt8], of certificate: Data) -> Data? {
        let name = Data([0x06, UInt8(9 + tail.count), 0x2A, 0x86, 0x48, 0x86, 0xF8, 0x4D, 0x01, 0x0D, 0x01] + tail)
        guard let found = certificate.range(of: name), found.upperBound + 2 <= certificate.endIndex else { return nil }
        let length = Int(certificate[found.upperBound + 1]), start = found.upperBound + 2
        return length < 128 && start + length <= certificate.endIndex ? Data(certificate[start..<start + length]) : nil
    }

    /// The quote with every signature from the chip's up to Intel's root, and the chip's version against Intel's list.
    static func check(_ quote: Data, _ papers: IntelPapers, now: Date) throws -> Machine {
        var read = Reader(quote)
        let header = try read.take(48), body = try read.take(584)
        // Version 4, an ECDSA key, a TDX machine, made by Intel's own quoting enclave.
        guard header.number(0, 2) == 4, header.number(2, 2) == 2, header.number(4, 4) == 0x81, header[12..<28] == Data(hex: "939a7233f79c4ca9940a0db3957f0607")! else { throw Problem.unreadable("quote header") }
        var tail = Reader(try read.take(Int(try read.take(4).number(0, 4))))
        let signature = try tail.take(64), key = try tail.take(64)
        guard try tail.take(2).number(0, 2) == 6 else { throw Problem.unreadable("certification") }
        var proof = Reader(try tail.take(Int(try tail.take(4).number(0, 4))))
        let enclave = try proof.take(384), enclaveSignature = try proof.take(64), extra = try proof.take(Int(try proof.take(2).number(0, 2)))
        guard try proof.take(2).number(0, 2) == 5 else { throw Problem.unreadable("certificates") }
        let chain = try Chain(pem: String(decoding: try proof.take(Int(try proof.take(4).number(0, 4))), as: UTF8.self), now: now)
        try chain.checkRevoked(papers, now: now)

        guard verify(enclaveSignature, enclave, chain.leafKey) else { throw Problem.notSigned("enclave") }
        guard enclave[320..<384] == Data(SHA256.hash(data: key + extra)) + Data(count: 32) else { throw Problem.notSigned("key of the quote") }
        guard let quoteKey = try? P256.Signing.PublicKey(rawRepresentation: key), verify(signature, header + body, quoteKey) else { throw Problem.notSigned("quote") }

        let statuses = [try enclaveStatus(enclave, papers, now: now)] + (try chipStatus(body, chain.leaf, papers, now: now))
        // Anything but the newest level has known holes. Intel gives everybody months to move before it says so.
        guard statuses.allSatisfy({ $0 == "UpToDate" }) else { throw Problem.outOfDate(statuses.joined(separator: ", ")) }

        let attributes = body.number(120, 8)
        func bits(_ range: ClosedRange<Int>) -> UInt64 { attributes >> UInt64(range.lowerBound) & ((1 << UInt64(range.count)) - 1) }
        // Nobody may look inside (debug, profiling) or move it elsewhere, and bits without a meaning stay off.
        guard bits(0...0) == 0, bits(4...6) == 0, bits(1...3) == 0, bits(7...15) == 0, bits(17...17) == 0, bits(23...26) == 0, bits(29...29) == 0, bits(32...61) == 0, bits(28...28) == 1 else { throw Problem.notOurs("debug") }
        return Machine(start: body[136..<184], registers: stride(from: 328, to: 520, by: 48).map { body[$0..<$0 + 48] }, config: body[184..<232], report: body[520..<584], isDebug: false, status: "UpToDate")
    }

    /// What Intel signed, if it did and it is still good.
    private static func signed(_ text: String, _ field: String, _ chain: String, now: Date) throws -> JSON {
        let head = "{\"\(field)\":", tail = ",\"signature\":\""
        guard text.hasPrefix(head), let end = text.range(of: tail, options: .backwards) else { throw Problem.unreadable(field) }
        let body = Data(text[text.index(text.startIndex, offsetBy: head.count)..<end.lowerBound].utf8), rest = text[end.upperBound...]
        guard let mark = rest.firstIndex(of: "\""), let signature = Data(hex: String(rest[..<mark])), signature.count == 64 else { throw Problem.unreadable(field) }
        let signer = try Chain(pem: chain, now: now)
        guard signer.name == "Intel SGX TCB Signing", verify(signature, body, signer.leafKey) else { throw Problem.notSigned(field) }
        guard let facts = try? JSON(body), let from = facts["issueDate"]?.text.flatMap(Date.init(iso:)), let until = facts["nextUpdate"]?.text.flatMap(Date.init(iso:)) else { throw Problem.unreadable(field) }
        guard from <= now, now <= until else { throw Problem.outOfDate(field) }
        return facts
    }

    private static func enclaveStatus(_ enclave: Data, _ papers: IntelPapers, now: Date) throws -> String {
        let facts = try signed(papers.qe, "enclaveIdentity", papers.qeChain, now: now)
        func matches(_ value: Data, _ wanted: String, _ mask: String) -> Bool {
            guard let wanted = facts[wanted]?.text.flatMap({ Data(hex: $0) }), let mask = facts[mask]?.text.flatMap({ Data(hex: $0) }), wanted.count == value.count, mask.count == value.count else { return false }
            return zip(zip(value, mask), wanted).allSatisfy { $0.0 & $0.1 == $1 & $0.1 }
        }
        guard facts["id"]?.text == "TD_QE", facts["version"]?.whole == 2, facts["mrsigner"]?.text?.lowercased() == enclave[128..<160].hex, facts["isvprodid"]?.whole == Int(enclave.number(256, 2)),
              matches(Data(enclave[16..<20].reversed()), "miscselect", "miscselectMask"), matches(enclave[48..<64], "attributes", "attributesMask") else { throw Problem.notOurs("quoting enclave") }
        let version = Int(enclave.number(258, 2))
        guard let level = facts["tcbLevels"]?.list?.first(where: { version >= $0.at("tcb.isvsvn")?.whole ?? .max }), let status = level["tcbStatus"]?.text else { throw Problem.outOfDate("quoting enclave") }
        return status
    }

    private static func chipStatus(_ body: Data, _ leaf: Data, _ papers: IntelPapers, now: Date) throws -> [String] {
        let facts = try signed(papers.tcb, "tcbInfo", papers.tcbChain, now: now)
        guard let family = part([4], of: leaf), family.count == 6, let chip = part([2, 18], of: leaf), chip.count == 16, let service = part([2, 17], of: leaf)?.reduce(0, { $0 << 8 | Int($1) }) else { throw Problem.unreadable("chip") }
        guard facts["id"]?.text == "TDX", facts["version"]?.whole ?? 0 >= 3, facts["fmspc"]?.text?.lowercased() == family.hex else { throw Problem.notOurs("chip") }
        let module = Data(body[0..<16])
        func reaches(_ have: Data, _ rows: JSON?, from start: Int) -> Bool {
            guard let needs = rows?.list?.map({ $0["svn"]?.whole }), needs.count == 16, !needs.contains(nil) else { return false }
            return (start..<16).allSatisfy { Int(have[$0]) >= needs[$0]! }
        }
        guard let level = facts["tcbLevels"]?.list?.first(where: { level in
            service >= level.at("tcb.pcesvn")?.whole ?? .max && reaches(chip, level.at("tcb.sgxtcbcomponents"), from: 0) && reaches(module, level.at("tcb.tdxtcbcomponents"), from: module[1] > 0 ? 2 : 0)
        }), let status = level["tcbStatus"]?.text else { throw Problem.outOfDate("chip") }

        // The module that runs the machine, by who made it and how new it is.
        var identity = facts["tdxModule"], statuses = [status]
        if module[1] > 0 {
            let name = "TDX_" + String(format: "%02X", module[1])
            guard let own = facts["tdxModuleIdentities"]?.list?.first(where: { $0["id"]?.text?.uppercased() == name }),
                  let level = own["tcbLevels"]?.list?.first(where: { Int(module[0]) >= $0.at("tcb.isvsvn")?.whole ?? .max }), let status = level["tcbStatus"]?.text else { throw Problem.outOfDate("module") }
            identity = own
            statuses.append(status)
        }
        guard let maker = identity?["mrsigner"]?.text, maker.lowercased() == body[64..<112].hex, let wanted = identity?["attributes"]?.text.flatMap({ Data(hex: $0) }), let mask = identity?["attributesMask"]?.text.flatMap({ Data(hex: $0) }),
              wanted.count == 8, mask.count == 8, zip(zip(body[112..<120], mask), wanted).allSatisfy({ $0.0 & $0.1 == $1 && $0.0 & ~$0.1 == 0 }) else { throw Problem.notOurs("module") }
        return statuses
    }

    private static func verify(_ signature: Data, _ body: Data, _ key: P256.Signing.PublicKey) -> Bool {
        (try? P256.Signing.ECDSASignature(rawRepresentation: signature)).map { key.isValidSignature($0, for: body) } ?? false
    }

    // MARK: Certificates

    /// A chain that ends at Intel's root, checked by iOS with that root as the only one it may trust.
    private struct Chain {
        let leaf: Data, name: String, leafKey: P256.Signing.PublicKey
        private let certificates: [SecCertificate]

        init(pem: String, now: Date) throws {
            guard let parts = DER.certificates(in: pem) else { throw Problem.unreadable("certificates") }
            certificates = parts.compactMap { SecCertificateCreateWithData(nil, $0 as CFData) }
            guard (2...4).contains(certificates.count), certificates.count == parts.count, let root = certificates.last, try Self.key(root).rawRepresentation == HardwareProof.rootKey else { throw Problem.notSigned("root") }
            var trust: SecTrust?
            guard SecTrustCreateWithCertificates(certificates as CFArray, SecPolicyCreateBasicX509(), &trust) == errSecSuccess, let trust else { throw Problem.unreadable("certificates") }
            SecTrustSetAnchorCertificates(trust, [root] as CFArray)
            SecTrustSetAnchorCertificatesOnly(trust, true)
            SecTrustSetNetworkFetchAllowed(trust, false)
            SecTrustSetVerifyDate(trust, now as CFDate)
            guard SecTrustEvaluateWithError(trust, nil) else { throw Problem.notSigned("certificates") }
            leaf = parts[0]
            name = SecCertificateCopySubjectSummary(certificates[0]) as String? ?? ""
            leafKey = try Self.key(certificates[0])
        }

        private static func key(_ certificate: SecCertificate) throws -> P256.Signing.PublicKey {
            guard let key = SecCertificateCopyKey(certificate), let bytes = SecKeyCopyExternalRepresentation(key, nil) as Data?, let found = try? P256.Signing.PublicKey(x963Representation: bytes) else { throw Problem.unreadable("certificate") }
            return found
        }

        /// Neither the chip's certificate nor the one that signed it has been taken back.
        func checkRevoked(_ papers: IntelPapers, now: Date) throws {
            guard certificates.count == 3 else { throw Problem.unreadable("certificates") }
            let issuer = try Chain(pem: papers.pckCRLChain, now: now)
            let lists = [(papers.rootCRL, try Self.key(certificates[2]), certificates[1]), (papers.pckCRL, try Self.key(certificates[1]), certificates[0])]
            // Intel keeps a list for each of its two issuers. One for the other would say nothing about this chip.
            guard issuer.leafKey.rawRepresentation == (try Self.key(certificates[1])).rawRepresentation else { throw Problem.notOurs("revocation list") }
            for (list, key, certificate) in lists {
                guard let serial = SecCertificateCopySerialNumberData(certificate, nil) as Data? else { throw Problem.unreadable("certificate") }
                if try RevocationList(list, key, now: now).serials.contains(Data(serial.drop { $0 == 0 })) { throw Problem.notSigned("certificate taken back") }
            }
        }
    }

    /// The numbers of the certificates somebody took back.
    private struct RevocationList {
        var serials: Set<Data> = []

        init(_ der: Data, _ key: P256.Signing.PublicKey, now: Date) throws {
            var outer = DER(der)
            var list = DER(try outer.next(0x30).body)
            let signed = try list.next(0x30)
            _ = try list.next(0x30)
            // One byte of unused bits, then the signature in DER.
            guard let signature = try? P256.Signing.ECDSASignature(derRepresentation: try list.next(0x03).body.dropFirst()), key.isValidSignature(signature, for: signed.whole) else { throw Problem.notSigned("revocation list") }
            var fields = DER(signed.body)
            if fields.tag == 0x02 { _ = try fields.next(0x02) }
            _ = try fields.next(0x30)
            _ = try fields.next(0x30)
            guard let from = try fields.next().date, let until = try fields.next().date else { throw Problem.unreadable("revocation list") }
            guard from <= now, now <= until else { throw Problem.outOfDate("revocation list") }
            guard fields.tag == 0x30 else { return }
            var rows = DER(try fields.next(0x30).body)
            while rows.tag != nil {
                var row = DER(try rows.next(0x30).body)
                serials.insert(Data(try row.next(0x02).body.drop { $0 == 0 }))
            }
        }
    }

    private struct Reader {
        private var rest: Data
        init(_ data: Data) { rest = Data(data) }

        mutating func take(_ count: Int) throws -> Data {
            guard count >= 0, count <= rest.count else { throw Problem.unreadable("quote") }
            defer { rest = Data(rest.dropFirst(count)) }
            return Data(rest.prefix(count))
        }
    }
}

private extension Data {
    /// Little-endian, as Intel writes numbers.
    func number(_ at: Int, _ count: Int) -> UInt64 { (0..<count).reduce(0) { $0 | UInt64(self[startIndex + at + $1]) << UInt64(8 * $1) } }
    subscript(_ range: Range<Int>) -> Data { subdata(in: (startIndex + range.lowerBound)..<(startIndex + range.upperBound)) }
}
