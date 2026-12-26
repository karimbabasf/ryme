import Foundation
import WalletCore

/// The seven EVM chains, over their own public nodes.
struct EVMReader: ChainReader {
    let web: Web

    private struct Node {
        let url: String, spare: [String]
        /// A node that also plays a transaction back, which is the only way to see coins paid out from inside a contract.
        var trace: String?
        /// The chain's coin as a token. Its contract announces wraps in a way of its own.
        let wrapped: String
        let id: Int
        var index: String?
    }

    private static let nodes: [Chain: Node] = [
        .eth: Node(url: "https://eth.drpc.org", spare: ["https://ethereum-rpc.publicnode.com"], trace: "https://eth.drpc.org",
                   wrapped: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", id: 1, index: "https://eth.blockscout.com"),
        .base: Node(url: "https://mainnet.base.org", spare: ["https://base-rpc.publicnode.com", "https://base.drpc.org"], trace: "https://base.drpc.org",
                    wrapped: "0x4200000000000000000000000000000000000006", id: 8453, index: "https://base.blockscout.com"),
        .arb: Node(url: "https://arb1.arbitrum.io/rpc", spare: ["https://arbitrum.drpc.org"],
                   wrapped: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", id: 42161, index: "https://arbitrum.blockscout.com"),
        .op: Node(url: "https://mainnet.optimism.io", spare: ["https://optimism.drpc.org"], trace: "https://optimism.drpc.org",
                  wrapped: "0x4200000000000000000000000000000000000006", id: 10, index: "https://explorer.optimism.io"),
        .pol: Node(url: "https://polygon.drpc.org", spare: ["https://polygon-bor-rpc.publicnode.com"], trace: "https://polygon.drpc.org",
                   wrapped: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270", id: 137, index: "https://polygon.blockscout.com"),
        .avax: Node(url: "https://api.avax.network/ext/bc/C/rpc", spare: ["https://avalanche.drpc.org"], trace: "https://avalanche.drpc.org",
                    wrapped: "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7", id: 43114),
        .bsc: Node(url: "https://bsc-dataseed.bnbchain.org", spare: ["https://bsc-rpc.publicnode.com"], trace: "https://bsc.drpc.org",
                   wrapped: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", id: 56),
    ]

    static func wrapped(_ chain: Chain) -> String? { nodes[chain]?.wrapped }

    private enum Topic {
        static let transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
        static let approval = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925"
        static let deposit = "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c"
        static let withdrawal = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65"
        static let single = "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62"
    }

    // MARK: A transaction

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let node = Self.nodes[chain]!
        let (tx, url) = try await Self.first(of: ([node.url] + node.spare).map { url in
            { @Sendable in
                let tx = try await call(url, "eth_getTransactionByHash", [.string(hash)])
                guard tx != .null else { throw ChainProblem.notFound }
                return (tx, url)
            }
        })
        guard let from = tx["from"]?.text else { throw ChainProblem.noAnswer }
        var read = ChainRead()
        read.sender = from
        read.contract = tx["to"]?.text
        let input = tx["input"]?.text ?? "0x", value = tx["value"]?.amount ?? 0
        let isPlain = input == "0x" || read.contract == nil
        let receipt = tx["blockNumber"] == .null ? nil : try await Self.first(of: ([url] + node.spare + [node.url]).map { url in
            { @Sendable in
                let receipt = try await call(url, "eth_getTransactionReceipt", [.string(hash)])
                guard receipt != .null else { throw ChainProblem.notFound }
                return receipt
            }
        })
        async let method = isPlain ? nil : method(input)
        guard let receipt, let block = receipt["blockNumber"]?.text else {
            read.status = .pending
            if value > 0 { read.move("", value, from: from, to: read.contract) }
            read.method = await method
            return read
        }
        async let time = try? call(url, "eth_getBlockByNumber", [.string(block), false])["timestamp"]?.amount
        read.fee = (receipt["gasUsed"]?.amount ?? 0) * (receipt["effectiveGasPrice"]?.amount ?? 0) + (receipt["l1Fee"]?.amount ?? 0)
        if receipt["status"]?.text == "0x0" {
            read.status = .failed(reason: await reason(tx, receipt, chain))
        } else {
            readLogs(receipt["logs"]?.list ?? [], from, node, &read)
            let hasLogs = receipt["logs"]?.list?.isEmpty == false
            // Coins that a contract pays out leave no note of their own. A transaction that only sent some has no contract at work.
            if hasLogs || !isPlain { await readCoins(tx, value, block, node, &read) } else { read.move("", value, from: from, to: read.contract) }
            if read.contract == nil { read.sentence = String(localized: "Put a new contract on \(chain.name).") }
            if read.changes.isEmpty, read.sentence == nil { await readPermission(receipt["logs"]?.list ?? [], from, chain, &read) }
        }
        if let seconds = await time { read.date = Date(said: seconds.asDouble) }
        read.method = await method
        return read
    }

    private func readLogs(_ logs: [JSON], _ from: String, _ node: Node, _ read: inout ChainRead) {
        for log in logs {
            guard let contract = log["address"]?.text?.lowercased(), let topics = log["topics"]?.list?.compactMap(\.text), let first = topics.first else { continue }
            let data = Self.words(log["data"]?.text ?? "0x")
            switch (first, topics.count) {
            case (Topic.transfer, 3):
                guard let units = data.first.flatMap({ Decimal(hexUnits: "0x" + $0) }) else { continue }
                read.move(contract, units, from: Self.address(topics[1]), to: Self.address(topics[2]))
            case (Topic.transfer, 4):
                read.tokens[contract, default: .init()].isCollectible = true
                read.move(contract, 1, from: Self.address(topics[1]), to: Self.address(topics[2]))
            case (Topic.single, 4) where data.count == 2:
                read.tokens[contract, default: .init()].isCollectible = true
                read.move(contract, Decimal(hexUnits: "0x" + data[1]) ?? 1, from: Self.address(topics[2]), to: Self.address(topics[3]))
            // A wrapped coin is made and destroyed without a transfer.
            case (Topic.deposit, 2) where contract == node.wrapped:
                if let units = data.first.flatMap({ Decimal(hexUnits: "0x" + $0) }) { read.move(contract, units, from: nil, to: Self.address(topics[1])) }
            case (Topic.withdrawal, 2) where contract == node.wrapped:
                if let units = data.first.flatMap({ Decimal(hexUnits: "0x" + $0) }) { read.move(contract, units, from: Self.address(topics[1]), to: nil) }
            default: continue
            }
        }
    }

    /// The chain's own coin, from a replay of the transaction. Without one, from what the sender had before and after.
    private func readCoins(_ tx: JSON, _ value: Decimal, _ block: String, _ node: Node, _ read: inout ChainRead) async {
        let from = read.sender!
        if let trace = node.trace, let hash = tx["hash"], let played = try? await call(trace, "debug_traceTransaction", [hash, ["tracer": "callTracer"]]), played["from"] != nil {
            var left = 4000
            func walk(_ step: JSON) {
                left -= 1
                guard left > 0, step["error"] == nil, let kind = step["type"]?.text else { return }
                if ["CALL", "CREATE", "CREATE2", "SELFDESTRUCT"].contains(kind), let units = step["value"]?.amount, units > 0 {
                    read.move("", units, from: step["from"]?.text?.lowercased(), to: step["to"]?.text?.lowercased())
                }
                for inner in step["calls"]?.list ?? [] { walk(inner) }
            }
            walk(played)
            return
        }
        if value > 0 { read.move("", value, from: from, to: read.contract) }
        guard let height = block.hexNumber, height > 0, let nonce = tx["nonce"]?.amount else { return }
        let before = "0x" + String(height - 1, radix: 16), known = [node.url] + node.spare
        let look = try? await Self.first(of: known.map { url in
            { @Sendable in
                async let then = call(url, "eth_getBalance", [.string(from), .string(before)]), now = call(url, "eth_getBalance", [.string(from), .string(block)])
                async let count = call(url, "eth_getTransactionCount", [.string(from), .string(block)])
                guard let old = try await then.amount, let new = try await now.amount, let sent = try await count.amount else { throw ChainProblem.noAnswer }
                return (new - old, sent)
            }
        })
        // Only when this was the last thing the sender did in that block, or the difference is about something else as well.
        guard let (difference, sent) = look, sent == nonce + 1 else {
            read.unknowns.append(String(localized: "Coins paid out from inside the contract could not be read."))
            return
        }
        let paidOut = difference + (read.fee ?? 0) + value
        if paidOut > 0 { read.changes.append(.init(owner: from, asset: "", units: paidOut)) }
    }

    /// Nothing moved, and yet something can have been agreed to that lets coins move later.
    private func readPermission(_ logs: [JSON], _ from: String, _ chain: Chain, _ read: inout ChainRead) async {
        for log in logs {
            guard let contract = log["address"]?.text?.lowercased(), let topics = log["topics"]?.list?.compactMap(\.text), topics.count == 3,
                  topics[0] == Topic.approval, Self.address(topics[1]) == from, let spender = Self.address(topics[2]),
                  let units = Self.words(log["data"]?.text ?? "0x").first.flatMap({ Decimal(hexUnits: "0x" + $0) }) else { continue }
            var token = KnownToken.find(contract, on: chain).map { ChainRead.Token(symbol: $0.symbol, decimals: $0.decimals) }
            if token == nil { token = await tokens([contract], on: chain)[contract] }
            let name = await tags([spender], on: chain)[spender]?.name ?? chain.pretty(spender).shortAddress, symbol = token?.symbol ?? String(localized: "a token")
            if units == 0 {
                read.sentence = String(localized: "Took back \(name)'s permission to spend \(symbol).")
            } else if let decimals = token?.decimals, units.shifted(decimals) < 1_000_000_000_000 {
                read.sentence = String(localized: "Let \(name) spend up to \(units.shifted(decimals).coins) \(symbol). Nothing has moved yet.")
            } else {
                read.sentence = String(localized: "Let \(name) spend any amount of \(symbol). Nothing has moved yet.")
            }
            return
        }
    }

    // MARK: Why it failed

    /// The same call once more, one block earlier, for the words the contract turned it down with.
    private func reason(_ tx: JSON, _ receipt: JSON, _ chain: Chain) async -> String? {
        let node = Self.nodes[chain]!
        if let used = receipt["gasUsed"]?.amount, let most = tx["gas"]?.amount, used >= most * 98 / 100 { return String(localized: "It ran out of gas.") }
        guard let height = receipt["blockNumber"]?.text?.hexNumber, height > 0 else { return nil }
        var ask: [String: JSON] = [:]
        for (field, name) in [("from", "from"), ("to", "to"), ("value", "value"), ("input", "data"), ("gas", "gas")] { ask[name] = tx[field].flatMap { $0 == .null ? nil : $0 } }
        for url in [node.url, node.trace].compactMap({ $0 }) + node.spare {
            guard let answer = try? await raw(url, "eth_call", [ask.json, .string("0x" + String(height - 1, radix: 16))]), let error = answer["error"] else { continue }
            let data = error["data"]?.text ?? error["data"]?["data"]?.text ?? ""
            if let words = await Self.reason(data, lookUp: { await signature($0) }) { return words }
            let told = error["message"]?.remark, said = Foreign.line(told?.replacing(/(?i)^.*?execution reverted:?\s*/, with: ""), most: 80)
            // A node that has forgotten the block complains about itself and not about the transaction.
            if let said, !said.isEmpty, told?.contains(/(?i)revert/) == true { return said }
            if told?.contains(/(?i)revert/) == true { return nil }
        }
        return nil
    }

    /// What a contract answers when it says no: a sentence, a number for a bug of its own, or the name of an error.
    static func reason(_ data: String, lookUp: (String) async -> String?) async -> String? {
        guard data.count >= 10 else { return nil }
        let selector = String(data.prefix(10)), words = words("0x" + data.dropFirst(10))
        switch selector {
        case "0x08c379a0":
            guard words.count > 2, let count = Decimal(hexUnits: "0x" + words[1]).map({ NSDecimalNumber(decimal: $0).intValue }), count > 0, count < 2000,
                  let bytes = Data(hex: String(words.dropFirst(2).joined().prefix(count * 2))) else { return nil }
            return Foreign.line(String(decoding: bytes, as: UTF8.self), most: 80)
        case "0x4e487b71":
            return switch words.first.flatMap({ Decimal(hexUnits: "0x" + $0) }) {
            case 0x11: String(localized: "A number in the contract went out of range.")
            case 0x12: String(localized: "The contract divided by zero.")
            default: String(localized: "The contract hit a bug of its own.")
            }
        default:
            // "InsufficientOutputAmount()" reads as "Insufficient output amount".
            guard let name = Foreign.method(await lookUp(selector)) else { return nil }
            let spaced = name.replacing(/([a-z0-9])([A-Z])/) { "\($0.1) \($0.2.lowercased())" }.replacing("_", with: " ")
            return spaced.prefix(1).uppercased() + spaced.dropFirst()
        }
    }

    // MARK: Names

    private static let methods = [
        "0xa9059cbb": "transfer", "0x23b872dd": "transferFrom", "0x095ea7b3": "approve", "0xd0e30db0": "deposit", "0x2e1a7d4d": "withdraw",
        "0x3593564c": "execute", "0x24856bc3": "execute", "0xac9650d8": "multicall", "0x5ae401dc": "multicall",
    ]

    private func method(_ input: String) async -> String? {
        guard input.count >= 10 else { return nil }
        let selector = String(input.prefix(10)).lowercased()
        if let known = Self.methods[selector] { return known }
        return Foreign.method(await signature(selector))
    }

    private func signature(_ selector: String) async -> String? {
        guard selector.wholeMatch(of: /0x[0-9a-f]{8}/) != nil else { return nil }
        let page = "https://api.4byte.sourcify.dev/signature-database/v1/lookup?function=\(selector)&filter=true"
        let rows = try? await web.get(page, keep: .seconds(3600), timeout: 3).at("result.function")?[selector]?.list
        // Anybody can register a name, so one that a checked contract uses comes first.
        return (rows?.first { $0["hasVerifiedContract"]?.flag == true } ?? rows?.first)?["name"]?.text
    }

    /// The public name tags Blockscout keeps. "Uniswap" and not "UniversalRouter", where both are known.
    func tags(_ addresses: [String], on chain: Chain) async -> [String: ChainTag] {
        guard !addresses.isEmpty, let id = Self.nodes[chain]?.id else { return [:] }
        let page = "https://metadata.services.blockscout.com/api/v1/metadata?addresses=\(addresses.prefix(12).joined(separator: ","))&chainId=\(id)&tagsLimit=5"
        guard case .object(let rows)? = try? await web.get(page, keep: .seconds(3600), timeout: 2.5)["addresses"] else { return [:] }
        return rows.reduce(into: [:]) { found, row in
            let tags = (row.value["tags"]?.list ?? []).map { (kind: $0["tagType"]?.text, name: $0["name"]?.text ?? "", slug: $0["slug"]?.text ?? "") }
            var tag = ChainTag()
            let best = tags.first { $0.kind == "protocol" }?.name ?? tags.first { $0.kind == "name" && !$0.name.contains("note_") }?.name
            let bare = best?.split(separator: ":").first.map(String.init)?.replacing(/_0x[0-9a-fA-F]+$/, with: "")
            tag.name = bare == "LiFi Diamond" || bare == "LI.FI" ? "LI.FI" : Foreign.line(bare, most: 24)
            tag.isBad = tags.contains { "\($0.slug) \($0.name)".contains(/(?i)phish|scam|hack|exploit|drainer|heist|fake/) }
            found[row.key.lowercased()] = tag
        }
    }

    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        let node = Self.nodes[chain]!
        return await withTaskGroup(of: (String, ChainRead.Token).self) { group in
            for contract in contracts.prefix(8) {
                group.addTask {
                    async let symbol = try? call(node.url, "eth_call", [["to": .string(contract), "data": "0x95d89b41"], "latest"], keep: .seconds(3600))
                    async let decimals = try? call(node.url, "eth_call", [["to": .string(contract), "data": "0x313ce567"], "latest"], keep: .seconds(3600))
                    let places = await decimals?.text.flatMap { Decimal(hexUnits: $0) }.map { NSDecimalNumber(decimal: $0).intValue }
                    return (contract, .init(symbol: await Foreign.symbol(symbol?.text.flatMap(Self.text)), decimals: places.flatMap { (0...36).contains($0) ? $0 : nil }))
                }
            }
            return await group.reduce(into: [:]) { $0[$1.0] = $1.1 }
        }
    }

    // MARK: An address

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let node = Self.nodes[chain]!, owner = address.lowercased()
        let padded = String(repeating: "0", count: 24) + owner.dropFirst(2)
        return try await Self.first(of: ([node.url] + node.spare).map { url in
            { @Sendable in
                async let balance = call(url, "eth_getBalance", [.string(owner), "latest"]), count = call(url, "eth_getTransactionCount", [.string(owner), "latest"])
                async let code = call(url, "eth_getCode", [.string(owner), "latest"])
                let known = KnownToken.all[chain] ?? [:]
                let held = await withTaskGroup(of: ChainHolding?.self, returning: [ChainHolding].self) { group in
                    for (contract, token) in known {
                        group.addTask {
                            let answer = try? await call(url, "eth_call", [["to": .string(contract), "data": .string("0x70a08231" + padded)], "latest"])
                            guard let units = answer?.text.flatMap({ Decimal(hexUnits: $0) }), units > 0 else { return nil }
                            return ChainHolding(asset: contract, units: units, token: .init(symbol: token.symbol, decimals: token.decimals))
                        }
                    }
                    return await group.reduce(into: [ChainHolding]()) { rows, row in if let row { rows.append(row) } }
                }
                guard let coins = try await balance.amount else { throw ChainProblem.noAnswer }
                var place = ChainPlace(holdings: (coins > 0 ? [ChainHolding(asset: "", units: coins)] : []) + held)
                if let code = try await code.text {
                    // 0xef0100 is a wallet that lends itself a contract's abilities, and still a wallet.
                    place.isContract = code != "0x" && !code.hasPrefix("0xef0100")
                }
                place.isNew = try await count.amount == 0 && coins == 0 && held.isEmpty && place.isContract != true
                return place
            }
        })
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let node = Self.nodes[chain]!
        if chain == .avax {
            let page = "https://data-api.avax.network/v1/chains/43114/addresses/\(address)/transactions?pageSize=\(count)"
            return (try await web.get(page)["transactions"]?.list ?? []).compactMap { $0.at("nativeTransaction.txHash")?.text }
        }
        guard let index = node.index else { return [] }
        return (try await web.get("\(index)/api/v2/addresses/\(address)/transactions", timeout: 4)["items"]?.list ?? []).prefix(count).compactMap { $0["hash"]?.text }
    }

    // MARK: The wire

    private func raw(_ url: String, _ method: String, _ parameters: JSON, keep: Duration = .seconds(60)) async throws -> JSON {
        try await web.post(url, ["jsonrpc": "2.0", "id": 1, "method": .string(method), "params": parameters], keep: keep)
    }

    private func call(_ url: String, _ method: String, _ parameters: JSON, keep: Duration = .seconds(60)) async throws -> JSON {
        guard let result = try await raw(url, method, parameters, keep: keep)["result"] else { throw ChainProblem.noAnswer }
        return result
    }

    static func words(_ data: String) -> [String] {
        let digits = Array(data.dropFirst(2).utf8)
        return stride(from: 0, to: digits.count - digits.count % 64, by: 64).map { String(decoding: digits[$0..<$0 + 64], as: UTF8.self) }
    }

    private static func address(_ topic: String) -> String? {
        guard topic.count == 66 else { return nil }
        let address = "0x" + topic.suffix(40).lowercased()
        // Coins from nowhere are new ones, and coins to nowhere are gone.
        return address == "0x0000000000000000000000000000000000000000" ? nil : address
    }

    /// A text answer, in the form contracts use now or in the 32 bytes the oldest ones use.
    static func text(_ data: String) -> String? {
        let words = words(data)
        if words.count >= 3, let count = Decimal(hexUnits: "0x" + words[1]).map({ NSDecimalNumber(decimal: $0).intValue }), (1...256).contains(count),
           let bytes = Data(hex: String(words.dropFirst(2).joined().prefix(count * 2))) { return String(decoding: bytes, as: UTF8.self) }
        return words.first.flatMap { Data(hex: $0) }.map { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }
}

extension String {
    var hexNumber: UInt64? { hasPrefix("0x") ? UInt64(dropFirst(2), radix: 16) : nil }
}

/// The app's own coins by their contracts, so one is known by what it is and never by what it calls itself. Taken from
/// 1Click's list, and held to it by a live test.
struct KnownToken: Sendable {
    /// Also the coin's id in the wallet.
    let symbol: String, decimals: Int

    static func find(_ contract: String, on chain: Chain) -> KnownToken? { all[chain]?[contract] }

    static let all: [Chain: [String: KnownToken]] = {
        func usdc(_ decimals: Int = 6) -> KnownToken { .init(symbol: "USDC", decimals: decimals) }
        func usdt(_ decimals: Int = 6) -> KnownToken { .init(symbol: "USDT", decimals: decimals) }
        func coin(_ symbol: String, _ decimals: Int = 18) -> KnownToken { .init(symbol: symbol, decimals: decimals) }
        return [
            .eth: [
                "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": usdc(), "0xdac17f958d2ee523a2206206994597c13d831ec7": usdt(),
                "0x514910771af9ca656af840dff83e8264ecf986ca": coin("LINK"), "0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9": coin("AAVE"),
                "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984": coin("UNI"), "0x6982508145454ce325ddbe47a25d4ec3d2311933": coin("PEPE"),
                "0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce": coin("SHIB"),
            ],
            .base: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": usdc()],
            .arb: [
                "0xaf88d065e77c8cc2239327c5edb3a432268e5831": usdc(), "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9": usdt(),
                "0x912ce59144191c1204e64559fe8253a0e49e6548": coin("ARB"),
            ],
            .op: ["0x0b2c639c533813f4aa9d7837caf62653d097ff85": usdc(), "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58": usdt()],
            .pol: ["0x3c499c542cef5e3811e1192ce70d8cc03d5c3359": usdc(), "0xc2132d05d31c914a87c6611c10748aeb04b58e8f": usdt()],
            .avax: ["0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e": usdc(), "0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7": usdt()],
            .bsc: ["0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": usdc(18), "0x55d398326f99059ff775485246999027b3197955": usdt(18)],
            .sol: ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": usdc(), "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": usdt()],
            .near: [
                "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1": usdc(), "usdt.tether-token.near": usdt(),
                "nbtc.bridge.near": coin("BTC", 8), "wrap.near": coin("NEAR", 24),
            ],
            .tron: ["TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t": usdt()],
            .sui: ["0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC": usdc()],
            .aptos: [
                "0xbae207659db88bea0cbead6da0ed00aac12edcdda169e591cd41c94180b46f3b": usdc(),
                "0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b": usdt(),
            ],
            .ton: ["EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs": usdt()],
        ]
    }()
}
