import Foundation

/// Reads from NEAR, and the one way to send a transaction. Every failure throws: a read that did not answer is
/// never a zero, a false or an empty list.
struct NearRPC: Sendable {
    enum Problem: Error, Equatable {
        /// NEAR answered, and the answer was an error. The name is nearcore's own.
        case refused(String)
        case unreadable
    }

    struct Account: Equatable, Sendable {
        let balance: UInt128
    }

    struct Block: Equatable, Sendable {
        let hash: String
        let height: UInt64
        let time: Date
    }

    var http: HTTP = .live
    var url = URL(string: "https://free.rpc.fastnear.com")!
    /// Run by other people than the first, and asked for a read when that one is silent. Both are free and without a key, and the same two as in the Telegram app.
    /// Not a stored property: see "An amount damaged by the compiler" in docs/near-intents.md.
    private static let spare = URL(string: "https://near.drpc.org")!

    /// A contract's view method, at the newest final block or at the one named.
    func view(_ contract: String, _ method: String, _ arguments: JSON = [:], at block: String? = nil) async throws -> JSON {
        var query: [String: JSON] = [
            "request_type": "call_function", "account_id": .string(contract), "method_name": .string(method),
            "args_base64": .string(arguments.data.base64EncodedString()),
        ]
        if let block { query["block_id"] = .string(block) } else { query["finality"] = "final" }
        let result = try await read("query", .object(query))
        // A view that ran and failed answers inside the result, with HTTP 200.
        if let error = result["error"], !error.isEmpty { throw Problem.refused(error.text ?? "view error") }
        guard let bytes = result["result"]?.list?.map({ $0.units.flatMap { UInt8(exactly: $0) } }), !bytes.contains(nil) else { throw Problem.unreadable }
        do { return try JSON(Data(bytes.compactMap { $0 })) } catch { throw Problem.unreadable }
    }

    /// Nil when the account does not exist yet, which is an answer and not a failure.
    func account(_ id: String) async throws -> Account? {
        do {
            let result = try await read("query", ["request_type": "view_account", "finality": "final", "account_id": .string(id)])
            guard let balance = result["amount"]?.units else { throw Problem.unreadable }
            return Account(balance: balance)
        } catch Problem.refused("UNKNOWN_ACCOUNT") {
            return nil
        }
    }

    /// The last nonce this key used. Read at optimistic, so a transaction from a block ago is already counted.
    func nonce(_ account: String, key: String) async throws -> UInt64 {
        let result = try await read("query", [
            "request_type": "view_access_key", "finality": "optimistic", "account_id": .string(account), "public_key": .string(key),
        ])
        if let error = result["error"], !error.isEmpty { throw Problem.refused(error.text ?? "no such key") }
        guard let nonce = result["nonce"]?.units.flatMap({ UInt64(exactly: $0) }) else { throw Problem.unreadable }
        return nonce
    }

    func finalBlock() async throws -> Block {
        let header = try await read("block", ["finality": "final"])["header"]
        guard let hash = header?["hash"]?.text, let height = header?["height"]?.units.flatMap({ UInt64(exactly: $0) }),
              let nanoseconds = header?["timestamp_nanosec"]?.units else { throw Problem.unreadable }
        return Block(hash: hash, height: height, time: Date(timeIntervalSince1970: Double(nanoseconds / 1_000_000) / 1000))
    }

    // A transaction goes to the first node and is asked about there. The other one may not have heard of it yet, and would say that it never was.

    /// Sends signed bytes, or asks about ones already sent: NEAR takes the same bytes twice as the same transaction.
    func send(_ signed: Data) async throws -> JSON {
        try await ask("send_tx", ["signed_tx_base64": .string(signed.base64EncodedString()), "wait_until": "FINAL"], timeout: 30)
    }

    func transaction(_ hash: String, from account: String) async throws -> JSON {
        try await ask("tx", ["tx_hash": .string(hash), "sender_account_id": .string(account), "wait_until": "EXECUTED"], timeout: 20)
    }

    private func read(_ method: String, _ parameters: JSON) async throws -> JSON {
        try await HTTP.retrying { try await ask(method, parameters, timeout: 10, of: $0 % 2 == 0 ? url : Self.spare) }
    }

    private func ask(_ method: String, _ parameters: JSON, timeout: TimeInterval, of node: URL? = nil) async throws -> JSON {
        let (data, status) = try await http.post(node ?? url, ["jsonrpc": "2.0", "id": "1", "method": .string(method), "params": parameters], timeout: timeout)
        let body = try? JSON(data)
        if status == 429 || body?["error"]?["code"]?.double == -429 { throw HTTP.NoAnswer() }
        if let error = body?["error"], !error.isEmpty {
            // Every error of nearcore has a name. One without comes from what stands in front of it, and that is no answer from NEAR.
            guard let name = error["cause"]?["name"]?.text ?? error["name"]?.text else { throw HTTP.NoAnswer() }
            throw Problem.refused(name)
        }
        guard status == 200, let result = body?["result"] else { throw HTTP.NoAnswer() }
        return result
    }
}
