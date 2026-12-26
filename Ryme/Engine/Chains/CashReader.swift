import Foundation

/// Bitcoin and the chains made like it. A transaction there is coins going in and coins coming out.
struct CashReader: ChainReader {
    let web: Web

    private struct Coin: Sendable { let owner: String?, units: Decimal }

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        switch chain {
        case .btc: try await Self.first(of: [{ try await esplora("https://mempool.space/api", hash) }, { try await esplora("https://blockstream.info/api", hash) }])
        case .ltc: try await esplora("https://litecoinspace.org/api", hash)
        case .doge: try await Self.first(of: [{ try await blockcypher(hash) }, { try await blockchair(hash) }])
        case .bch: try await Self.first(of: [{ try await bigFan(hash) }, { try await haskoin(hash) }])
        default: try await Self.first(of: [{ try await zcash(hash) }, { try await zecblock(hash) }])
        }
    }

    private static func read(_ inputs: [Coin], _ outputs: [Coin], fee: Decimal?, date: Date?, isMined: Bool) -> ChainRead {
        var read = ChainRead(status: isMined ? .done : .pending, date: date, fee: fee, isCash: true)
        for coin in inputs { if let owner = coin.owner { read.changes.append(.init(owner: owner, asset: "", units: -coin.units)) } }
        for coin in outputs where coin.units > 0 { if let owner = coin.owner { read.changes.append(.init(owner: owner, asset: "", units: coin.units)) } }
        // Change goes back to where it came from, so only the whole says who paid. The fee came out of the biggest payer.
        read.changes = read.net.sorted { $0.units < $1.units }
        if let first = read.changes.first, first.units < 0 {
            read.sender = first.owner
            let paid = first.units + (fee ?? 0)
            if paid == 0 { read.changes.removeFirst() } else { read.changes[0] = .init(owner: first.owner, asset: "", units: paid) }
        }
        if read.changes.isEmpty, !inputs.isEmpty, !outputs.isEmpty { read.sentence = String(localized: "Moved coins back to the address they came from. Only the fee was paid.") }
        if Set(inputs.compactMap(\.owner)).count > 0, read.changes.filter({ $0.units > 0 }).count > 1 {
            read.unknowns.append(String(localized: "The chain doesn't say which of these was the payment and which was change."))
        }
        return read
    }

    /// Nil when a service says 404, which here means the chain has no such thing.
    private func page(_ address: String) async throws -> JSON {
        do { return try await web.get(address) } catch Web.Problem.refused(let code) where [400, 404, 422].contains(code) { throw ChainProblem.notFound }
    }

    // MARK: Sources

    private func esplora(_ base: String, _ hash: String) async throws -> ChainRead {
        let tx = try await page("\(base)/tx/\(hash)")
        guard let ins = tx["vin"]?.list, let outs = tx["vout"]?.list else { throw ChainProblem.noAnswer }
        func coin(_ row: JSON?) -> Coin { Coin(owner: row?["scriptpubkey_address"]?.text, units: row?["value"]?.amount ?? 0) }
        return Self.read(ins.map { coin($0["prevout"]) }, outs.map { coin($0) }, fee: tx["fee"]?.amount, date: tx.at("status.block_time")?.moment, isMined: tx.at("status.confirmed")?.flag == true)
    }

    private func blockcypher(_ hash: String) async throws -> ChainRead {
        let tx = try await page("https://api.blockcypher.com/v1/doge/main/txs/\(hash)?limit=50&includeHex=false")
        guard let ins = tx["inputs"]?.list, let outs = tx["outputs"]?.list, tx["vin_sz"]?.whole ?? 0 <= ins.count, tx["vout_sz"]?.whole ?? 0 <= outs.count else { throw ChainProblem.noAnswer }
        return Self.read(
            ins.map { Coin(owner: $0["addresses"]?[0]?.text, units: $0["output_value"]?.amount ?? 0) }, outs.map { Coin(owner: $0["addresses"]?[0]?.text, units: $0["value"]?.amount ?? 0) },
            fee: tx["fees"]?.amount, date: tx["confirmed"]?.text.flatMap(Date.init(iso:)), isMined: tx["confirmations"]?.whole ?? 0 > 0
        )
    }

    private func blockchair(_ hash: String) async throws -> ChainRead {
        guard let tx = try await page("https://api.blockchair.com/dogecoin/dashboards/transaction/\(hash)").at("data")?[hash], let facts = tx["transaction"] else { throw ChainProblem.notFound }
        func coin(_ row: JSON) -> Coin { Coin(owner: row["recipient"]?.text, units: row["value"]?.amount ?? 0) }
        return Self.read((tx["inputs"]?.list ?? []).map(coin), (tx["outputs"]?.list ?? []).map(coin), fee: facts["fee"]?.amount, date: Self.date(facts["time"]?.text), isMined: facts["block_id"]?.whole ?? -1 > 0)
    }

    /// "2026-12-20 04:36:58", in UTC.
    private static func date(_ text: String?) -> Date? { text.flatMap { Date(iso: $0.replacing(" ", with: "T") + "Z") } }

    private func haskoin(_ hash: String) async throws -> ChainRead {
        let tx = try await page("https://api.blockchain.info/haskoin-store/bch/transaction/\(hash)")
        guard let ins = tx["inputs"]?.list, let outs = tx["outputs"]?.list, tx["deleted"]?.flag != true else { throw ChainProblem.noAnswer }
        func coin(_ row: JSON) -> Coin { Coin(owner: row["address"]?.text, units: row["value"]?.amount ?? 0) }
        return Self.read(ins.map(coin), outs.map(coin), fee: tx["fee"]?.amount, date: tx["time"]?.moment, isMined: tx.at("block.height") != nil)
    }

    private func bigFan(_ hash: String) async throws -> ChainRead {
        let tx = try await page("https://rest1.biggestfan.net/v2/transaction/details/\(hash)")
        guard let ins = tx["vin"]?.list, let outs = tx["vout"]?.list else { throw ChainProblem.noAnswer }
        func units(_ value: JSON?) -> Decimal { (value?.fraction ?? 0).shifted(-8).rounded(0, .plain) }
        return Self.read(
            ins.map { Coin(owner: $0["cashAddress"]?.text, units: units($0["value"])) }, outs.map { Coin(owner: $0.at("scriptPubKey.cashAddrs.0")?.text, units: units($0["value"])) },
            fee: tx["fees"].map(units), date: tx["blocktime"]?.moment, isMined: tx["confirmations"]?.whole ?? 0 > 0
        )
    }

    private func zcash(_ hash: String) async throws -> ChainRead {
        let tx = try await page("https://mainnet.zcashexplorer.app/api/v1/tx/\(hash)")
        guard let ins = tx["transparent_in"]?.list, let outs = tx["transparent_out"]?.list else { throw ChainProblem.noAnswer }
        func coin(_ row: JSON) -> Coin { Coin(owner: row["address"]?.text, units: row["value_zat"]?.amount ?? 0) }
        return Self.hidden(Self.read(ins.map(coin), outs.map(coin), fee: tx["fee_zat"]?.amount, date: tx["time"]?.moment, isMined: tx["status"]?.text == "confirmed"), ins.map(coin), outs.map(coin))
    }

    private func zecblock(_ hash: String) async throws -> ChainRead {
        guard let tx = try await page("https://api.zecblock.com/v1/transactions/\(hash)")["data"], let ins = tx["inputs"]?.list, let outs = tx["outputs"]?.list else { throw ChainProblem.noAnswer }
        func coin(_ row: JSON) -> Coin { Coin(owner: row["address"]?.text, units: row["valueZat"]?.amount ?? row["value"]?.amount ?? 0) }
        return Self.hidden(
            Self.read(ins.map(coin), outs.map(coin), fee: tx["feeZat"]?.amount, date: tx["blockTime"]?.moment, isMined: tx["status"]?.text == "confirmed"), ins.map(coin), outs.map(coin)
        )
    }

    /// Zcash can hide who paid, who got it and how much. What it shows is only the part that came in or went out in the open.
    private static func hidden(_ read: ChainRead, _ inputs: [Coin], _ outputs: [Coin]) -> ChainRead {
        var read = read
        let shown = inputs.reduce(0) { $0 + $1.units } - outputs.reduce(0) { $0 + $1.units } - (read.fee ?? 0)
        if inputs.isEmpty, outputs.isEmpty {
            read.sentence = String(localized: "A private Zcash payment. Who paid, who got it and how much are hidden, and nobody can look that up.")
        } else if shown > 0 {
            read.unknowns.append(String(localized: "\(shown.shifted(8).coins) ZEC went into the hidden part of Zcash. Where it went from there can't be seen."))
        } else if shown < 0 {
            read.unknowns.append(String(localized: "\((-shown).shifted(8).coins) ZEC came out of the hidden part of Zcash. Who sent it can't be seen."))
        }
        return read
    }

    // MARK: An address

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        let (units, count): (Decimal?, Int?) = switch chain {
        case .btc: try await Self.first(of: [{ try await esploraBalance("https://mempool.space/api", address) }, { try await esploraBalance("https://blockstream.info/api", address) }])
        case .ltc: try await esploraBalance("https://litecoinspace.org/api", address)
        case .doge:
            try await { let row = try await page("https://api.blockcypher.com/v1/doge/main/addrs/\(address)/balance"); return (row["final_balance"]?.amount, row["final_n_tx"]?.whole) }()
        case .bch:
            try await {
                let row = try await page("https://api.blockchain.info/haskoin-store/bch/address/\(Self.cash(address))/balance")
                return ((row["confirmed"]?.amount ?? 0) + (row["unconfirmed"]?.amount ?? 0), row["txs"]?.whole)
            }()
        default:
            try await { let row = try await page("https://mainnet.zcashexplorer.app/api/v1/address/\(address)"); return (row["balance_zat"]?.amount, row["received_zat"]?.amount == 0 ? 0 : nil) }()
        }
        guard let units else { throw ChainProblem.noAnswer }
        return ChainPlace(holdings: units > 0 ? [.init(asset: "", units: units)] : [], isContract: false, isNew: count == 0 && units == 0)
    }

    private func esploraBalance(_ base: String, _ address: String) async throws -> (Decimal?, Int?) {
        let row = try await page("\(base)/address/\(address)")
        func sum(_ part: String) -> Decimal? { row[part]?["funded_txo_sum"]?.amount.flatMap { funded in row[part]?["spent_txo_sum"]?.amount.map { funded - $0 } } }
        guard let mined = sum("chain_stats") else { throw ChainProblem.noAnswer }
        return (mined + (sum("mempool_stats") ?? 0), (row.at("chain_stats.tx_count")?.whole ?? 0) + (row.at("mempool_stats.tx_count")?.whole ?? 0))
    }

    private static func cash(_ address: String) -> String { address.hasPrefix("bitcoincash:") ? address : "bitcoincash:" + address }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        switch chain {
        case .btc, .ltc:
            let base = chain == .btc ? "https://mempool.space/api" : "https://litecoinspace.org/api"
            return (try await page("\(base)/address/\(address)/txs").list ?? []).prefix(count).compactMap { $0["txid"]?.text }
        case .doge:
            return (try await page("https://api.blockcypher.com/v1/doge/main/addrs/\(address)?limit=\(count * 2)")["txrefs"]?.list ?? []).compactMap { $0["tx_hash"]?.text }.uniqued(count)
        case .bch:
            return (try await page("https://api.blockchain.info/haskoin-store/bch/address/\(Self.cash(address))/transactions?limit=\(count)").list ?? []).compactMap { $0["txid"]?.text }
        default:
            return (try await page("https://api.zecblock.com/v1/addresses/\(address)").at("data.transactions")?.list ?? []).prefix(count).compactMap { $0["txid"]?.text }
        }
    }
}

extension Array where Element: Hashable {
    /// The first ones, each once.
    func uniqued(_ most: Int) -> [Element] {
        var seen: Set<Element> = []
        return Array(filter { seen.insert($0).inserted }.prefix(most))
    }
}

struct CardanoReader: ChainReader {
    let web: Web
    private static let base = "https://api.koios.rest/api/v1"

    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead {
        let ask: JSON = ["_tx_hashes": [.string(hash)], "_inputs": true, "_metadata": false, "_assets": true, "_withdrawals": false, "_certs": false, "_scripts": false, "_bytecode": false]
        guard let tx = try await web.post("\(Self.base)/tx_info", ask, timeout: 12)[0] else { throw ChainProblem.notFound }
        guard let ins = tx["inputs"]?.list, let outs = tx["outputs"]?.list else { throw ChainProblem.noAnswer }
        var read = ChainRead(date: tx["tx_timestamp"]?.moment, isCash: true)
        read.fee = tx["fee"]?.amount
        // One wallet has many addresses there, held together by one staking key.
        var faces: [String: String] = [:]
        for (rows, sign) in [(ins, Decimal(-1)), (outs, Decimal(1))] {
            for row in rows {
                guard let address = row.at("payment_addr.bech32")?.text else { continue }
                let key = row["stake_addr"]?.text ?? address, owner = faces[key] ?? address
                faces[key] = owner
                if let units = row["value"]?.amount { read.changes.append(.init(owner: owner, asset: "", units: units * sign)) }
                for token in row["asset_list"]?.list ?? [] {
                    guard let policy = token["policy_id"]?.text, let units = token["quantity"]?.amount else { continue }
                    let name = token["asset_name"]?.text ?? "", asset = policy + name
                    read.tokens[asset] = .init(symbol: Foreign.symbol(Data(hex: name).flatMap { String(data: $0.drop { $0 == 0 || $0 == 0x0D || $0 == 0xE1 || $0 == 0x40 }, encoding: .utf8) }), decimals: token["decimals"]?.whole)
                    read.changes.append(.init(owner: owner, asset: asset, units: units * sign))
                }
            }
        }
        read.changes = read.net
        // The one who paid the fee is the one whose ADA does not add up without it.
        let spenders = Set(ins.compactMap { $0["stake_addr"]?.text ?? $0.at("payment_addr.bech32")?.text }.compactMap { faces[$0] })
        if let payer = read.changes.filter({ $0.asset.isEmpty && $0.units < 0 && spenders.contains($0.owner) }).min(by: { $0.units < $1.units }) ?? nil {
            read.sender = payer.owner
            read.changes = read.changes.compactMap { change in
                guard change == payer else { return change }
                let units = change.units + (read.fee ?? 0)
                return units == 0 ? nil : .init(owner: change.owner, asset: "", units: units)
            }
        }
        return read
    }

    func place(_ address: String, on chain: Chain) async throws -> ChainPlace {
        async let tokens = try? web.post("\(Self.base)/address_assets", ["_addresses": [.string(address)]])
        guard let rows = try await web.post("\(Self.base)/address_info?select=address,balance,script_address", ["_addresses": [.string(address)]]).list else { throw ChainProblem.noAnswer }
        guard let row = rows.first else { return ChainPlace(isNew: true) }
        var place = ChainPlace(isContract: row["script_address"]?.flag)
        if let units = row["balance"]?.amount, units > 0 { place.holdings.append(.init(asset: "", units: units)) }
        for token in (await tokens?.list ?? []).prefix(20) {
            guard let policy = token["policy_id"]?.text, let units = token["quantity"]?.amount else { continue }
            let name = token["asset_name"]?.text ?? ""
            place.holdings.append(.init(asset: policy + name, units: units, token: .init(symbol: Foreign.symbol(Data(hex: name).flatMap { String(data: $0, encoding: .utf8) }), decimals: token["decimals"]?.whole)))
        }
        return place
    }

    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String] {
        (try await web.post("\(Self.base)/address_txs?order=block_height.desc&limit=\(count)", ["_addresses": [.string(address)]]).list ?? []).compactMap { $0["tx_hash"]?.text }
    }
}
