import Foundation
import Testing
@testable import Ryme

/// One real transaction or more per chain, asked of the real services. Off unless asked for, like `LiveTests`:
///
///   TEST_RUNNER_RYME_LIVE=1 xcodebuild test ... -only-testing:RymeTests/ChainLiveTests
///
/// With TEST_RUNNER_RYME_RECORD=<folder> every answer is also written down, which is where `Fixtures/chains` comes from.
@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1"))
struct ChainLiveTests {
    static let samples: [(name: String, chain: Chain, hash: String)] = [
        ("eth-swap", .eth, "0x07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e"), ("eth-native-swap", .eth, "0x3e247947141e89d17dcd81de169b4ce981d16b1184c3b7e3a0bb9b888e634d68"),
        ("eth-plain", .eth, "0x84cef2c943885362c54a668e849d04a6952ad1c75db2bf620e3b85a3155bfa83"), ("eth-failed", .eth, "0x6714fd76db7e013037c83c000c77c8c8c58b72992ab1003f0803a5abf4aac43b"),
        ("eth-send", .eth, "0x94049b0195328ab50ac7b6f0795fde41b605e3bcbaf52c1ae1d017fd20172880"), ("eth-approve", .eth, "0xe08650f4edbb7499e8a5c345c350f34b3724f95ea060e1f5710a9fa85aed3bab"),
        ("base-swap", .base, "0x2a6f3a00d20ff827fbaaf9b737eb8e91036423a1615f9a77f541dc54a4929275"), ("base-failed", .base, "0x81ec52a16fc03593db0f6a55bd3ad0d88ce9b7b5e38e0163f142f6363fd52717"),
        ("arb-swap", .arb, "0x4b165558c210d3e632950220cd6fc2e0cc9030581d55a9ee79b55e6dce97e234"), ("arb-native-swap", .arb, "0xdef2e803d2ab7d1e2900fbf6161ea6abfd6e2b7a444d9af606471c7d5a2f06cb"),
        ("op-swap", .op, "0x44ece3bb83d6e465c104889948dc1a3509fb2ff2dbebb5aa88e356bb7f6a4e96"), ("op-failed", .op, "0x15076ab0e12893801569648cc27a24786e819896908fff4122fa66000e098a83"),
        ("pol-swap", .pol, "0x7c46d33445174ac3cf2ab9e9d93f6048d3e0ea34d109636952e5a31a190add5b"), ("pol-send", .pol, "0xd9c7a48b6a0c82c047492e3fa8e48981965fbd3eb0917fbed9f8e421d118f7e3"),
        ("avax-swap", .avax, "0x04768c0366ceed17fe2a8ef3131b24ada5c22d00c9832a9cd36302e66e39ce1c"), ("avax-failed", .avax, "0x1d51cca7479bf00c88b914fbd1b82ceda59b470b9fdd934f6f37c158c8c9603a"),
        ("bsc-swap", .bsc, "0xf3ed077dc253240862c97437726e98984b53bc0de200b3949ef19c11d048b381"), ("bsc-plain", .bsc, "0x2c947c1e6235cee680eb0445830774959afefcdc609f101fbbc5dca98a1e5277"),
        ("sol-swap", .sol, "3pDzUKsQ1WgZwNmH6meNsZGR8k65BWvMgH8Jh7xUJHhCxcQh1bRwYcemcxgpDrnYcYTAvNcT5bFQkwuxz3RWspk9"), ("sol-pump", .sol, "5XoCadoL86ERjadJUriNtKs8XXUYKNuVNEdNgzjgdHZoD1MZ8o9WNRzHUwS5eSZhxteDDYbKF8fbFVx7GSZoLZbv"),
        ("sol-failed", .sol, "3tpvKpPd3MpnvEEDefvLki7WuhK3ZFPtDJikRnEKaouXLkHERpCq1DCeB5bPFvBSyoBzdCkieXHSCXuMgtpAyC3S"),
        ("near-intents", .near, "Aorhm6evzvqmh4AGQaX6AuaJSyFuiVP5TVeT34AX1Fun"),
        ("btc", .btc, "b444f27967ec94929b5097a334a61e33f2637f115fc480174b93ce1d06c2ed23"), ("ltc", .ltc, "56fc991ec58461e4cbdf23120200dc5bcc14de611dcc794870bd545a503b49fb"),
        ("doge", .doge, "c6e151ca49de894321d4c8f8ebe37122de40085302ced253eda21610347c4869"), ("bch", .bch, "f8fb999a1d00c0eb4af365075e5ea6e54a86f5187b2259fea5eb8f224d0e92d2"),
        ("zec-open", .zec, "416b504f3a58c87638ab49bc6d202ab37338c13ff2bbb8a9eddf7aa2f9fdac7a"), ("zec-hidden", .zec, "07ce28d0dd177adef365838559972866c4b481fbf75b3717aa09fe13bcba7bf4"),
        ("zec-half", .zec, "f257bf9b2f52fe8ce40c6b463a187ae503e645d0ba9b59db8cc77b54ffbbf5a9"), ("cardano", .cardano, "305fcf427d4ec7d5cf5970039b876486fd9e2b85a2bf3415d1870d681b05c901"),
        ("tron-usdt", .tron, "35cc53dc081614f45493ae590675a14422ec4d00346c43b05a08aa1b2814732b"), ("tron-plain", .tron, "e92c7763794db20e9f83f835c22932295bc84d66786d06e5dc5bb74954ff5304"),
        ("tron-failed", .tron, "65150d5ce3c4c11dce898d5a7f8d6ecf557ab1ed05fdfdcbde1069a604bc1c32"), ("xrp-payment", .xrp, "76DA8A4E0A74A5A25F49E7699B037B09176C619D80F12708F2B281E326A959E8"),
        ("xrp-offer", .xrp, "0986884DC81F028A4B9416FF882DD55D352EC3B8DA58B68B326CE0D0DDF7FCF7"), ("ton-swap", .ton, "d2294f4a0fcc7d04b64a94502d192a90a5d1c581b5ec92102f3427c368f58069"),
        ("stellar-path", .stellar, "3d198d042dae33f8c6b94c54a369fe59ea4d6c29a4a993201698d26f962820c6"), ("stellar-payment", .stellar, "bdcf5dd1a2b1d35d18442c35397c46d3bb965a7fe01958b4c40aa13bc7171d53"),
        ("sui", .sui, "AVJyMi33NzawTsyvdBk3VQKf2AN6nRFUYNSHkKLBTebm"), ("sui-failed", .sui, "BxQ3udPtGRewK9oapBA6rALVXqmFCMcssnrNLm2gH3Bb"),
        ("aptos", .aptos, "0xc2bb40a9c52f584df9b32200bd3eb735f6909be1a8cd0ef9f47056fb4a2c44e0"),
        ("hyperliquid-order", .hyperliquid, "0x127b21e7f8c1183313f4044b5b21bd0201d300cd93c43705b643cd3ab7c4f21d"),
    ]

    @Test(arguments: samples.map(\.name)) func realTransactionsAreExplained(name: String) async throws {
        let sample = try #require(Self.samples.first { $0.name == name }), clock = ContinuousClock()
        let tape = Tape(), web = Web(http: tape.http(over: .reading))
        let start = clock.now
        let found = try await ChainScout(web: web).look(sample.hash, on: sample.chain)
        guard case .transaction(let story) = found else { Issue.record("\(name): an address"); return }
        print("LIVE \(name) \(start.duration(to: clock.now).milliseconds) ms | \(story.sentence) | \(story.line)")
        #expect(story.network.id == sample.chain.rawValue && !story.sentence.isEmpty && story.date != nil)
        try tape.save(name)
    }
}

extension Duration {
    var milliseconds: Int { Int(components.seconds) * 1000 + Int(components.attoseconds / 1_000_000_000_000_000) }
}

extension ChainStory {
    /// Everything but the sentence on one line, for reading a run.
    var line: String {
        let moves = changes.map { "\($0.ownerName ?? $0.owner.shortAddress) \($0.amount > 0 ? "+" : "")\($0.amount.rounded(6, .plain)) \($0.symbol)\($0.coin == nil ? "" : "*") $\($0.worth.map { "\($0)" } ?? "?")" }
        return "\(status) fee \(fee.map { "\($0.rounded(8, .plain))" } ?? "?") \(feeSymbol ?? "") \(method ?? "-") \(contractName ?? "-") [\(moves.joined(separator: "; "))] +\(more) \(unknowns)"
    }
}

/// Writes down what the real services answered, so the same questions can be asked again without them.
final class Tape: @unchecked Sendable {
    private let lock = NSLock()
    private var rows: [String: JSON] = [:]

    static func key(_ request: URLRequest) -> String { "\(request.url!.absoluteString) \(String(decoding: request.httpBody ?? Data(), as: UTF8.self))" }

    func http(over real: HTTP) -> HTTP {
        HTTP { [self] request in
            let (data, status) = try await real.send(request)
            let text = JSON.string(String(decoding: data, as: UTF8.self))
            lock.withLock { rows[Self.key(request)] = ["status": .number(String(status)), "body": text] }
            return (data, status)
        }
    }

    func save(_ name: String) throws {
        guard let folder = ProcessInfo.processInfo.environment["RYME_RECORD"] else { return }
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try lock.withLock { JSON.object(rows).data }.write(to: URL(filePath: folder).appending(path: name + ".json"))
    }

    /// Answers from a recording. Anything that was not asked back then gets no answer.
    static func replay(_ name: String) throws -> HTTP {
        guard case .object(let rows) = try JSON(fixture(name)) else { throw JSON.Malformed() }
        return HTTP { request in
            guard let row = rows[key(request)], let status = row["status"]?.units, let body = row["body"]?.text else { throw HTTP.NoAnswer() }
            return (Data(body.utf8), Int(status))
        }
    }
}

/// Addresses of well-known holders, one per chain that anybody can look at.
@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1"))
struct PlaceLiveTests {
    static let samples: [(name: String, chain: Chain?, address: String)] = [
        ("evm", nil, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"), ("base", .base, "0xdDF7c8BDAF2ddF5e23A5b1ee3B4F14a1c6Eec13f"), ("avax", .avax, "0x3c40F4dE7a5E4f6a3e1C5D5DFF22Fc7d1e0B1C74"),
        ("sol", nil, "GFcKZzmYtJmNzQBzxCDxkVfDJYvzVaUoyZ1fTZe4UNPj"), ("near", nil, "root.near"), ("btc", nil, "bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772"),
        ("ltc", nil, "ltc1qq"), ("doge", nil, "D9V4g3kff9Tye6CPsAQkYJJyGpqVYqmtPm"), ("bch", nil, "bitcoincash:qrg53qfw83llyxgjw9haavay3"), ("zec", nil, "t1SzbuFRuPa5upV6c9ZgKb9V7fxn2b8NAKg"),
        ("tron", nil, "TBFmrL1qTerJJzY6LCk1cMGzL7NoDfF5Wk"), ("xrp", nil, "rsnXj9"), ("ton", nil, "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"), ("stellar", nil, "GDEIUA"),
        ("cardano", nil, "addr1q85m2c3neffh4d4np9hgsm622naa97ujkjem75"), ("sui", .sui, "0x34729f8dd6d4e9bf5243b327c6462552a2d092808c537b9bbae7ee1a0e080a39"),
        ("aptos", .aptos, "0x50ead22afd6ffd9769e3b3d6e0e64a2a350d68e8b102c4e72e33d0b8cfdfdb06"), ("hyperliquid", .hyperliquid, "0xdd3546c1b55359adbf0f7626b5dfa0b6733e9244"),
    ]

    /// Some of the addresses come out of a transaction, so nobody has to type a long one.
    private func full(_ sample: (name: String, chain: Chain?, address: String), _ web: Web) async throws -> String {
        let from: [String: (Chain, String)] = ["base": (.base, "base-swap"), "avax": (.avax, "avax-swap"), "sol": (.sol, "sol-swap"), "ltc": (.ltc, "ltc"), "bch": (.bch, "bch"), "xrp": (.xrp, "xrp-payment"), "stellar": (.stellar, "stellar-payment"), "cardano": (.cardano, "cardano")]
        guard let (chain, name) = from[sample.name], let row = ChainLiveTests.samples.first(where: { $0.name == name }),
              case .transaction(let story) = try await ChainScout(web: web).look(row.hash, on: chain) else { return sample.address }
        return story.changes[0].owner
    }

    @Test(arguments: samples.map(\.name)) func addressesAreRead(name: String) async throws {
        let sample = try #require(Self.samples.first { $0.name == name }), clock = ContinuousClock()
        let tape = Tape(), web = Web(http: tape.http(over: .reading)), address = try await full(sample, web)
        let start = clock.now
        guard case .address(let story) = try await ChainScout(web: web).look(address, on: sample.chain) else { Issue.record("\(name): not an address"); return }
        let held = story.holdings.map { "\($0.amount.rounded(4, .plain)) \($0.symbol) $\($0.worth.map { "\($0)" } ?? "?")" }.joined(separator: "; ")
        print("LIVE place \(name) \(start.duration(to: clock.now).milliseconds) ms | \(story.network.name) \(story.name ?? "-") | \(held) +\(story.more)/\(story.unpriced) also \(story.alsoOn.map(\.name)) contract \(story.isContract.map { "\($0)" } ?? "?") unused \(story.isUnused) | \(story.recent.map(\.sentence)) | \(story.warnings)")
        #expect(!story.holdings.isEmpty || !story.recent.isEmpty || story.isUnused)
        try tape.save("place-" + name)
    }
}
