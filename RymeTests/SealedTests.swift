import CryptoKit
import Foundation
import Testing
@testable import Ryme

/// Held to the vectors NEAR's four SDKs share (`test-fixtures/e2ee-v4.json` in nearai/inference-sdk), and to a real proof of
/// 2026-12-19 that Phala's dcap-qvl 0.7.5 calls UpToDate (`model-proof.json`).
struct SealedTests {
    private let file: JSON, suite: JSON

    init() throws {
        file = try JSON(fixture("e2ee-v4"))
        suite = try #require(file["suite"])
    }

    private func bytes(_ path: String) throws -> Data { try #require(suite.at(path)?.text.flatMap { Data(hex: $0) }, "\(path)") }

    /// What the model's side does: its signing seed in its other form, and the same lock from the inside.
    private func opened(_ hex: String, _ label: Data) throws -> (frame: Data, secret: Data) {
        let seed = try bytes("model_private_key_hex"), blob = try #require(Data(hex: hex))
        let key = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: Data(SHA512.hash(data: seed)).prefix(32))
        let shared = try key.sharedSecretFromKeyAgreement(with: .init(rawRepresentation: blob.prefix(32))).withUnsafeBytes { Data($0) }
        return (try XChaCha.open(Data(blob.dropFirst(56)), key: Sealed.derive(shared, salt: Data(), info: Data("ed25519_encryption".utf8)), nonce: Data(blob.dropFirst(32).prefix(24)), aad: label), shared)
    }

    @Test func theSizesAreTheirs() throws {
        for row in try #require(file["padme_cases"]?.list) {
            let size = try #require(row["input"]?.whole)
            #expect(Sealed.padded(size, block: 256) == row["req_padded"]?.whole && Sealed.padded(size, block: 64) == row["resp_padded"]?.whole, "\(size)")
        }
    }

    @Test(arguments: ["request", "stream_request"]) func theirQuestionOpensWithOurKeysAndLabels(name: String) throws {
        let isStream = suite.at("\(name).stream")?.flag == true, reply = try bytes("canonical_reply_public_key_hex"), model = try #require(suite["model"]?.text)
        let label = Sealed.requestLabel(reply, model: model, isStream: isStream)
        #expect(label == (try bytes("\(name).aad_hex")))
        let (frame, secret) = try opened(try #require(suite.at("\(name).ciphertext_hex")?.text), label)
        #expect(secret == (try bytes("\(name).shared_secret_hex")) && frame.first == 4 && frame.count == 256)
    }

    @Test func ourQuestionOpensOnTheirSide() throws {
        let body = Data(#"{"model":"m","stream":true,"messages":[]}"#.utf8), key = try bytes("model_public_key_hex")
        let question = try Sealed.lock(body, to: key, model: "m", isStream: true), reply = try #require(Data(hex: question.replyKey))
        let (frame, secret) = try opened(question.locked, Sealed.requestLabel(reply, model: "m", isStream: true))
        #expect(secret == question.secret && Data(frame.dropFirst(29).prefix(body.count)) == body && Data(frame[9..<25]) == question.nonce && frame.dropFirst(29 + body.count).allSatisfy { $0 == 0 })
        #expect(try Sealed.lock(body, to: key, model: "m", isStream: true).locked != question.locked)
        #expect(throws: Sealed.Problem.self) { _ = try opened(question.locked, Sealed.requestLabel(reply, model: "other", isStream: true)) }
        for bad in [Data(count: 32), Data([1]) + Data(count: 31), Data(count: 31)] { #expect(throws: Sealed.Problem.badKey) { _ = try Sealed.lock(body, to: bad, model: "m", isStream: true) } }
    }

    private func question(_ name: String, isStream: Bool) throws -> Sealed.Question {
        Sealed.Question(locked: "", replyKey: "", secret: try bytes("\(name).shared_secret_hex"), nonce: try bytes("request_nonce_hex"), reply: try bytes("canonical_reply_public_key_hex"), isStream: isStream)
    }

    @Test func theirAnswersOpenInOrderAndInNoOther() throws {
        var whole = Sealed.Opener(try question("request", isStream: false))
        #expect(try JSON(whole.open(#require(suite.at("json_response.ciphertext_hex")?.text), .whole)) == suite.at("json_response.plaintext"))

        let events = try #require(suite.at("sse.events")?.list).map { try #require($0["ciphertext_hex"]?.text) }, end = try #require(suite.at("sse.end.ciphertext_hex")?.text), stream = try question("stream_request", isStream: true)
        var opener = Sealed.Opener(stream)
        for (index, event) in events.enumerated() { #expect(try JSON(opener.open(event, .event)) == suite.at("sse.events.\(index).plaintext")) }
        #expect(try JSON(opener.open(end, .end)) == ["chunk_count": 2])
        var abort = Sealed.Opener(stream)
        _ = try abort.open(events[0], .event)
        #expect(try JSON(abort.open(#require(suite.at("sse.abort.ciphertext_hex")?.text), .abort))["chunk_count"] == 1)

        // Swapped, repeated, cut short, called something else, or changed by one bit.
        var swapped = Sealed.Opener(stream), twice = Sealed.Opener(stream), short = Sealed.Opener(stream), other = Sealed.Opener(stream), bent = Sealed.Opener(stream)
        #expect(throws: Sealed.Problem.broken) { _ = try swapped.open(events[1], .event) }
        _ = try twice.open(events[0], .event)
        #expect(throws: Sealed.Problem.broken) { _ = try twice.open(events[0], .event) }
        #expect(throws: Sealed.Problem.broken) { _ = try short.open(end, .end) }
        #expect(throws: Sealed.Problem.broken) { _ = try other.open(events[0], .end) }
        #expect(throws: Sealed.Problem.broken) { _ = try bent.open(String(events[0].dropLast()) + (events[0].last == "0" ? "1" : "0"), .event) }
    }

    // MARK: The machine's proof

    /// Two machines of NEAR's, one for each model, and the list that came with the app.
    struct Proof {
        let machines: [(model: String, nonce: Data, report: JSON)], papers: [String: IntelPapers], now: Date, list: NearList

        static func listed() throws -> (Data, Data) {
            func file(_ name: String) throws -> Data { try Data(contentsOf: try #require(Bundle.main.url(forResource: name, withExtension: nil))) }
            return (try file("golden-measurements.json"), try file("golden-measurements.json.sigstore.json"))
        }

        init() throws {
            let file = try JSON(fixture("model-proof"))
            guard case .object(let all)? = file["collateral"] else { throw JSON.Malformed() }
            papers = all.mapValues { row in
                func text(_ name: String) -> String { row[name]?.text ?? "" }
                return IntelPapers(tcb: text("tcb"), tcbChain: text("tcbChain"), qe: text("qe"), qeChain: text("qeChain"), pckCRL: Data(base64Encoded: text("pckCRL")) ?? Data(), pckCRLChain: text("pckCRLChain"), rootCRL: Data(base64Encoded: text("rootCRL")) ?? Data())
            }
            machines = (file["proofs"]?.list ?? []).flatMap { row in (row["machines"]?.list ?? []).map { (row["model"]?.text ?? "", Data(hex: row["nonce"]?.text ?? "") ?? Data(), $0) } }
            now = file["at"]?.moment ?? .distantPast
            let (text, signature) = try Self.listed()
            list = try NearList(text, signature: signature)
        }

        func key(_ index: Int = 0, _ report: JSON? = nil, nonce: Data? = nil, model: String? = nil, papers own: IntelPapers? = nil, list other: NearList? = nil, now time: Date? = nil) throws -> Data {
            let machine = machines[index], family = HardwareProof.family(of: Data(hex: machine.report["intel_quote"]?.text ?? "") ?? Data()) ?? ""
            return try HardwareProof.modelKey(report ?? machine.report, model: model ?? machine.model, nonce: nonce ?? machine.nonce, papers: own ?? papers[family]!, list: other ?? list, now: time ?? now)
        }
    }

    @Test func realProofsHold() throws {
        let proof = try Proof()
        #expect(proof.machines.map(\.model) == NearDoor.Model.all.map(\.name) && proof.papers.count == 2)
        for index in proof.machines.indices { #expect(try proof.key(index).hex == proof.machines[index].report["signing_public_key"]?.text) }
    }

    @Test func anythingElseDoesNot() throws {
        let proof = try Proof(), report = proof.machines[0].report, quote = try #require(report["intel_quote"]?.text), papers = try #require(proof.papers["90c06f000000"])
        func fails(_ report: JSON? = nil, nonce: Data? = nil, model: String? = nil, papers: IntelPapers? = nil, now: Date? = nil) -> Bool {
            (try? proof.key(0, report, nonce: nonce, model: model, papers: papers, now: now)) == nil
        }
        #expect(fails(nonce: Data(count: 32)) && fails(model: "another/model") && fails(model: proof.machines[1].model))
        #expect(fails(report.setting(["signing_public_key"], to: .string(String(repeating: "a", count: 64))).setting(["signing_address"], to: .string(String(repeating: "a", count: 64)))))
        // An old proof shown again, with the new number written over the old one everywhere but in what the chip signed.
        let fresh = Data(repeating: 7, count: 32), old = report.setting(["request_nonce"], to: .string(fresh.hex)).setting(["compose_manager_attestation", "nonce"], to: .string(fresh.hex))
        #expect(throws: HardwareProof.Problem.notOurs("key")) { _ = try proof.key(0, old, nonce: fresh) }
        // The key every machine shares, which NEAR gives out when nobody asks for the other kind.
        #expect(fails(report.setting(["key_mode"], to: nil)))
        #expect(fails(now: proof.now.addingTimeInterval(60 * 86_400)) && fails(now: proof.now.addingTimeInterval(-400 * 86_400)), "Intel's papers are old by then, or not written yet")
        #expect(fails(report.setting(["dstack_attestation"], to: "")))
        // One bit anywhere in what is signed: header, registers, report data, signatures, the quoting enclave.
        for place in [2, 60, 200, 400, 600, 690, 800, 1000, 1100, 1250] {
            var bytes = try #require(Data(hex: quote))
            bytes[place] ^= 1
            #expect(fails(report.setting(["intel_quote"], to: .string(bytes.hex))), "byte \(place)")
        }
        #expect(fails(report.setting(["intel_quote"], to: .string(String(quote.prefix(3000))))) && fails(report.setting(["event_log"], to: [])))
        var bent = papers
        bent.tcb = bent.tcb.replacing("UpToDate", with: "OutOfDate")
        #expect(fails(papers: bent), "changed after Intel signed it")
        bent = papers
        bent.pckCRL[bent.pckCRL.count / 2] ^= 1
        #expect(fails(papers: bent))
        #expect(fails(papers: proof.papers["00a06d080000"]), "another chip's papers")
    }

    /// What runs on the machine is on NEAR's list, down to the file the model is started from.
    @Test func everythingThatRunsIsOnTheList() throws {
        let proof = try Proof(), report = proof.machines[0].report, diary = try #require(report["compose_manager_attestation"]?["actions"]?.list)
        func problem(_ report: JSON? = nil, _ list: NearList? = nil, now: Date? = nil) -> HardwareProof.Problem? {
            do { _ = try proof.key(0, report, list: list, now: now) } catch { return error as? HardwareProof.Problem }
            return nil
        }
        let place = ["compose_manager_attestation", "actions"]
        #expect(problem(report.setting(place, to: .array(diary.dropLast()))) == .notOurs("diary"), "a page torn out")
        #expect(problem(report.setting(place, to: .array(diary.reversed()))) == .notOurs("diary"))
        #expect(problem(report.setting(["compose_manager_attestation"], to: nil)) == .unreadable("files"))
        #expect(problem(report.setting(["compose_manager_attestation"], to: proof.machines[1].report["compose_manager_attestation"])) != nil, "another machine's diary")
        #expect(problem(report.setting(["info", "tcb_info", "app_compose"], to: "{}")) == .notOurs("configuration"))

        // The same machine against a list that lacks one thing, has taken it back, or doesn't count it yet.
        let full = try JSON(Proof.listed().0), file = "41e6a743c1632eed", day = "2026-12-19T00:00:00Z"
        func changed(_ group: String, _ name: (String) -> Bool, _ change: (JSON) -> JSON?) throws -> NearList {
            guard case .object(var rows)? = full[group], let key = rows.keys.first(where: name) else { throw JSON.Malformed() }
            rows[key] = change(rows[key]!)
            return try .unsigned(full.setting([group], to: .object(rows)))
        }
        #expect(problem(nil, try .unsigned(full)) == nil)
        for change: (JSON) -> JSON? in [{ _ in nil }, { $0.setting(["revoked_at"], to: .string(day)) }, { $0.setting(["valid_from"], to: "2027-01-01T00:00:00Z") }, { $0.setting(["path"], to: "prod/other.yaml") }] {
            #expect(problem(nil, try changed("compose_files", { $0.hasPrefix(file) }, change)) == .notOurs("files"))
        }
        #expect(problem(nil, try changed("compose_files", { $0.hasPrefix(file) }) { $0.setting(["revoked_at"], to: "2027-01-01T00:00:00Z") }) == nil, "still good until then")
        #expect(problem(nil, try changed("os_images", { $0.hasPrefix("3bb7d262") }) { $0.setting(["revoked_at"], to: .string(day)) }) == .notOurs("system"))
        #expect(problem(nil, try changed("os_images", { $0.hasPrefix("3bb7d262") }) { $0.setting(["kind"], to: "cloud_api") }) == .notOurs("system"))
        #expect(problem(nil, try changed("images", { $0 == "nearaidev/compose-manager" }) { _ in nil }) == .notOurs("programs"))
        #expect(problem(nil, try changed("images", { $0 == "certbot/dns-cloudflare" }) { _ in nil }) == .notOurs("programs"), "also one that only starts with the machine")
        #expect(problem(nil, try .unsigned(full.setting(["keys", "accepted_mr_kms"], to: ["00"]))) == .notOurs("key service"))
        #expect(problem(nil, try .unsigned(full.setting(["keys", "app_ids", "inference"], to: "00"))) == .notOurs("application"))
    }

    @Test func nobodyButNearCanWriteTheList() throws {
        let (text, signature) = try Proof.listed(), list = try NearList(text, signature: signature), bundle = try JSON(signature)
        #expect(list.published > Date(iso: "2026-12-19T00:00:00Z")! && list.app == "2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b" && list.keyServices.count == 2)
        func fails(_ path: [String], _ value: JSON) -> Bool { (try? NearList(text, signature: bundle.setting(path, to: value).data)) == nil }
        var changed = text
        changed[changed.count / 2] ^= 1
        #expect(throws: NearList.Problem.notSigned("entry")) { _ = try NearList(changed, signature: signature) }

        // Every part of the signature, changed by one bit or put in another's place.
        let row = try #require(bundle.at("verificationMaterial.tlogEntries")?.list?.first)
        func entry(_ path: [String], _ value: JSON) -> Bool { fails(["verificationMaterial", "tlogEntries"], [row.setting(path, to: value)]) }
        func bent(_ value: JSON?, at place: Int) throws -> JSON {
            var bytes = try #require(value?.text.flatMap { Data(base64Encoded: $0) })
            bytes[place < 0 ? bytes.count + place : place] ^= 1
            return .string(bytes.base64EncodedString())
        }
        let certificate = bundle.at("verificationMaterial.certificate.rawBytes")
        for place in [100, 400, 900, -5] { #expect(try fails(["verificationMaterial", "certificate", "rawBytes"], bent(certificate, at: place)), "\(place)") }
        #expect(try fails(["messageSignature", "signature"], bent(bundle.at("messageSignature.signature"), at: 20)))
        #expect(entry(["integratedTime"], "1797718142") && entry(["logIndex"], "1"))
        #expect(try entry(["canonicalizedBody"], bent(row["canonicalizedBody"], at: 200)))
        #expect(try entry(["inclusionPromise", "signedEntryTimestamp"], bent(row.at("inclusionPromise.signedEntryTimestamp"), at: 20)))
        #expect(fails(["verificationMaterial", "tlogEntries"], []))
    }

    /// Anybody may write into Sigstore's log, with a certificate of his own making. So it has to be one that Sigstore's authority made out to this very
    /// workflow, and not to another one of NEAR's.
    @Test func onlyThatWorkflowsCertificateCounts() throws {
        let own = try #require(JSON(Proof.listed().1).at("verificationMaterial.certificate.rawBytes")?.text.flatMap { Data(base64Encoded: $0) })
        #expect(try NearList.Run(own).until > NearList.Run(own).from)
        for place in [60, 300, 700, own.count - 3] {
            var bent = own
            bent[place] ^= 1
            #expect(throws: (any Error).self, "\(place)") { _ = try NearList.Run(bent) }
        }
        var bent = own
        bent[own.count - 3] ^= 1
        #expect(throws: NearList.Problem.notSigned("certificate")) { _ = try NearList.Run(bent) }
        let other = try #require(JSON(fixture("near-receipts"))["other_workflow"]?.text.flatMap { Data(base64Encoded: $0) })
        #expect(throws: NearList.Problem.notSigned("name")) { _ = try NearList.Run(other) }
    }

    /// NEAR's own examples for a key that lives in one process, and for the receipt a model signs (inference-sdk, test-fixtures).
    @Test func theirKeysAndReceiptsAreReadTheirWay() throws {
        let file = try JSON(fixture("near-receipts"))
        for row in try #require(file["keys"]?.list) {
            let key = try #require(row["public_key"]?.text.flatMap { Data(hex: $0) })
            #expect(HardwareProof.binding(key, row["model"]?.text ?? "").hex == row["report_data"]?.text?.prefix(64).description)
        }
        func hash(_ name: String) -> String { Data(SHA256.hash(data: Data((file[name]?.text ?? "").utf8))).hex }
        let text = "canonical-model:\(hash("request")):\(hash("response"))"
        let rows = try #require(file["signatures"]?.list), key = try #require(rows[0].at("signer.signingAddress")?.text.flatMap { Data(hex: $0) })
        func receipt(_ row: JSON) -> JSON {
            ["signature_kind": row["kind"]!, "signing_algo": "ed25519", "signing_address": row.at("signer.signingAddress")!, "text": row["signedText"]!, "signature": row["signature"]!]
        }
        let good = receipt(rows[1])
        #expect(good["text"]?.text == text && NearDoor.isGood(good, for: text, by: key))
        #expect(!NearDoor.isGood(receipt(rows[0]), for: text, by: key), "NEAR's gateway signed that one, and not the model")
        #expect(!NearDoor.isGood(good, for: text + "0", by: key) && !NearDoor.isGood(good, for: text, by: Data(count: 32)))
        #expect(!NearDoor.isGood(good.setting(["text"], to: "x"), for: text, by: key) && !NearDoor.isGood(good.setting(["signature"], to: rows[0]["signature"]), for: text, by: key))
    }
}
