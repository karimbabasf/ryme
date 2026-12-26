import Foundation

/// Looks at a one-time deposit address on its own chain. 1Click says "waiting" until the network has confirmed a payment
/// and it has started on it, which on a slow chain is a long silence for somebody who just sent money. The chain shows the
/// coin within a block, and Bitcoin before that. What is seen here only changes what the screen says: whether money is in
/// the balance is still for 1Click and NEAR to say.
struct ChainWatch: Sendable {
    struct Sighting: Equatable, Sendable {
        let units: UInt128
        /// The payment, when the chain names it.
        var hash: String?
        /// It is in a block, on the chains where a payment shows before it is.
        var isConfirmed = false
    }

    var http: HTTP = .live

    /// Nil for a chain nobody here can read, which is not the same as nothing there.
    func sight(_ address: String, on network: Network, contract: String?) async throws -> Sighting? {
        if let node = Self.evm[network] { return try await evm(node, address, contract) }
        return switch network {
        case .btc: try await bitcoinLike("https://mempool.space/api", address)
        case .ltc: try await bitcoinLike("https://litecoinspace.org/api", address)
        case .sol: try await solana(address, mint: contract)
        case .tron: try await tron(address, contract)
        default: nil
        }
    }

    private static let evm: [Network: String] = [
        .eth: "https://ethereum-rpc.publicnode.com", .base: "https://base-rpc.publicnode.com", .arb: "https://arbitrum-one-rpc.publicnode.com",
        .op: "https://optimism-rpc.publicnode.com", .pol: "https://polygon-bor-rpc.publicnode.com",
        .avax: "https://avalanche-c-chain-rpc.publicnode.com", .bsc: "https://bsc-rpc.publicnode.com",
    ]

    private func evm(_ node: String, _ address: String, _ contract: String?) async throws -> Sighting? {
        let padded = String(repeating: "0", count: 24) + address.dropFirst(2).lowercased()
        guard let contract else {
            guard let units = try await call(node, "eth_getBalance", [.string(address), "latest"]).text.flatMap(UInt128.init(hex:)) else { return nil }
            return Sighting(units: units)
        }
        let answer = try await call(node, "eth_call", [["to": .string(contract), "data": .string("0x70a08231" + padded)], "latest"])
        guard let units = answer.text.flatMap(UInt128.init(hex:)) else { return nil }
        guard units > 0 else { return Sighting(units: 0) }
        // Which payment it was is a help and not a need, so no answer is fine.
        var hash: String?
        if let head = try? await call(node, "eth_blockNumber", []).text.flatMap(UInt128.init(hex:)) {
            let logs = try? await call(node, "eth_getLogs", [[
                "address": .string(contract), "fromBlock": .string("0x" + String(head > 60 ? head - 60 : 0, radix: 16)), "toBlock": "latest",
                "topics": ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", .null, .string("0x" + padded)],
            ]])
            hash = logs?.list?.last?["transactionHash"]?.text
        }
        return Sighting(units: units, hash: hash)
    }

    /// Sees a payment before it is in a block.
    private func bitcoinLike(_ base: String, _ address: String) async throws -> Sighting? {
        let page = try await get("\(base)/address/\(address)")
        guard let mined = page["chain_stats"]?["funded_txo_sum"]?.units, let pending = page["mempool_stats"]?["funded_txo_sum"]?.units else { return nil }
        guard mined + pending > 0 else { return Sighting(units: 0) }
        let hash = try? await get("\(base)/address/\(address)/txs").list?.first?["txid"]?.text
        return Sighting(units: mined + pending, hash: hash, isConfirmed: pending == 0)
    }

    private func solana(_ address: String, mint: String?) async throws -> Sighting? {
        let node = "https://api.mainnet-beta.solana.com", sure: JSON = ["commitment": "confirmed"]
        var units: UInt128 = 0, place = address
        if let mint {
            let found = try await call(node, "getTokenAccountsByOwner", [
                .string(address), ["mint": .string(mint)], ["encoding": "jsonParsed", "commitment": "confirmed"],
            ])
            guard let accounts = found["value"]?.list else { return nil }
            for account in accounts {
                let held = account["account"]?["data"]?["parsed"]?["info"]?["tokenAmount"]?["amount"]?.units ?? 0
                if held > 0 { (units, place) = (units + held, account["pubkey"]?.text ?? place) }
            }
        } else {
            guard let held = try await call(node, "getBalance", [.string(address), sure])["value"]?.units else { return nil }
            units = held
        }
        guard units > 0 else { return Sighting(units: 0) }
        let last = try? await call(node, "getSignaturesForAddress", [.string(place), ["limit": .number("1"), "commitment": "confirmed"]])
        return Sighting(units: units, hash: last?.list?.first?["signature"]?.text)
    }

    private func tron(_ address: String, _ contract: String?) async throws -> Sighting? {
        guard let rows = try await get("https://api.trongrid.io/v1/accounts/\(address)")["data"]?.list else { return nil }
        // An address nobody has paid is not on the chain at all.
        guard let row = rows.first else { return Sighting(units: 0) }
        guard let contract else { return Sighting(units: row["balance"]?.units ?? 0) }
        return Sighting(units: row["trc20"]?.list?.compactMap { $0[contract]?.units }.first ?? 0)
    }

    private func call(_ node: String, _ method: String, _ parameters: JSON) async throws -> JSON {
        guard let url = URL(string: node) else { throw HTTP.NoAnswer() }
        let body: JSON = ["jsonrpc": "2.0", "id": .number("1"), "method": .string(method), "params": parameters]
        let (data, status) = try await http.post(url, body, timeout: 6)
        guard (200..<300).contains(status), let answer = try? JSON(data), let result = answer["result"] else { throw HTTP.NoAnswer() }
        return result
    }

    private func get(_ address: String) async throws -> JSON {
        guard let url = URL(string: address) else { throw HTTP.NoAnswer() }
        let (data, status) = try await http.get(url, timeout: 6)
        guard (200..<300).contains(status), let answer = try? JSON(data) else { throw HTTP.NoAnswer() }
        return answer
    }
}

private extension UInt128 {
    /// "0x1a", and "0x" for nothing. Nil for anything too big to be a balance.
    init?(hex: String) {
        guard hex.hasPrefix("0x") else { return nil }
        let digits = hex.dropFirst(2).drop { $0 == "0" }
        guard !digits.isEmpty else { self = 0; return }
        self.init(digits, radix: 16)
    }
}
