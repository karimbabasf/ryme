import Foundation
import WalletCore

struct TronReader: ChainReader {
    let web: Web
    private static let nodes = ["https://api.trongrid.io", "https://tron-rpc.publicnode.com"]

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let (tx, info) = try await Self.first(of: Self.nodes.map { url in
            { @Sendable in
                async let tx = web.post("\(url)/wallet/gettransactionbyid", ["value": .string(hash)]), info = web.post("\(url)/wallet/gettransactioninfobyid", ["value": .string(hash)])
                let found = try await tx
                guard found["txID"] != nil else { throw ChainProblem.notFound }
                return (found, try await info)
            }
        })
        guard let action = tx.at("raw_data.contract.0"), let value = action.at("parameter.value") else { throw ChainProblem.noAnswer }
        let from = Self.address(value["owner_address"]?.text), target = Self.address(value["contract_address"]?.text)
        var read = ChainRead(date: (info["blockTimeStamp"] ?? tx.at("raw_data.timestamp"))?.moment(per: 1000), sender: from, contract: target)
        read.fee = info["fee"]?.amount ?? 0
        if info["blockNumber"] == nil { read.status = .pending }
        let result = info.at("receipt.result")?.text ?? tx.at("ret.0.contractRet")?.text
        if let result, result != "SUCCESS" {
            let words = await EVMReader.reason("0x" + (info["contractResult"]?[0]?.text ?? ""), lookUp: { _ in nil })
            read.status = .failed(reason: ["OUT_OF_ENERGY", "OUT_OF_TIME"].contains(result) ? String(localized: "It ran out of energy.") : words ?? Foreign.line(result.replacing("_", with: " ").lowercased()))
            return read
        }
        switch action["type"]?.text {
        case "TransferContract": read.move("", value["amount"]?.amount ?? 0, from: from, to: Self.address(value["to_address"]?.text))
        case "TriggerSmartContract":
            read.move("", value["call_value"]?.amount ?? 0, from: from, to: target)
            let input = value["data"]?.text ?? ""
            read.method = ["a9059cbb": "transfer", "23b872dd": "transferFrom", "095ea7b3": "approve"][String(input.prefix(8))]
        case "FreezeBalanceV2Contract": read.sentence = String(localized: "Locked \((value["frozen_balance"]?.amount ?? 0).shifted(6).coins) TRX to get energy or bandwidth.")
        case "UnfreezeBalanceV2Contract": read.sentence = String(localized: "Unlocked \((value["unfreeze_balance"]?.amount ?? 0).shifted(6).coins) TRX.")
        case let kind: read.method = Foreign.method(kind?.replacing("Contract", with: ""))
        }
        for log in info["log"]?.list ?? [] {
            guard let contract = Self.address(log["address"]?.text.map { "41" + $0 }), let topics = log["topics"]?.list?.compactMap(\.text), topics.count == 3,
                  topics[0] == "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", let units = log["data"]?.text.flatMap({ Decimal(hexUnits: "0x" + $0.prefix(64)) }) else { continue }
            read.move(contract, units, from: Self.address("41" + topics[1].suffix(40)), to: Self.address("41" + topics[2].suffix(40)))
        }
        for inner in info["internal_transactions"]?.list ?? [] where inner["rejected"]?.flag != true {
            for call in inner["callValueInfo"]?.list ?? [] where call["tokenId"] == nil {
                read.move("", call["callValue"]?.amount ?? 0, from: Self.address(inner["caller_address"]?.text), to: Self.address(inner["transferTo_address"]?.text))
            }
        }
        return read
    }

    /// "41a614..." to "TR7N...". Nil for nobody.
    private static func address(_ hex: String?) -> String? {
        guard let hex, hex.count == 42, hex.hasPrefix("41"), let bytes = Data(hex: hex), bytes.dropFirst().contains(where: { $0 != 0 }) else { return nil }
        return Base58.encode(data: bytes)
    }

    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        var found: [String: ChainRead.Token] = [:]
        for contract in contracts.prefix(4) {
            func ask(_ what: String) async -> String? {
                let body: JSON = ["owner_address": .string(contract), "contract_address": .string(contract), "function_selector": .string(what), "visible": true]
                return try? await web.post("https://api.trongrid.io/wallet/triggerconstantcontract", body, keep: .seconds(3600)).at("constant_result.0")?.text.map { "0x" + $0 }
            }
            let places = await ask("decimals()").flatMap { Decimal(hexUnits: $0) }.map { NSDecimalNumber(decimal: $0).intValue }
            found[contract] = .init(symbol: Foreign.symbol(await ask("symbol()").flatMap(EVMReader.text)), decimals: places.flatMap { (0...36).contains($0) ? $0 : nil })
        }
        return found
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        guard let rows = try await web.get("https://api.trongrid.io/v1/accounts/\(address)")["data"]?.list else { throw ChainProblem.noAnswer }
        // An address nobody has paid is not on the chain at all.
        guard let row = rows.first else { return ChainPlace(isNew: true) }
        var place = ChainPlace(isContract: row["type"]?.text == "Contract")
        if let units = row["balance"]?.amount, units > 0 { place.holdings.append(.init(asset: "", units: units)) }
        for token in row["trc20"]?.list ?? [] {
            if case .object(let pair) = token, let (contract, units) = pair.first, let units = units.amount, units > 0 { place.holdings.append(.init(asset: contract, units: units)) }
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        async let coins = web.get("https://api.trongrid.io/v1/accounts/\(address)/transactions?limit=\(count)"), tokens = web.get("https://api.trongrid.io/v1/accounts/\(address)/transactions/trc20?limit=\(count)")
        let rows = (try await coins["data"]?.list ?? []).compactMap { row in row["txID"]?.text.map { ($0, row["block_timestamp"]?.double ?? 0) } }
            + (try await tokens["data"]?.list ?? []).compactMap { row in row["transaction_id"]?.text.map { ($0, row["block_timestamp"]?.double ?? 0) } }
        return rows.sorted { $0.1 > $1.1 }.map(\.0).uniqued(count)
    }
}

struct RippleReader: ChainReader {
    let web: Web
    /// Ledger times count from the first of January 2000.
    private static let epoch: TimeInterval = 946_684_800

    private func ask(_ method: String, _ parameters: JSON) async throws -> JSON {
        try await Self.first(of: ["https://xrplcluster.com/", "https://s1.ripple.com:51234/"].prefix(1).map { url in
            { @Sendable in
                guard let result = try await web.post(url, ["method": .string(method), "params": [parameters]])["result"] else { throw ChainProblem.noAnswer }
                return result
            }
        } + [{
            guard let result = try await web.post("https://s1.ripple.com/", ["method": .string(method), "params": [parameters]])["result"] else { throw ChainProblem.noAnswer }
            return result
        }])
    }

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let answer = try await ask("tx", ["transaction": .string(hash), "binary": false])
        if answer["error"]?.text == "txnNotFound" { throw ChainProblem.notFound }
        // Older servers put the transaction's own fields beside the result, newer ones inside.
        let tx = answer["tx_json"] ?? answer
        guard let from = tx["Account"]?.text, let kind = tx["TransactionType"]?.text else { throw ChainProblem.noAnswer }
        var read = ChainRead(date: (tx["date"] ?? answer["date"])?.moment.map { $0 + Self.epoch }, sender: from)
        read.fee = tx["Fee"]?.amount
        read.method = Foreign.method(kind)
        let code = answer.at("meta.TransactionResult")?.text
        if answer["validated"]?.flag != true { read.status = .pending } else if code != "tesSUCCESS" {
            read.status = .failed(reason: Self.reason(code))
            return read
        }
        for row in answer.at("meta.AffectedNodes")?.list ?? [] {
            guard let node = row["ModifiedNode"] ?? row["DeletedNode"] ?? row["CreatedNode"] else { continue }
            let now = node["FinalFields"] ?? node["NewFields"], before = node["PreviousFields"], isNew = row["CreatedNode"] != nil
            switch node["LedgerEntryType"]?.text {
            case "AccountRoot":
                guard let owner = now?["Account"]?.text, let balance = now?["Balance"]?.amount, isNew || before?["Balance"] != nil else { continue }
                read.changes.append(.init(owner: owner, asset: "", units: balance - (before?["Balance"]?.amount ?? 0) + (owner == from ? read.fee ?? 0 : 0)))
            case "RippleState":
                guard let balance = now?.at("Balance.value")?.fraction, let currency = now?.at("Balance.currency")?.text, isNew || before?["Balance"] != nil,
                      let low = now?.at("LowLimit.issuer")?.text, let high = now?.at("HighLimit.issuer")?.text else { continue }
                // The line between two accounts is written from the lower one's side, and whoever is owed is the holder.
                let was = before?.at("Balance.value")?.fraction ?? 0, isLow = balance > 0 || (balance == 0 && was > 0)
                let holder = isLow ? low : high, issuer = isLow ? high : low, asset = "\(currency).\(issuer)"
                read.tokens[asset] = .init(symbol: Self.symbol(currency), decimals: 15)
                read.changes.append(.init(owner: holder, asset: asset, units: ((balance - was) * (isLow ? 1 : -1)).shifted(-15)))
            default: continue
            }
        }
        read.changes = read.net
        if read.changes.isEmpty { read.sentence = Self.quiet[kind] }
        return read
    }

    /// What somebody did when no coin moved.
    private static let quiet = [
        "OfferCreate": String(localized: "Placed an offer to trade. Nothing has been traded yet."), "OfferCancel": String(localized: "Took back an offer to trade."),
        "TrustSet": String(localized: "Allowed an account to hold a coin, or stopped it."), "AccountSet": String(localized: "Changed the settings of an account."),
    ]

    /// Three letters, or twenty bytes of text in hex.
    static func symbol(_ currency: String) -> String? {
        guard currency.count == 40, let bytes = Data(hex: currency) else { return Foreign.symbol(currency) }
        return Foreign.symbol(String(data: bytes.prefix { $0 != 0 }, encoding: .utf8))
    }

    private static func reason(_ code: String?) -> String? {
        switch code {
        case "tecUNFUNDED_PAYMENT", "tecUNFUNDED_OFFER", "tecUNFUNDED": String(localized: "There was not enough of the coin.")
        case "tecPATH_DRY", "tecPATH_PARTIAL": String(localized: "Nobody was there to trade with at that price.")
        case "tecNO_DST", "tecNO_DST_INSUF_XRP": String(localized: "The receiver's account doesn't exist yet, and this was too little to open it.")
        case "tecDST_TAG_NEEDED": String(localized: "The receiver needs a destination tag.")
        case "tecKILLED": String(localized: "The order could not be filled at once, so it was dropped.")
        default: Foreign.line(code)
        }
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        async let lines = try? ask("account_lines", ["account": .string(address), "limit": 20])
        let answer = try await ask("account_info", ["account": .string(address), "ledger_index": "validated"])
        if answer["error"]?.text == "actNotFound" { return ChainPlace(isNew: true) }
        guard let units = answer.at("account_data.Balance")?.amount else { throw ChainProblem.noAnswer }
        var place = ChainPlace(holdings: [.init(asset: "", units: units)], isContract: false)
        for line in await lines?["lines"]?.list ?? [] {
            guard let balance = line["balance"]?.fraction, balance > 0, let currency = line["currency"]?.text, let issuer = line["account"]?.text else { continue }
            place.holdings.append(.init(asset: "\(currency).\(issuer)", units: balance.shifted(-15), token: .init(symbol: Self.symbol(currency), decimals: 15)))
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        let rows = try await ask("account_tx", ["account": .string(address), "limit": .number(String(count))])["transactions"]?.list ?? []
        return rows.compactMap { $0["hash"]?.text ?? $0.at("tx.hash")?.text ?? $0.at("tx_json.hash")?.text }
    }
}

struct TonReader: ChainReader {
    let web: Web

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let event: JSON
        do { event = try await web.get("https://tonapi.io/v2/events/\(hash)") } catch Web.Problem.refused(404) { throw ChainProblem.notFound } catch {
            return try await toncenter(hash)
        }
        guard let actions = event["actions"]?.list, let flow = event["value_flow"]?.list else { throw ChainProblem.noAnswer }
        var read = ChainRead(date: event["timestamp"]?.moment)
        if event["in_progress"]?.flag == true { read.status = .pending }
        // The first thing it set out to do. If that failed, the rest is coins going home.
        if let first = actions.first, first["status"]?.text == "failed" { read.status = .failed(reason: nil) }
        var names: [String: String] = [:]
        func owner(_ account: JSON?) -> String? {
            guard let raw = account?["address"]?.text else { return nil }
            let shown = Self.friendly(raw)
            if let name = Foreign.line(account?["name"]?.text, most: 24), account?["is_scam"]?.flag != true { names[shown] = name }
            return shown
        }
        var fees: Decimal = 0
        for row in flow {
            guard let who = owner(row["account"]) else { continue }
            let fee = row["fees"]?.amount ?? 0
            fees += fee
            // What an account lost includes the fee it paid.
            let units = (row["gram"] ?? row["ton"])?.amount ?? 0
            if units != 0 { read.changes.append(.init(owner: who, asset: "", units: units)) }
            for token in row["jettons"]?.list ?? [] {
                guard let contract = token.at("jetton.address")?.text.map(Self.friendly), let units = (token["qty"] ?? token["quantity"])?.amount else { continue }
                read.tokens[contract] = .init(symbol: Foreign.symbol(token.at("jetton.symbol")?.text), decimals: token.at("jetton.decimals")?.whole)
                read.changes.append(.init(owner: who, asset: contract, units: units))
            }
        }
        read.fee = fees
        for action in actions {
            if let swap = action["JettonSwap"] {
                read.sender = owner(swap["user_wallet"])
                read.contract = owner(swap["router"])
                if let dex = Foreign.line(swap["dex"]?.text, most: 20), let contract = read.contract { names[contract] = Self.markets[dex.lowercased()] ?? names[contract] ?? dex }
            } else if read.sender == nil, let kind = action["type"]?.text, let body = action[kind] { read.sender = owner(body["sender"] ?? body["executor"]) }
        }
        read.names = names
        read.changes = read.net.filter { abs($0.units) > 10_000_000 || !$0.asset.isEmpty }
        return read
    }

    private static let markets = ["stonfi": "STON.fi", "stonfiv2": "STON.fi", "dedust": "DeDust", "megatonfi": "Megaton", "tonco": "TONCO"]

    private func toncenter(_ hash: String) async throws -> ChainRead {
        let answer = try await web.get("https://toncenter.com/api/v3/actions?tx_hash=\(hash)&limit=20")
        guard let actions = answer["actions"]?.list else { throw ChainProblem.noAnswer }
        guard let first = actions.first else { throw ChainProblem.notFound }
        var read = ChainRead(date: first["end_utime"]?.moment)
        if first["success"]?.flag == false { read.status = .failed(reason: nil) }
        for action in actions where action["success"]?.flag != false {
            guard let details = action["details"] else { continue }
            func who(_ field: String) -> String? { details[field]?.text.map(Self.friendly) }
            switch action["type"]?.text {
            case "ton_transfer": read.move("", details["value"]?.amount ?? 0, from: who("source"), to: who("destination"))
            case "jetton_transfer": if let asset = who("asset") { read.move(asset, details["amount"]?.amount ?? 0, from: who("sender"), to: who("receiver")) }
            case "jetton_swap":
                let user = details.at("dex_incoming_transfer.source")?.text.map(Self.friendly)
                read.move(who("asset_in") ?? "", details.at("dex_incoming_transfer.amount")?.amount ?? 0, from: user, to: nil)
                read.move(who("asset_out") ?? "", details.at("dex_outgoing_transfer.amount")?.amount ?? 0, from: nil, to: user)
            default: continue
            }
            read.sender = read.sender ?? who("source") ?? who("sender")
        }
        read.unknowns.append(String(localized: "Read from a second source, without fees."))
        return read
    }

    /// "0:b113..." to "EQCx...".
    static func friendly(_ raw: String) -> String {
        let parts = raw.split(separator: ":")
        guard parts.count == 2, let chain = Int8(parts[0]), let body = Data(hex: String(parts[1])), body.count == 32 else { return raw }
        var bytes = Data([0x11, UInt8(bitPattern: chain)]) + body
        var sum: UInt16 = 0
        for byte in bytes {
            sum ^= UInt16(byte) << 8
            for _ in 0..<8 { sum = sum & 0x8000 != 0 ? sum << 1 ^ 0x1021 : sum << 1 }
        }
        bytes += [UInt8(sum >> 8), UInt8(sum & 0xFF)]
        return bytes.base64EncodedString().replacing("+", with: "-").replacing("/", with: "_")
    }

    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] {
        var found: [String: ChainRead.Token] = [:]
        for contract in contracts.prefix(3) {
            let facts = try? await web.get("https://tonapi.io/v2/jettons/\(contract)", keep: .seconds(3600))["metadata"]
            if let facts { found[contract] = .init(symbol: Foreign.symbol(facts["symbol"]?.text), decimals: facts["decimals"]?.whole) }
        }
        return found
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let account = try await web.get("https://tonapi.io/v2/accounts/\(address)")
        guard let units = account["balance"]?.amount else { throw ChainProblem.noAnswer }
        var place = ChainPlace(holdings: units > 0 ? [.init(asset: "", units: units)] : [], name: Foreign.line(account["name"]?.text, most: 24), isContract: account["is_wallet"]?.flag.map { !$0 })
        place.isNew = account["status"]?.text == "nonexist"
        if account["is_scam"]?.flag == true { place.warnings.append(String(localized: "This address is publicly marked as a scam.")) }
        for row in (try? await web.get("https://tonapi.io/v2/accounts/\(address)/jettons?currencies=usd"))?["balances"]?.list ?? [] {
            // Whoever wants to can send somebody a coin. The ones nobody vouches for are left out.
            guard row.at("jetton.verification")?.text == "whitelist", let contract = row.at("jetton.address")?.text.map(Self.friendly), let units = row["balance"]?.amount, units > 0 else { continue }
            place.holdings.append(.init(asset: contract, units: units, token: .init(symbol: Foreign.symbol(row.at("jetton.symbol")?.text), decimals: row.at("jetton.decimals")?.whole)))
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        (try await web.get("https://tonapi.io/v2/accounts/\(address)/events?limit=\(count)")["events"]?.list ?? []).compactMap { $0["event_id"]?.text }
    }
}

struct StellarReader: ChainReader {
    let web: Web
    private static let base = "https://horizon.stellar.org"

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        async let effects = web.get("\(Self.base)/transactions/\(hash)/effects?limit=100")
        let tx: JSON
        do { tx = try await web.get("\(Self.base)/transactions/\(hash)") } catch Web.Problem.refused(404) { throw ChainProblem.notFound }
        guard let from = tx["source_account"]?.text else { throw ChainProblem.noAnswer }
        var read = ChainRead(date: tx["created_at"]?.text.flatMap(Date.init(iso:)), sender: from, fee: tx["fee_charged"]?.amount)
        guard tx["successful"]?.flag == true else {
            read.status = .failed(reason: nil)
            return read
        }
        let rows = try await effects.at("_embedded.records")?.list ?? []
        // A payment by way of other coins lists every trade on the way, and only its two ends are somebody's money.
        let hasPayments = rows.contains { ["account_debited", "account_credited"].contains($0["type"]?.text) }
        func add(_ row: JSON, _ owner: String?, _ prefix: String, _ amount: String, _ sign: Decimal) {
            guard let owner, let whole = row[amount]?.fraction else { return }
            var asset = ""
            if row[prefix + "asset_type"]?.text != "native" {
                guard let code = row[prefix + "asset_code"]?.text, let issuer = row[prefix + "asset_issuer"]?.text else { return }
                asset = "\(code)-\(issuer)"
                read.tokens[asset] = .init(symbol: Foreign.symbol(code), decimals: 7)
            }
            read.changes.append(.init(owner: owner, asset: asset, units: whole.shifted(-7) * sign))
        }
        for row in rows {
            let owner = row["account"]?.text ?? row["contract"]?.text
            switch row["type"]?.text {
            case "account_credited", "contract_credited": add(row, owner, "", "amount", 1)
            case "account_debited", "contract_debited":
                add(row, owner, "", "amount", -1)
                // One account can carry out a payment for another. It is about the one that paid.
                if let owner, !rows.contains(where: { $0["account"]?.text == from && $0["amount"] != nil }) { read.sender = owner }
            case "account_created": if let owner, let whole = row["starting_balance"]?.fraction { read.changes.append(.init(owner: owner, asset: "", units: whole.shifted(-7))) }
            case "trade" where !hasPayments:
                add(row, owner, "sold_", "sold_amount", -1)
                add(row, owner, "bought_", "bought_amount", 1)
            default: continue
            }
        }
        read.changes = read.net
        return read
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let account: JSON
        do { account = try await web.get("\(Self.base)/accounts/\(address)") } catch Web.Problem.refused(404) { return ChainPlace(isNew: true) }
        var place = ChainPlace(isContract: false)
        for row in account["balances"]?.list ?? [] {
            guard let units = row["balance"]?.fraction?.shifted(-7), units > 0 else { continue }
            if row["asset_type"]?.text == "native" { place.holdings.append(.init(asset: "", units: units)) } else if let code = row["asset_code"]?.text, let issuer = row["asset_issuer"]?.text {
                place.holdings.append(.init(asset: "\(code)-\(issuer)", units: units, token: .init(symbol: Foreign.symbol(code), decimals: 7)))
            }
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        (try await web.get("\(Self.base)/accounts/\(address)/transactions?order=desc&limit=\(count)").at("_embedded.records")?.list ?? []).compactMap { $0["hash"]?.text }
    }
}
