import Foundation

struct SuiReader: ChainReader {
    let web: Web
    private static let page = "https://graphql.mainnet.sui.io/graphql"
    private static let coin = "0x2::sui::SUI"

    private func ask(_ query: String, _ variables: JSON) async throws -> JSON {
        let answer = try await web.post(Self.page, ["query": .string(query), "variables": variables])
        guard let data = answer["data"], data != .null else { throw ChainProblem.noAnswer }
        return data
    }

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let data = try await ask("""
        query ($d: String!) { transaction(digest: $d) { sender { address } gasInput { gasSponsor { address } }
          effects { status executionError { message } timestamp gasEffects { gasSummary { computationCost storageCost storageRebate } }
            balanceChanges(first: 50) { nodes { owner { address } amount coinType { repr } } } }
          kind { __typename ... on ProgrammableTransaction { commands(first: 20) { nodes { __typename ... on MoveCallCommand { function { name module { name package { address } } } } } } } } } }
        """, ["d": .string(hash)])
        guard let tx = data["transaction"], tx != .null else { throw ChainProblem.notFound }
        guard let effects = tx["effects"] else { throw ChainProblem.noAnswer }
        var read = ChainRead(date: effects["timestamp"]?.text.flatMap(Date.init(iso:)), sender: tx.at("sender.address")?.text)
        let gas = effects.at("gasEffects.gasSummary"), payer = tx.at("gasInput.gasSponsor.address")?.text ?? read.sender
        let fee = (gas?["computationCost"]?.amount ?? 0) + (gas?["storageCost"]?.amount ?? 0) - (gas?["storageRebate"]?.amount ?? 0)
        read.fee = max(0, fee)
        let calls = (tx.at("kind.commands.nodes")?.list ?? []).compactMap { $0["function"] }
        if let last = calls.last(where: { $0["name"]?.text?.contains(/(?i)swap|deposit|stake|claim|mint|buy|sell/) == true }) ?? calls.first {
            read.method = Foreign.method(last["name"]?.text)
            read.contract = last.at("module.package.address")?.text
        }
        if effects["status"]?.text == "FAILURE" {
            let words = effects.at("executionError.message")?.remark, code = words?.firstMatch(of: /abort code: (\d{1,20})/)?.1
            read.status = .failed(reason: code.map { String(localized: "The program turned it down, error \(String($0)).") } ?? Foreign.line(words, most: 80))
            return read
        }
        for row in effects.at("balanceChanges.nodes")?.list ?? [] {
            guard let owner = row.at("owner.address")?.text, let type = row.at("coinType.repr")?.text, let units = row["amount"]?.amount else { continue }
            let asset = Self.short(type)
            // What somebody lost includes the fee, for whoever paid it.
            read.changes.append(.init(owner: owner, asset: asset, units: units + (asset.isEmpty && owner == payer ? fee : 0)))
        }
        read.changes = read.net
        return read
    }

    /// "0x000...2::sui::SUI" is SUI itself.
    private static func short(_ type: String) -> String {
        guard let cut = type.firstRange(of: "::") else { return type }
        let home = type[..<cut.lowerBound].dropFirst(2).drop { $0 == "0" }, rest = type[cut.lowerBound...]
        if home == "2", rest == "::sui::SUI" { return "" }
        return "0x" + String(repeating: "0", count: max(0, 64 - home.count)) + home + rest
    }

    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        // A coin's type is written by whoever made it, so only the plain shape goes into a question.
        let plain = contracts.filter { $0.wholeMatch(of: /0x[0-9a-f]{64}::\w{1,64}::\w{1,64}/) != nil }.prefix(8)
        guard !plain.isEmpty else { return [:] }
        let query = "{ " + plain.enumerated().map { "c\($0.offset): coinMetadata(coinType: \"\($0.element)\") { symbol decimals }" }.joined(separator: " ") + " }"
        guard let data = try? await ask(query, [:]) else { return [:] }
        return plain.enumerated().reduce(into: [:]) { found, row in
            if let facts = data["c\(row.offset)"], facts != .null { found[row.element] = .init(symbol: Foreign.symbol(facts["symbol"]?.text), decimals: facts["decimals"]?.whole) }
        }
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let data = try await ask("query ($a: SuiAddress!) { address(address: $a) { balances(first: 30) { nodes { coinType { repr } totalBalance } } } }", ["a": .string(address)])
        var place = ChainPlace()
        for row in data.at("address.balances.nodes")?.list ?? [] {
            if let type = row.at("coinType.repr")?.text, let units = row["totalBalance"]?.amount, units > 0 { place.holdings.append(.init(asset: Self.short(type), units: units)) }
        }
        place.isNew = place.holdings.isEmpty
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let data = try await ask("query ($a: SuiAddress!, $n: Int!) { transactions(last: $n, filter: { affectedAddress: $a }) { nodes { digest } } }", ["a": .string(address), "n": .number(String(count))])
        return (data.at("transactions.nodes")?.list ?? []).compactMap { $0["digest"]?.text }.reversed()
    }
}

struct AptosReader: ChainReader {
    let web: Web
    private static let base = "https://api.mainnet.aptoslabs.com/v1"
    private static let coins: Set = ["0x1::aptos_coin::AptosCoin", "0xa", "0x000000000000000000000000000000000000000000000000000000000000000a"]

    private func ask(_ query: String, _ variables: JSON) async throws -> JSON {
        guard let data = try await web.post("\(Self.base)/graphql", ["query": .string(query), "variables": variables])["data"], data != .null else { throw ChainProblem.noAnswer }
        return data
    }

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let tx: JSON
        do { tx = try await web.get("\(Self.base)/transactions/by_hash/\(hash)") } catch Web.Problem.refused(404) { throw ChainProblem.notFound }
        var read = ChainRead(date: tx["timestamp"]?.moment(per: 1_000_000), sender: tx["sender"]?.text)
        let function = tx.at("payload.function")?.text ?? tx.at("payload.payload.function")?.text
        read.contract = function?.split(separator: "::").first.map(String.init)
        read.method = Foreign.method(function?.split(separator: "::").last.map(String.init))
        read.fee = (tx["gas_used"]?.amount ?? 0) * (tx["gas_unit_price"]?.amount ?? 0)
        if read.contract == "0x1" { read.contract = nil }
        if tx["type"]?.text == "pending_transaction" {
            read.status = .pending
            return read
        }
        guard tx["success"]?.flag == true, let version = tx["version"]?.units else {
            // "Move abort in 0x..::router: E_OUTPUT_LESS_THAN_MIN(0x7): Output is less than the minimum".
            let words = tx["vm_status"]?.remark, told = words?.firstMatch(of: /\(0x[0-9a-f]+\): (.+)$/).map { String($0.1) } ?? words
            read.status = .failed(reason: Foreign.line(told, most: 80))
            return read
        }
        let data = try await ask("""
        query ($v: bigint!) { fungible_asset_activities(where: {transaction_version: {_eq: $v}}, limit: 100) { owner_address amount asset_type type is_gas_fee metadata { symbol decimals } } }
        """, ["v": .number(String(version))])
        for row in data["fungible_asset_activities"]?.list ?? [] where row["is_gas_fee"]?.flag != true {
            guard let owner = row["owner_address"]?.text, let type = row["asset_type"]?.text, let units = row["amount"]?.amount, let kind = row["type"]?.text else { continue }
            let asset = Self.coins.contains(type) ? "" : type
            if !asset.isEmpty { read.tokens[asset] = .init(symbol: Foreign.symbol(row.at("metadata.symbol")?.text), decimals: row.at("metadata.decimals")?.whole) }
            if kind.contains("Deposit") { read.changes.append(.init(owner: owner, asset: asset, units: units)) }
            if kind.contains("Withdraw") { read.changes.append(.init(owner: owner, asset: asset, units: -units)) }
        }
        read.changes = read.net
        return read
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let data = try await ask("query ($a: String!) { current_fungible_asset_balances(where: {owner_address: {_eq: $a}, amount: {_gt: \"0\"}}, limit: 30) { asset_type amount metadata { symbol decimals } } }", ["a": .string(address)])
        guard let rows = data["current_fungible_asset_balances"]?.list else { throw ChainProblem.noAnswer }
        var place = ChainPlace(isNew: rows.isEmpty)
        for row in rows {
            guard let type = row["asset_type"]?.text, let units = row["amount"]?.amount else { continue }
            place.holdings.append(.init(asset: Self.coins.contains(type) ? "" : type, units: units, token: .init(symbol: Foreign.symbol(row.at("metadata.symbol")?.text), decimals: row.at("metadata.decimals")?.whole)))
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let data = try await ask("query ($a: String!, $n: Int!) { account_transactions(where: {account_address: {_eq: $a}}, order_by: {transaction_version: desc}, limit: $n) { transaction_version } }", ["a": .string(address), "n": .number(String(count))])
        var hashes: [String] = []
        for version in (data["account_transactions"]?.list ?? []).compactMap({ $0["transaction_version"]?.units }) {
            if let hash = try? await web.get("\(Self.base)/transactions/by_version/\(version)")["hash"]?.text { hashes.append(hash) }
        }
        return hashes
    }
}

/// Hyperliquid's own chain. Most of what happens there is orders, and what an order did is in the fills it led to.
struct HyperliquidReader: ChainReader {
    let web: Web
    private static let info = "https://api.hyperliquid.xyz/info"
    private static let cash = "usd"

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let answer: JSON
        do { answer = try await web.post("https://rpc.hyperliquid.xyz/explorer", ["type": "txDetails", "hash": .string(hash)]) } catch Web.Problem.refused(let code) where code == 422 || code == 500 { throw ChainProblem.notFound }
        guard let tx = answer["tx"], let user = tx["user"]?.text, let action = tx["action"], let time = tx["time"]?.moment(per: 1000) else { throw ChainProblem.notFound }
        var read = ChainRead(date: time, sender: user)
        read.tokens[Self.cash] = .init(symbol: "USDC", decimals: 6)
        let kind = action["type"]?.text ?? ""
        read.method = Foreign.method(kind)
        if let error = tx["error"], error != .null {
            read.status = .failed(reason: Foreign.line(error.text, most: 80))
            return read
        }
        func dollars(_ field: String) -> Decimal { (action[field]?.fraction ?? 0).shifted(-6) }
        let other = action["destination"]?.text
        switch kind {
        case "usdSend": read.move(Self.cash, dollars("amount"), from: user, to: other)
        case "withdraw3": read.move(Self.cash, dollars("amount"), from: user, to: other); read.sentence = String(localized: "Took \(dollars("amount").shifted(6).coins) USDC out of Hyperliquid.")
        case "spotSend":
            let symbol = Foreign.symbol(action["token"]?.text?.split(separator: ":").first.map(String.init)) ?? "?"
            read.tokens[symbol] = .init(symbol: symbol, decimals: 8)
            read.move(symbol, (action["amount"]?.fraction ?? 0).shifted(-8), from: user, to: other)
        case "usdClassTransfer":
            let isIn = action["toPerp"]?.flag == true, amount = (action["amount"]?.fraction ?? 0).coins
            read.sentence = isIn ? String(localized: "Moved \(amount) USDC into the trading account.") : String(localized: "Moved \(amount) USDC out of the trading account.")
        case "vaultTransfer":
            let amount = (action["usd"]?.amount ?? 0).shifted(6).coins
            read.sentence = action["isDeposit"]?.flag == true ? String(localized: "Put \(amount) USDC into a vault.") : String(localized: "Took \(amount) USDC out of a vault.")
        case "cancel", "cancelByCloid": read.sentence = String(localized: "Cancelled an order. No money moved.")
        case "order", "twapOrder", "batchModify", "modify": await readFills(user, hash, time, action, &read)
        default: break
        }
        return read
    }

    private func readFills(_ user: String, _ hash: String, _ time: Date, _ action: JSON, _ read: inout ChainRead) async {
        let ask: JSON = ["type": "userFillsByTime", "user": .string(user), "startTime": .number(String((time - 2).milliseconds)), "endTime": .number(String((time + 10).milliseconds))]
        let fills = ((try? await web.post(Self.info, ask))?.list ?? []).filter { $0["hash"]?.text == hash }
        guard let first = fills.first, let market = Foreign.symbol(first["coin"]?.text) else {
            guard let order = action["orders"]?[0] ?? action["order"], let price = order["p"]?.fraction, let size = order["s"]?.fraction else { return }
            let name = await name(of: order["a"]?.whole), side = order["b"]?.flag == true ? String(localized: "buy") : String(localized: "sell")
            read.sentence = String(localized: "Placed an order to \(side) \(size.coins) \(name ?? String(localized: "of a coin")) at \(price.dollars). It had not traded yet.")
            return
        }
        let size = fills.reduce(0) { $0 + ($1["sz"]?.fraction ?? 0) }, worth = fills.reduce(0) { $0 + ($1["sz"]?.fraction ?? 0) * ($1["px"]?.fraction ?? 0) }
        guard size > 0 else { return }
        let price = (worth / size).dollars, deed = first["dir"]?.text ?? ""
        let profit = fills.reduce(0) { $0 + ($1["closedPnl"]?.fraction ?? 0) }, cost = fills.reduce(0) { $0 + ($1["fee"]?.fraction ?? 0) }
        read.fee = cost.shifted(-6)
        switch deed {
        case "Open Long": read.sentence = String(localized: "Opened a long of \(size.coins) \(market) at \(price).")
        case "Open Short": read.sentence = String(localized: "Opened a short of \(size.coins) \(market) at \(price).")
        case "Close Long", "Close Short":
            let side = deed == "Close Long" ? String(localized: "long") : String(localized: "short")
            read.sentence = profit < 0 ? String(localized: "Closed a \(side) of \(size.coins) \(market) at \(price), at a loss of \((-profit).dollars).")
                : String(localized: "Closed a \(side) of \(size.coins) \(market) at \(price), with a profit of \(profit.dollars).")
            if profit != 0 { read.changes.append(.init(owner: user, asset: Self.cash, units: profit.shifted(-6))) }
        case "Buy", "Sell": read.sentence = deed == "Buy" ? String(localized: "Bought \(size.coins) \(market) at \(price).") : String(localized: "Sold \(size.coins) \(market) at \(price).")
        default: read.sentence = String(localized: "Traded \(size.coins) \(market) at \(price).")
        }
    }

    private func name(of index: Int?) async -> String? {
        guard let index, index < 10_000, let coins = try? await web.post(Self.info, ["type": "meta"], keep: .seconds(3600))["universe"]?.list, coins.indices.contains(index) else { return nil }
        return Foreign.symbol(coins[index]["name"]?.text)
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        async let spot = web.post(Self.info, ["type": "spotClearinghouseState", "user": .string(address)])
        let trading = try await web.post(Self.info, ["type": "clearinghouseState", "user": .string(address)])
        guard let value = trading.at("marginSummary.accountValue")?.fraction else { throw ChainProblem.noAnswer }
        var place = ChainPlace(isContract: false)
        if value > 0 { place.holdings.append(.init(asset: Self.cash, units: value.shifted(-6), token: .init(symbol: "USDC", decimals: 6), worth: value)) }
        for row in (try? await spot["balances"]?.list) ?? [] {
            guard let symbol = Foreign.symbol(row["coin"]?.text), let total = row["total"]?.fraction, total > 0 else { continue }
            place.holdings.append(.init(asset: symbol, units: total.shifted(-8), token: .init(symbol: symbol, decimals: 8), worth: symbol == "USDC" ? total : nil))
        }
        place.isNew = place.holdings.isEmpty
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let fills = try await web.post(Self.info, ["type": "userFills", "user": .string(address)]).list ?? []
        return fills.prefix(200).compactMap { $0["hash"]?.text }.filter { $0.contains { !"0x".contains($0) } }.uniqued(count)
    }
}
