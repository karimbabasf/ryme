import Foundation

struct SolanaReader: ChainReader {
    let web: Web

    private static let nodes = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"]
    /// SOL in the form of a token. To a person it is SOL.
    private static let wrapped = "So11111111111111111111111111111111111111112"

    /// The programs most people meet, by their published addresses. Nobody keeps a free list of the rest.
    static let programs: [String: String] = [
        "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4": "Jupiter", "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": "PumpSwap",
        "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium", "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C": "Raydium", "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK": "Raydium",
        "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc": "Orca", "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo": "Meteora",
    ]
    /// What every transaction is made with. Naming one of these says nothing.
    private static let plumbing: Set = [
        "11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    ]

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let answer = try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                // Most transactions are version 1 by now, and a node refuses them to whoever doesn't ask for that.
                let options: JSON = ["encoding": "jsonParsed", "commitment": "confirmed", "maxSupportedTransactionVersion": 1]
                let answer = try await call(url, "getTransaction", [.string(hash), options])
                guard answer != .null else { throw ChainProblem.notFound }
                return answer
            }
        })
        guard let meta = answer["meta"], let message = answer.at("transaction.message") else { throw ChainProblem.noAnswer }
        let accounts = (message["accountKeys"]?.list ?? []).map { $0["pubkey"]?.text ?? $0.text ?? "" }
        var read = ChainRead(date: answer["blockTime"]?.moment, sender: accounts.first)
        read.fee = meta["fee"]?.amount
        let programs = (message["instructions"]?.list ?? []).compactMap { $0["programId"]?.text }.filter { !Self.plumbing.contains($0) }
        read.contract = programs.first { Self.programs[$0] != nil } ?? programs.first
        read.names = Self.programs
        let logs = (meta["logMessages"]?.list ?? []).compactMap(\.text)
        read.method = Foreign.method(logs.lazy.compactMap { $0.firstMatch(of: /^Program log: Instruction: (\w+)/)?.1 }.first { !["Transfer", "TransferChecked", "InitializeAccount3", "SyncNative", "CloseAccount"].contains($0) }.map(String.init))
        guard meta["err"] == nil || meta["err"] == .null else {
            read.status = .failed(reason: Self.reason(meta["err"]!, logs, read.contract))
            return read
        }
        // Tokens sit in accounts of their own, and each says who it belongs to.
        var holders: Set<Int> = []
        for (field, sign) in [("preTokenBalances", Decimal(-1)), ("postTokenBalances", Decimal(1))] {
            for row in meta[field]?.list ?? [] {
                guard let mint = row["mint"]?.text, let owner = row["owner"]?.text, let units = row.at("uiTokenAmount.amount")?.amount else { continue }
                if let index = row["accountIndex"]?.whole { holders.insert(index) }
                read.changes.append(.init(owner: owner, asset: mint == Self.wrapped ? "" : mint, units: units * sign))
                if mint != Self.wrapped { read.tokens[mint] = .init(symbol: nil, decimals: row.at("uiTokenAmount.decimals")?.whole) }
            }
        }
        let before = meta["preBalances"]?.list ?? [], after = meta["postBalances"]?.list ?? []
        for (index, account) in accounts.enumerated() where !holders.contains(index) && index < before.count && index < after.count {
            guard let old = before[index].amount, let new = after[index].amount else { continue }
            let units = new - old + (index == 0 ? read.fee ?? 0 : 0)
            if units != 0 { read.changes.append(.init(owner: account, asset: "", units: units)) }
        }
        read.changes = read.net
        return read
    }

    private static func reason(_ error: JSON, _ logs: [String], _ contract: String?) -> String? {
        for line in logs.reversed() {
            if let words = String(line.prefix(1000)).firstMatch(of: /Error Message: (.+)$/)?.1 { return Foreign.line(String(words), most: 80) }
        }
        for line in logs.reversed() {
            if line.contains("insufficient lamports") { return String(localized: "There was not enough SOL.") }
            if line.contains("insufficient funds") { return String(localized: "There was not enough of the coin.") }
            if line.contains(/(?i)exceeded CUs|exceeded maximum number of instructions|computational budget exceeded/) { return String(localized: "It ran out of computing time.") }
        }
        let kind = error["InstructionError"]?[1]
        if let code = kind?["Custom"]?.whole {
            // Jupiter's way of saying that less would have come out than was asked for.
            if code == 6001, contract.flatMap({ programs[$0] }) == "Jupiter" { return String(localized: "The price moved more than was allowed.") }
            return String(localized: "The program turned it down, error \(String(code)).")
        }
        // "InsufficientFundsForFee" reads as "Insufficient funds for fee".
        guard let name = Foreign.method(kind?.text ?? error.text) else { return nil }
        let spaced = name.replacing(/([a-z])([A-Z])/) { "\($0.1) \($0.2.lowercased())" }
        return spaced + "."
    }

    /// The price service knows the well-known ones already. For the rest this asks where they trade.
    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        guard !contracts.isEmpty, let rows = try? await web.get("https://api.dexscreener.com/tokens/v1/solana/\(contracts.prefix(8).joined(separator: ","))", keep: .seconds(3600), timeout: 4).list else { return [:] }
        return rows.reduce(into: [:]) { found, row in
            if let mint = row.at("baseToken.address")?.text, found[mint] == nil { found[mint] = .init(symbol: Foreign.symbol(row.at("baseToken.symbol")?.text)) }
        }
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                async let account = call(url, "getAccountInfo", [.string(address), ["encoding": "jsonParsed"]])
                async let old = tokens(of: address, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", url), new = tokens(of: address, "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", url)
                let value = try await account["value"] ?? .null
                var place = ChainPlace(name: Self.programs[address])
                let coins = value["lamports"]?.amount ?? 0
                place.holdings = (coins > 0 ? [ChainHolding(asset: "", units: coins)] : []) + ((try? await old) ?? []) + ((try? await new) ?? [])
                place.isContract = value["executable"]?.flag ?? false
                place.isNew = value == .null && place.holdings.isEmpty
                if value.at("data.parsed.type")?.text == "mint" { place.warnings.append(String(localized: "This is a coin's own address, not somebody's wallet.")) }
                return place
            }
        })
    }

    private func tokens(of owner: String, _ program: String, _ url: String) async throws -> [ChainHolding] {
        let rows = try await call(url, "getTokenAccountsByOwner", [.string(owner), ["programId": .string(program)], ["encoding": "jsonParsed"]])["value"]?.list ?? []
        return rows.compactMap { row in
            let info = row.at("account.data.parsed.info")
            guard let mint = info?["mint"]?.text, let units = info?.at("tokenAmount.amount")?.amount, units > 0 else { return nil }
            return ChainHolding(asset: mint == Self.wrapped ? "" : mint, units: units, token: .init(decimals: info?.at("tokenAmount.decimals")?.whole))
        }
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let rows = try await Self.first(of: Self.nodes.map { url in { @Sendable in try await call(url, "getSignaturesForAddress", [.string(address), ["limit": .number(String(count))]]) } })
        return (rows.list ?? []).compactMap { $0["signature"]?.text }
    }

    private func call(_ url: String, _ method: String, _ parameters: JSON) async throws -> JSON {
        guard let result = try await web.post(url, ["jsonrpc": "2.0", "id": 1, "method": .string(method), "params": parameters])["result"] else { throw ChainProblem.noAnswer }
        return result
    }
}
