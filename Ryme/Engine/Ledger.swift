import Foundation

/// The balances and nonces kept inside intents.near, the one contract that holds the money.
struct Ledger: Sendable {
    static let contract = "intents.near"
    private static let page = 250

    var rpc = NearRPC()

    /// Everything the account holds, in exact base units. Assets it has emptied are left out.
    func holdings(of account: String) async throws -> [String: UInt128] {
        var ids: [String] = []
        while true {
            let rows = try await rpc.view(Self.contract, "mt_tokens_for_owner", [
                "account_id": .string(account), "from_index": .string(String(ids.count)), "limit": .number(String(Self.page)),
            ])
            guard let found = rows.list?.map({ $0["token_id"]?.text }), !found.contains(nil) else { throw NearRPC.Problem.unreadable }
            ids += found.compactMap { $0 }
            if found.count < Self.page { break }
        }
        return try await balances(of: account, ids).filter { $0.value > 0 }
    }

    func balances(of account: String, _ ids: [String]) async throws -> [String: UInt128] {
        guard !ids.isEmpty else { return [:] }
        let answer = try await rpc.view(Self.contract, "mt_batch_balance_of", [
            "account_id": .string(account), "token_ids": .array(ids.map { .string($0) }),
        ])
        // The answer is matched by position, so a short one would put a balance on the wrong coin.
        guard let units = answer.list?.map(\.units), units.count == ids.count, !units.contains(nil) else { throw NearRPC.Problem.unreadable }
        return Dictionary(zip(ids, units.compactMap { $0 })) { first, _ in first }
    }

    /// The four bytes every nonce has to carry. They change, so they are read and never kept.
    func salt() async throws -> Data {
        guard let text = try await rpc.view(Self.contract, "current_salt").text, let salt = Data(hex: text), salt.count == 4 else {
            throw NearRPC.Problem.unreadable
        }
        return salt
    }

    /// Whether a transfer signed under this nonce has run, at that block.
    func hasRun(_ nonce: Nonce, for account: String, at block: String) async throws -> Bool {
        let answer = try await rpc.view(Self.contract, "is_nonce_used", ["account_id": .string(account), "nonce": .string(nonce.text)], at: block)
        guard let used = answer.flag else { throw NearRPC.Problem.unreadable }
        return used
    }

    func accepts(salt: Data, at block: String) async throws -> Bool {
        guard let valid = try await rpc.view(Self.contract, "is_valid_salt", ["salt": .string(salt.hex)], at: block).flag else {
            throw NearRPC.Problem.unreadable
        }
        return valid
    }
}

extension Data {
    init?(hex: String) {
        let digits = Array(hex.utf8)
        guard digits.count.isMultiple(of: 2), hex.allSatisfy(\.isHexDigit) else { return nil }
        self = Data(stride(from: 0, to: digits.count, by: 2).compactMap { UInt8(String(decoding: digits[$0..<$0 + 2], as: UTF8.self), radix: 16) })
    }

    var hex: String { map { String(format: "%02x", $0) }.joined() }
}
