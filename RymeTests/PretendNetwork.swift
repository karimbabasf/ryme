import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

/// Something a test can hold open.
actor Gate {
    private var isOpen = false, hasArrival = false
    private var held: [CheckedContinuation<Void, Never>] = [], watching: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        hasArrival = true
        watching.forEach { $0.resume() }
        watching = []
        if !isOpen { await withCheckedContinuation { held.append($0) } }
    }

    func arrival() async { if !hasArrival { await withCheckedContinuation { watching.append($0) } } }

    func open() {
        isOpen = true
        held.forEach { $0.resume() }
        held = []
    }
}

/// 1Click, NEAR and Hyperliquid in memory, answering in the shapes the real ones were recorded in. It signs its quotes
/// with a key of its own, checks our signature before it moves anything, and lets a transfer run once.
final class PretendNetwork: @unchecked Sendable {
    enum Submit { case accepted, acceptedButSilent, lost, refused }

    struct Asset { let symbol: String, chain: String, decimals: Int, price: Double?, contract: String? }

    static let usdcNear = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1"
    static let usdcBase = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near"
    static let eth = "nep141:eth.omft.near"
    static let near = "nep141:wrap.near"

    /// The memo every deposit that needs one gets.
    static let memo = "1234567890"

    private let lock = NSRecursiveLock()
    let venue = SigningKey()
    var now = Date(timeIntervalSince1970: 1_797_665_415)
    /// How long each look at a move waited for the next one.
    private(set) var pauses: [TimeInterval] = []
    /// What NEAR Intents has closed, as its status page writes it.
    var incidents: [JSON] = []

    // 1Click
    var assets: [String: Asset] = [
        usdcNear: Asset(symbol: "USDC", chain: "near", decimals: 6, price: 1, contract: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1"),
        usdcBase: Asset(symbol: "USDC", chain: "base", decimals: 6, price: 1, contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"),
        eth: Asset(symbol: "ETH", chain: "eth", decimals: 18, price: 2000, contract: nil),
        near: Asset(symbol: "wNEAR", chain: "near", decimals: 24, price: 2.5, contract: "wrap.near"),
        "nep141:btc.omft.near": Asset(symbol: "BTC", chain: "btc", decimals: 8, price: 100_000, contract: nil),
        "1cs_v1:btc:native:coin": Asset(symbol: "BTC", chain: "btc", decimals: 8, price: 100_000, contract: nil),
        "nep245:v2_1.omni.hot.tg:1100_111bzQBB5v7AhLyPMDwS8uJgQV24KaAPXtwyVWu2KXbbfQU6NXRCz": Asset(symbol: "XLM", chain: "stellar", decimals: 7, price: 0.12, contract: nil),
        "nep141:nbtc.bridge.near": Asset(symbol: "BTC", chain: "near", decimals: 8, price: 100_000, contract: "nbtc.bridge.near"),
    ]
    /// The share of its value every quote gives up.
    var loss = 0.002
    var leastDeposit: UInt128 = 150_000
    /// Nobody quotes fewer units than this.
    var leastSwap: UInt128 = 0
    /// Addresses the next deposits and approvals get, in order, instead of the one good one per network and a new one for each.
    var depositAddresses: [String] = []
    /// Forgets the memo an address needs.
    var memoIsMissing = false
    /// Changes an answer before it is signed, and after.
    var bend: (JSON) -> JSON = { $0 }
    var tamper: (JSON) -> JSON = { $0 }
    var refusal: String?
    var submit = Submit.accepted
    private(set) var quotes: [String: JSON] = [:]
    private(set) var submitted: [JSON] = []
    var statuses: [String: JSON] = [:]

    // NEAR
    var holdings: [String: UInt128] = [:]
    var usedNonces: Set<String> = []
    var salt = "252812b3"
    var validSalts: Set<String> = ["252812b3"]
    var height: UInt64 = 100_000_000
    var accounts: [String: UInt128] = ["root.near": 1]
    var keyNonce: UInt64 = 41
    var wrapped: UInt128 = 0
    var isRegistered = true
    /// What NEAR says about a transaction, or nil while it says nothing.
    var transaction: JSON?
    private(set) var broadcasts: [String] = []

    /// Hosts and 1Click routes that do not answer.
    var silent: Set<String> = []
    private(set) var requests: [URLRequest] = []
    var sent: [String] { lock.withLock { requests.map { $0.url!.lastPathComponent } } }

    /// TON addresses that need a memo.
    var exchanges: Set<String> = []
    /// Holds back the next answer of a route, already made, until the test lets it go.
    var slow: [String: Gate] = [:]
    var slowStatus: Gate? {
        get { slow["status"] }
        set { slow["status"] = newValue }
    }

    var http: HTTP {
        HTTP { [self] request in
            let (answer, gate) = try lock.withLock {
                (try answer(request), slow.removeValue(forKey: request.url!.lastPathComponent))
            }
            await gate?.wait()
            return answer
        }
    }

    /// Without a `book` it has no server, and nothing of its moves leaves it.
    func wallet(_ vault: Vault, folder: URL = .temporaryDirectory.appending(path: UUID().uuidString), fee: Fee? = nil, store: ActivityStore? = nil, book: BookPlace? = nil, bookPatience: Duration = .seconds(2)) -> Ryme.Wallet {
        let http = http, began = (moment: ContinuousClock.now, time: lock.withLock { now })
        // Its own clock runs with the one of this network.
        let clock: @Sendable () -> ContinuousClock.Instant = { [self] in began.moment + .seconds(lock.withLock { now }.timeIntervalSince(began.time)) }
        var parts = Ryme.Wallet.Parts(
            vault: vault, oneClick: OneClick(http: http, signingKey: venue.publicKey, now: { [self] in lock.withLock { now } }), ledger: Ledger(rpc: NearRPC(http: http)),
            markets: Hyperliquid(http: http), dollars: Kraken(http: http), web: Web(http: http), store: store ?? ActivityStore(file: folder.appending(path: "activity.json")), fee: fee,
            sheet: folder.appending(path: "balances.json"), pause: { [self] seconds in lock.withLock { now += 2; pauses.append(seconds) }; await Task.yield() },
            clock: clock, status: StatusPage(http: http, clock: clock)
        )
        (parts.server, parts.bookPatience) = (nil, bookPatience)
        if let book { (parts.server, parts.door) = (book.server, book.door) }
        return Ryme.Wallet(parts)
    }

    // MARK: What happens next

    /// 1Click finishes everything it was handed: the receiver is credited, or paid on another chain with a hash to show.
    func settle(payout: String? = "0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041") {
        // A request can be reading these right now.
        lock.lock()
        defer { lock.unlock() }
        for (address, quote) in quotes where statuses[address]?["status"] == "PROCESSING" {
            let request = quote["quoteRequest"]!, out = quote["quote"]!["amountOut"]!
            let isPaidOut = request["recipientType"] == "DESTINATION_CHAIN"
            if !isPaidOut { holdings[request["destinationAsset"]!.text!, default: 0] += out.units! }
            let hashes: JSON = isPaidOut && payout != nil ? [["hash": .string(payout!), "explorerUrl": ""]] : []
            report(address, "SUCCESS", ["amountIn": quote["quote"]!["amountIn"]!, "amountOut": out, "destinationChainTxHashes": hashes, "nearTxHashes": ["8Kx2mFmT4pQ7vYbN3cRzW6hJ9sLdE5gA1uXkTo2Wq9Z"]])
        }
    }

    func report(_ address: String, _ status: String, _ details: [String: JSON] = [:]) {
        lock.lock()
        defer { lock.unlock() }
        let empty: [String: JSON] = ["amountOut": .null, "depositedAmount": .null, "refundedAmount": "0", "destinationChainTxHashes": []]
        statuses[address] = ["status": .string(status), "updatedAt": .string(now.iso), "swapDetails": empty.merging(details) { $1 }.json]
    }

    // MARK: Answers

    private func answer(_ request: URLRequest) throws -> (Data, Int) {
        requests.append(request)
        let url = request.url!, route = url.lastPathComponent
        if silent.contains(url.host()!) || silent.contains(route) { throw HTTP.NoAnswer() }
        let body = try request.httpBody.map { try JSON($0) } ?? .null
        switch (url.host()!, route) {
        case ("1click.chaindefuser.com", "tokens"):
            return (JSON.array(assets.map { id, asset in
                ["assetId": .string(id), "symbol": .string(asset.symbol), "blockchain": .string(asset.chain), "decimals": .number(String(asset.decimals)),
                 "price": asset.price.map { .number(String($0)) } ?? 0, "contractAddress": asset.contract.map { .string($0) } ?? .null]
            }).data, 200)
        case ("1click.chaindefuser.com", "quote"): return quote(body)
        case ("1click.chaindefuser.com", "submit-intent"): return try take(body)
        case ("1click.chaindefuser.com", "status"):
            let asked = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!, address = asked.first { $0.name == "depositAddress" }!.value!
            // The real one does not find an address with a memo unless it is asked for with it.
            let memo = quotes[address]?["quote"]?["depositMemo"]?.text
            guard asked.first(where: { $0.name == "depositMemo" })?.value == memo, let status = statuses[address] else { return (no("Deposit address \(address) not found"), 404) }
            return (status.data, 200)
        case ("shield.chaindefuser.com", "status"): return ((["activeIncidents": .array(incidents), "recentlyResolved": []] as JSON).data, 200)
        case ("free.rpc.fastnear.com", _), ("near.drpc.org", _): return (near(body).data, 200)
        case ("api.hyperliquid.xyz", _): return (market(body).data, 200)
        // Under a name of its own, as Kraken does for USDTUSD.
        case ("api.kraken.com", "OHLC"):
            return (Data(#"{"error":[],"result":{"last":1797660000,"USDXZUSD":[[1797580000,"1.0000","1","1","1.0002","1","5",2],[1797660000,"1.0002","1","1","1.0010","1","5",2]]}}"#.utf8), 200)
        case ("tonapi.io", _):
            return ((["address": .string(route), "status": "active", "memo_required": exchanges.contains(route) ? true : false] as JSON).data, 200)
        default: throw HTTP.NoAnswer()
        }
    }

    private func no(_ words: String) -> Data { (["message": .string(words)] as JSON).data }

    private func quote(_ request: JSON) -> (Data, Int) {
        if let refusal { return (no(refusal), 400) }
        guard let from = assets[request["originAsset"]!.text!], let into = assets[request["destinationAsset"]!.text!] else { return (no("tokenIn is not valid"), 400) }
        let units = request["amount"]!.units!, isDeposit = request["depositType"] == "ORIGIN_CHAIN"
        if !isDeposit, units < leastSwap { return (no("Failed to get quote"), 400) }
        if isDeposit, units * 99 / 100 < leastDeposit { return (no("Amount is too low for bridge, try at least \(leastDeposit)"), 400) }
        let worth = Amount(units: units, decimals: from.decimals).value * (from.price ?? 1), fee = request["appFees"]?.list?.first?["fee"]?.double ?? 0
        let kept = worth * (1 - (isDeposit ? 0 : loss) - fee / 10_000)
        let out = isDeposit ? units : Amount(String(format: "%.10f", kept / (into.price ?? 1)), decimals: into.decimals)!.units
        let address = isDeposit
            ? (request["dry"] == true || depositAddresses.isEmpty ? NetworkTests.good.first { $0.0.rawValue == from.chain }!.1 : depositAddresses.removeFirst())
            : request["dry"] != true && !depositAddresses.isEmpty ? depositAddresses.removeFirst() : (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
        func dollars(_ value: Double, _ asset: Asset) -> JSON { .string(asset.price == nil ? "0" : String(format: "%.12f", value)) }
        var quote: [String: JSON] = [
            "amountIn": request["amount"]!, "amountInFormatted": "1", "amountInUsd": dollars(worth, from), "minAmountIn": request["amount"]!,
            "amountOut": .string(String(out)), "amountOutFormatted": "1", "amountOutUsd": dollars(kept, into),
            "minAmountOut": .string(String(out.part(UInt128(10_000 - Int(request["slippageTolerance"]!.double!)), of: 10_000))), "timeEstimate": 10,
        ]
        if request["dry"] != true {
            quote["depositAddress"] = .string(address)
            if request["depositMode"] == "MEMO", !memoIsMissing { quote["depositMemo"] = .string(Self.memo) }
            quote["deadline"] = .string((Date(iso: request["deadline"]!.text!)! + 3 * 86_400).iso)
        }
        // Half of a fee is 1Click's, so it says back the other half.
        let request = fee == 0 ? request : request.setting(["appFees"], to: [["recipient": request["appFees"]!.list![0]["recipient"]!, "fee": .number(String(Int((fee / 2).rounded(.up))))]])
        var answer = venue.sign(bend(["quoteRequest": request, "quote": quote.json, "timestamp": .string(now.iso), "correlationId": "test"]))
        // As the real one does: a Bitcoin deposit asked for by its old name is signed under its new one.
        if isDeposit, request["originAsset"] == "nep141:btc.omft.near" {
            answer = venue.sign(answer.setting(["quoteRequest", "originAsset"], to: "1cs_v1:btc:native:coin")).setting(["quoteRequest", "originAsset"], to: "nep141:btc.omft.near")
        }
        quotes[address] = answer
        if request["dry"] != true { report(address, "PENDING_DEPOSIT") }
        return (tamper(answer).data, 201)
    }

    /// What the real one checks, in its own words: the signature, one known receiver, its token, its amount, and funds.
    private func take(_ body: JSON) throws -> (Data, Int) {
        if submit == .lost { throw HTTP.NoAnswer() }
        if submit == .refused { return (no("Signed intent simulation failed"), 400) }
        let signed = body["signedData"]!, payload = signed["payload"]!.text!, intent = try JSON(Data(payload.utf8)), account = intent["signer_id"]!.text!
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(hex: account)!)
        let signature = Base58.decodeNoCheck(string: String(signed["signature"]!.text!.dropFirst(8)))!
        guard key.isValidSignature(signature, for: Data(payload.utf8)), signed["public_key"]!.text == WalletKey.text(key.rawRepresentation) else { return (no("Cannot parse signed intent"), 400) }
        guard case .object(let tokens)? = intent["intents"]?.list?.first?["tokens"], let (asset, amount) = tokens.first, tokens.count == 1,
              let address = intent["intents"]?.list?.first?["receiver_id"]?.text, let quote = quotes[address],
              quote["quoteRequest"]!["originAsset"]!.text == asset, quote["quote"]!["amountIn"] == amount else { return (no("Invalid signed intent format"), 400) }
        let nonce = intent["nonce"]!.text!, units = amount.units!
        guard !usedNonces.contains(nonce), Date(iso: intent["deadline"]!.text!)! > now, holdings[asset, default: 0] >= units else { return (no("Signed intent simulation failed"), 400) }
        usedNonces.insert(nonce)
        holdings[asset]! -= units
        submitted.append(intent)
        report(address, "PROCESSING")
        if submit == .acceptedButSilent { throw HTTP.NoAnswer() }
        return ((["intentHash": .string(SignedTransfer.hash(of: payload)), "correlationId": "test"] as JSON).data, 201)
    }

    private func near(_ body: JSON) -> JSON {
        func good(_ result: JSON) -> JSON { ["jsonrpc": "2.0", "id": "1", "result": result] }
        func bad(_ name: String) -> JSON { ["jsonrpc": "2.0", "id": "1", "error": ["name": "HANDLER_ERROR", "cause": ["name": .string(name)]]] }
        func view(_ value: JSON) -> JSON { good(["result": .array(value.data.map { .number(String($0)) }), "block_height": .number(String(height))]) }
        let parameters = body["params"]!
        switch body["method"]!.text! {
        case "block":
            let time = String(UInt64(now.milliseconds) * 1_000_000)
            return good(["header": ["hash": .string(Base58.encodeNoCheck(data: Data(repeating: 9, count: 32))), "height": .number(String(height)), "timestamp_nanosec": .string(time)]])
        case "send_tx":
            broadcasts.append(parameters["signed_tx_base64"]!.text!)
            return transaction.map(good) ?? bad("TIMEOUT_ERROR")
        case "tx": return transaction.map(good) ?? bad("UNKNOWN_TRANSACTION")
        default: break
        }
        switch parameters["request_type"]!.text! {
        case "view_account":
            return accounts[parameters["account_id"]!.text!].map { good(["amount": .string(String($0))]) } ?? bad("UNKNOWN_ACCOUNT")
        case "view_access_key": return good(["nonce": .number(String(keyNonce))])
        default: break
        }
        let arguments = try! JSON(Data(base64Encoded: parameters["args_base64"]!.text!)!), held = holdings.filter { $0.value > 0 }.keys.sorted()
        switch parameters["method_name"]!.text! {
        case "mt_tokens_for_owner":
            let from = Int(arguments["from_index"]!.text!)!, limit = Int(arguments["limit"]!.double!)
            return view(.array(held.dropFirst(from).prefix(limit).map { ["token_id": .string($0)] }))
        case "mt_batch_balance_of": return view(.array(arguments["token_ids"]!.list!.map { .string(String(holdings[$0.text!] ?? 0)) }))
        case "current_salt": return view(.string(salt))
        case "is_valid_salt": return view(.bool(validSalts.contains(arguments["salt"]!.text!)))
        case "is_nonce_used": return view(.bool(usedNonces.contains(arguments["nonce"]!.text!)))
        case "ft_balance_of": return view(.string(String(wrapped)))
        case "storage_balance_of": return view(isRegistered ? ["total": "1250000000000000000000", "available": "0"] : .null)
        default: return bad("METHOD_NOT_FOUND")
        }
    }

    private func market(_ body: JSON) -> JSON {
        if body["type"] == "candleSnapshot" { return [["t": 1_797_660_000_000, "c": "1999.5"], ["t": 1_797_663_600_000, "c": "2000"]] }
        return [
            ["universe": [["name": "ETH"], ["name": "NEAR"], ["name": "kPEPE"], ["name": "TON", "isDelisted": true]]],
            [["markPx": "2000", "prevDayPx": "1600"], ["markPx": "2.5", "prevDayPx": "2.5"], ["markPx": "0.01", "prevDayPx": "0.02"], ["markPx": "3", "prevDayPx": "3"]],
        ]
    }
}
