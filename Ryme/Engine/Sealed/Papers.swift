import Foundation

/// What a machine's proof is held against: Intel's word on its chips, and NEAR's list of what may run. Both come straight from whoever signed them
/// and are looked up again once a day. Nothing on the way has to be trusted, because every part carries a signature that is checked here.
actor Papers {
    static let shared = Papers()
    private static let day: TimeInterval = 86_400

    private let wire: Wire, folder: URL, now: @Sendable () -> Date
    private var intel: [String: Kept] = [:]
    private var list: NearList?
    /// When a newer list was last looked for, and when that brought one.
    private var asked = Date.distantPast
    private var asking: Task<Void, Never>?

    private struct Kept: Codable { let papers: IntelPapers, read: Date }

    init(wire: Wire = .papers, folder: URL = .cachesDirectory.appending(path: "papers"), now: @escaping @Sendable () -> Date = { Date() }) {
        (self.wire, self.folder, self.now) = (wire, folder, now)
    }

    // MARK: Judging

    /// The keys of the machines whose proof holds, for this model and this very nonce. Throws only when there was nothing to judge them by.
    func keys(in reports: [JSON], model: String, nonce: Data) async throws -> [Data] {
        guard var list = nearList() else { return [] }
        while true {
            var keys: [Data] = [], isUnknown = false, silence: (any Error)?
            for report in reports {
                guard let family = report["intel_quote"]?.text.flatMap({ Data(hex: $0) }).flatMap(HardwareProof.family) else { continue }
                do {
                    let key = try HardwareProof.modelKey(report, model: model, nonce: nonce, papers: try await papers(for: family), list: list, now: now())
                    if !keys.contains(key) { keys.append(key) }
                } catch HardwareProof.Problem.notOurs { isUnknown = true } catch let problem as HTTP.NoAnswer { silence = problem } catch {}
            }
            if !keys.isEmpty { return keys }
            if let silence { throw silence }
            // NEAR may have put something new on its list since this phone read it.
            let old = list.published
            guard isUnknown else { return [] }
            await lookForNewer(after: 600)
            guard let newer = self.list, newer.published > old else { return [] }
            list = newer
        }
    }

    // MARK: Intel

    private func papers(for family: String) async throws -> IntelPapers {
        let file = folder.appending(path: "intel-\(family).json")
        let old = intel[family] ?? (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
        if let old, abs(now().timeIntervalSince(old.read)) < Self.day { intel[family] = old; return old.papers }
        do {
            let fresh = Kept(papers: try await Self.fetch(family, wire), read: now())
            intel[family] = fresh
            try? JSONEncoder().encode(fresh).savePrivately(to: file)
            return fresh.papers
        } catch {
            // Yesterday's are good until the day Intel wrote on them.
            guard let old else { throw error }
            return old.papers
        }
    }

    private static func fetch(_ family: String, _ wire: Wire) async throws -> IntelPapers {
        let service = "https://api.trustedservices.intel.com"
        @Sendable func read(_ address: String, _ chain: String = "") async throws -> (Data, String) {
            let answer = try await wire.open(URLRequest(url: URL(string: address)!, timeoutInterval: 10))
            guard answer.status == 200 else { throw HTTP.NoAnswer() }
            return (try await answer.whole(), answer.headers[chain]?.removingPercentEncoding ?? "")
        }
        async let tcb = read(service + "/tdx/certification/v4/tcb?fmspc=\(family)", "tcb-info-issuer-chain"), qe = read(service + "/tdx/certification/v4/qe/identity", "sgx-enclave-identity-issuer-chain")
        async let pck = read(service + "/sgx/certification/v4/pckcrl?ca=platform&encoding=der", "sgx-pck-crl-issuer-chain"), root = read("https://certificates.trustedservices.intel.com/IntelSGXRootCA.der")
        return try await IntelPapers(
            tcb: String(decoding: tcb.0, as: UTF8.self), tcbChain: tcb.1, qe: String(decoding: qe.0, as: UTF8.self), qeChain: qe.1, pckCRL: pck.0, pckCRLChain: pck.1, rootCRL: root.0
        )
    }

    // MARK: NEAR

    private static let names = ["golden-measurements.json", "golden-measurements.json.sigstore.json"]

    /// The newest list this phone has: the one that came with the app, or one it has found since. It looks for the next one by the way.
    private func nearList() -> NearList? {
        if list == nil {
            let kept = [Self.names.map { folder.appending(path: $0) }, Self.names.map { Bundle.main.url(forResource: $0, withExtension: nil) ?? folder }]
            list = kept.compactMap { place in try? NearList(Data(contentsOf: place[0]), signature: Data(contentsOf: place[1])) }.max { $0.published < $1.published }
        }
        Task { await lookForNewer(after: Self.day) }
        return list
    }

    private func lookForNewer(after wait: TimeInterval) async {
        if let asking { return await asking.value }
        guard abs(now().timeIntervalSince(asked)) >= wait else { return }
        asked = now()
        let task = Task {
            let place = "https://github.com/nearai/golden-measurements/releases/latest/download/"
            async let first = read(place + Self.names[0]), second = read(place + Self.names[1])
            // A list never takes the place of a newer one, so nobody can bring back what NEAR has struck off.
            guard let (text, signature) = try? await (first, second), let found = try? NearList(text, signature: signature), list.map({ $0.published < found.published }) ?? true else { return }
            list = found
            for (name, data) in zip(Self.names, [text, signature]) { try? data.savePrivately(to: folder.appending(path: name)) }
        }
        asking = task
        await task.value
        asking = nil
    }

    private func read(_ address: String) async throws -> Data {
        let answer = try await wire.open(URLRequest(url: URL(string: address)!, timeoutInterval: 15))
        guard answer.status == 200 else { throw HTTP.NoAnswer() }
        return try await answer.whole()
    }
}

extension Wire {
    /// For what Intel and GitHub publish. GitHub hands files out from two hosts of its own.
    static let papers = Wire(.ephemeral, leadsTo: ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"], cap: 4_000_000)
}
