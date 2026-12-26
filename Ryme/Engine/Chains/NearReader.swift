import Foundation

/// NEAR, and NEAR Intents inside it. Contracts there announce every move in their logs, so a swap reads the same whoever made it.
struct NearReader: ChainReader {
    let web: Web

    private static let nodes = ["https://free.rpc.fastnear.com", "https://archival-rpc.mainnet.fastnear.com"]
    /// Less than this is a stamp a contract asks for, not money: one yocto, a storage fee, gas handed back.
    private static let stamp = Decimal(string: "2000000000000000000000")!

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let answer = try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                // Any account does for the sender: it only helps the node to find the shard.
                let ask: JSON = ["tx_hash": .string(hash), "sender_account_id": "near", "wait_until": "NONE"]
                let answer = try await web.post(url, ["jsonrpc": "2.0", "id": "1", "method": "EXPERIMENTAL_tx_status", "params": ask])
                if answer.at("error.cause.name")?.text == "UNKNOWN_TRANSACTION" { throw ChainProblem.notFound }
                guard let result = answer["result"], result["transaction"] != nil else { throw ChainProblem.noAnswer }
                return result
            }
        })
        guard let transaction = answer["transaction"], let signer = transaction["signer_id"]?.text, let receiver = transaction["receiver_id"]?.text else { throw ChainProblem.noAnswer }
        var read = ChainRead(sender: signer, contract: receiver)
        let actions = transaction["actions"]?.list ?? []
        read.method = actions.lazy.compactMap { Foreign.method($0.at("FunctionCall.method_name")?.text) }.first
        if read.method == nil { read.contract = nil }
        let outcomes = [answer["transaction_outcome"]].compactMap { $0 } + (answer["receipts_outcome"]?.list ?? [])
        read.fee = outcomes.reduce(0) { $0 + ($1.at("outcome.tokens_burnt")?.amount ?? 0) }
        if let block = answer.at("transaction_outcome.block_hash")?.text { read.date = try? await time(of: block) }
        if let status = answer["status"], let failure = status["Failure"], failure != .null {
            read.status = .failed(reason: Self.reason(failure))
        } else if answer["status"]?["SuccessValue"] == nil, answer["status"]?["SuccessReceiptId"] == nil {
            read.status = .pending
        }
        // A part of it can fail while the whole counts as done, and then its logs never happened.
        for outcome in outcomes {
            guard let contract = outcome.at("outcome.executor_id")?.text, outcome.at("outcome.status.Failure") == nil else { continue }
            for log in outcome.at("outcome.logs")?.list?.compactMap(\.text) ?? [] { Self.read(log, contract, &read) }
        }
        let failed = Set(outcomes.filter { $0.at("outcome.status.Failure") != nil }.compactMap { $0["id"]?.text })
        for receipt in answer["receipts"]?.list ?? [] {
            guard let from = receipt["predecessor_id"]?.text, let to = receipt["receiver_id"]?.text, from != "system", !failed.contains(receipt["receipt_id"]?.text ?? "") else { continue }
            for action in receipt.at("receipt.Action.actions")?.list ?? [] {
                let units = action.at("Transfer.deposit")?.amount ?? action.at("FunctionCall.deposit")?.amount ?? 0
                if units > Self.stamp { read.move("", units, from: from, to: to) }
            }
        }
        if case .failed = read.status, read.changes.allSatisfy({ $0.asset.isEmpty }) { read.changes = [] }
        if read.contract == Ledger.contract || read.changes.contains(where: { $0.asset.hasPrefix("nep141:") || $0.asset.hasPrefix("nep245:") }) {
            read.contract = Ledger.contract
            // Somebody who runs swaps for others signs the transaction. It is about the people whose coins moved.
            if !read.changes.contains(where: { $0.owner == signer }) { read.sender = nil }
        }
        read.names = [Ledger.contract: "NEAR Intents", NearDeposit.wrapper: "wNEAR", "v2.ref-finance.near": "Rhea", "aggregator.ref-finance.near": "Rhea"]
        return read
    }

    private static func read(_ log: String, _ contract: String, _ read: inout ChainRead) {
        guard log.hasPrefix("EVENT_JSON:"), let event = try? JSON(Data(log.dropFirst(11).utf8)), let standard = event["standard"]?.text, let name = event["event"]?.text else { return }
        for row in event["data"]?.list ?? [] {
            func move(_ asset: String, _ units: Decimal?) {
                let from = row["old_owner_id"]?.text, to = row["new_owner_id"]?.text, owner = row["owner_id"]?.text
                guard let units else { return }
                switch name {
                case "ft_transfer", "mt_transfer", "nft_transfer": read.move(asset, units, from: from, to: to)
                case "ft_mint", "mt_mint", "nft_mint": read.move(asset, units, from: nil, to: owner)
                case "ft_burn", "mt_burn", "nft_burn": read.move(asset, units, from: owner, to: nil)
                default: break
                }
            }
            switch standard {
            case "nep141": move(contract, row["amount"]?.amount)
            case "nep171":
                read.tokens[contract, default: .init()].isCollectible = true
                move(contract, Decimal(row["token_ids"]?.list?.count ?? 1))
            case "nep245":
                let amounts = row["amounts"]?.list ?? []
                for (index, id) in (row["token_ids"]?.list ?? []).enumerated() where index < amounts.count {
                    if let id = id.text { move(contract == Ledger.contract ? id : "\(contract):\(id)", amounts[index].amount) }
                }
            default: break
            }
        }
    }

    private static func reason(_ failure: JSON) -> String? {
        if let words = failure.firstText(named: "ExecutionError") {
            var bare = String(words.prefix(1000)).replacing("Smart contract panicked: ", with: "")
            if let told = bare.firstMatch(of: #/panicked at '([^']*)'/#)?.1 ?? bare.firstMatch(of: #/panicked at [^\n]*\n(.+)/#)?.1 { bare = String(told) }
            return Foreign.line(bare, most: 80)
        }
        if failure.holds("LackBalanceForState") || failure.holds("NotEnoughBalance") { return String(localized: "There was not enough NEAR.") }
        if failure.holds("AccountDoesNotExist") { return String(localized: "That account doesn't exist.") }
        return nil
    }

    private func time(of block: String) async throws -> Date? {
        let header = try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                guard let header = try await web.post(url, ["jsonrpc": "2.0", "id": "1", "method": "block", "params": ["block_id": .string(block)]], keep: .seconds(3600)).at("result.header") else { throw ChainProblem.noAnswer }
                return header
            }
        })
        return header["timestamp_nanosec"]?.moment(per: 1_000_000_000)
    }

    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        var found: [String: ChainRead.Token] = [:]
        let inside = contracts.filter { $0.contains(":") }
        if !inside.isEmpty, let rows = try? await web.get("https://1click.chaindefuser.com/v0/tokens", keep: .seconds(600)).list {
            for row in rows { if let id = row["assetId"]?.text, inside.contains(id) { found[id] = .init(symbol: Foreign.symbol(row["symbol"]?.text?.replacing("(DEPRECATED)", with: "")), decimals: row["decimals"]?.whole) } }
        }
        for contract in contracts.filter({ !$0.contains(":") }).prefix(5) {
            if let facts = try? await view(contract, "ft_metadata") { found[contract] = .init(symbol: Foreign.symbol(facts["symbol"]?.text), decimals: facts["decimals"]?.whole) }
        }
        return found
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let account: JSON? = try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                let ask: JSON = ["request_type": "view_account", "finality": "final", "account_id": .string(address)]
                let answer = try await web.post(url, ["jsonrpc": "2.0", "id": "1", "method": "query", "params": ask])
                if answer.at("error.cause.name")?.text == "UNKNOWN_ACCOUNT" { return nil }
                guard let account = answer["result"], account["amount"] != nil else { throw ChainProblem.noAnswer }
                return account
            }
        })
        var place = ChainPlace()
        if let coins = account?["amount"]?.amount, coins > 0 { place.holdings.append(.init(asset: "", units: coins)) }
        place.isContract = account.map { $0["code_hash"]?.text != "11111111111111111111111111111111" }
        // What it holds as tokens, and what it holds inside NEAR Intents.
        await withTaskGroup(of: [ChainHolding].self) { group in
            for (contract, token) in KnownToken.all[.near]! {
                group.addTask {
                    guard let units = try? await view(contract, "ft_balance_of", ["account_id": .string(address)]).amount, units > 0 else { return [] }
                    return [ChainHolding(asset: contract, units: units, token: .init(symbol: token.symbol, decimals: token.decimals))]
                }
            }
            group.addTask {
                let ids = (try? await view(Ledger.contract, "mt_tokens_for_owner", ["account_id": .string(address), "from_index": "0", "limit": 60]).list)?.compactMap { $0["token_id"]?.text } ?? []
                guard !ids.isEmpty, let units = try? await view(Ledger.contract, "mt_batch_balance_of", ["account_id": .string(address), "token_ids": .array(ids.map { .string($0) })]).list,
                      units.count == ids.count else { return [] }
                return zip(ids, units).compactMap { id, units in units.amount.flatMap { $0 > 0 ? ChainHolding(asset: id, units: $0) : nil } }
            }
            for await rows in group { place.holdings += rows }
        }
        place.isNew = account == nil && place.holdings.isEmpty
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let rows = try await web.get("https://api.nearblocks.io/v1/account/\(address)/txns?per_page=\(count * 3)&order=desc")["txns"]?.list ?? []
        // One transaction can touch an account several times.
        var seen: [String] = []
        for hash in rows.compactMap({ $0["transaction_hash"]?.text }) where !seen.contains(hash) { seen.append(hash) }
        return Array(seen.prefix(count))
    }

    private func view(_ contract: String, _ method: String, _ arguments: JSON = [:]) async throws -> JSON {
        let ask: JSON = [
            "request_type": "call_function", "finality": "final", "account_id": .string(contract), "method_name": .string(method),
            "args_base64": .string(arguments.data.base64EncodedString()),
        ]
        let answer = try await web.post(Self.nodes[0], ["jsonrpc": "2.0", "id": "1", "method": "query", "params": ask])
        guard let bytes = answer.at("result.result")?.list?.compactMap({ $0.whole.flatMap(UInt8.init(exactly:)) }), !bytes.isEmpty else { throw ChainProblem.noAnswer }
        return try JSON(Data(bytes))
    }
}

extension JSON {
    /// The first text under this name, however deep. For errors that wrap each other.
    func firstText(named name: String) -> String? {
        switch self {
        case .object(let fields): fields[name]?.text ?? fields.values.lazy.compactMap { $0.firstText(named: name) }.first
        case .array(let items): items.lazy.compactMap { $0.firstText(named: name) }.first
        default: nil
        }
    }

    func holds(_ name: String) -> Bool {
        switch self {
        case .object(let fields): fields[name] != nil || fields.values.contains { $0.holds(name) }
        case .array(let items): items.contains { $0.holds(name) }
        case .string(let text): text == name
        default: false
        }
    }
}
