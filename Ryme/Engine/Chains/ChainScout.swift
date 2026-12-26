import Foundation

/// Explains what somebody pasted: a link, a hash or an address. It finds the chain, works out who gained and lost what,
/// names and prices it, and says what could not be found out.
struct ChainScout: Sendable {
    enum Found: Equatable, Sendable {
        case transaction(ChainStory)
        case address(AddressStory)
    }

    enum Problem: Error, Equatable {
        /// Nothing in the text looks like a hash or an address.
        case nothingThere
        /// No chain that was asked knows it. The silent ones gave no answer, so it can still be on one of those.
        case notFound(asked: [Chain], silent: [Chain])
    }

    var web = Web.shared
    /// The wallet's own addresses, so a story about them is told to its owner.
    var mine: Set<String> = []
    /// How long to look for the chain before saying who has not answered.
    var patience: Duration = .seconds(9)

    func look(_ text: String, on chain: Chain? = nil) async throws -> Found {
        let refs = ChainRef.find(in: text, on: chain)
        guard !refs.isEmpty else { throw Problem.nothingThere }
        let homes = refs.first { $0.kind == .address }
        if let homes, mine.contains(homes.id) { return .address(try await address(homes.id, on: homes.chains)) }
        if let deposit = refs.first(where: { $0.kind == .deposit }) { return .transaction(try await IntentsReader(web: web).story(deposit.id, names: self)) }
        let asks = refs.filter { $0.kind == .transaction }.flatMap { ref in ref.chains.map { (ref.id, $0) } }
        var silent: [Chain] = []
        if !asks.isEmpty {
            switch await find(asks) {
            case .success(let (read, hash, chain)): return .transaction(await story(read, hash, on: chain))
            case .failure(let quiet): silent = quiet.chains
            }
        }
        if let homes { return .address(try await address(homes.id, on: homes.chains)) }
        throw Problem.notFound(asked: asks.map(\.1), silent: silent)
    }

    func reader(_ chain: Chain) -> any ChainReader {
        switch chain {
        case .eth, .base, .arb, .op, .pol, .avax, .bsc: EVMReader(web: web)
        case .sol: SolanaReader(web: web)
        case .near: NearReader(web: web)
        case .btc, .ltc, .doge, .bch, .zec: CashReader(web: web)
        case .cardano: CardanoReader(web: web)
        case .tron: TronReader(web: web)
        case .xrp: RippleReader(web: web)
        case .ton: TonReader(web: web)
        case .stellar: StellarReader(web: web)
        case .sui: SuiReader(web: web)
        case .aptos: AptosReader(web: web)
        case .hyperliquid: HyperliquidReader(web: web)
        }
    }

    private struct Silent: Error { let chains: [Chain] }

    /// Asks every chain it could be on at once. The first one that knows it wins.
    private func find(_ asks: [(String, Chain)]) async -> Result<(ChainRead, String, Chain), Silent> {
        await withTaskGroup(of: (Int, Result<ChainRead, any Error>)?.self) { group in
            for (index, (hash, chain)) in asks.enumerated() {
                group.addTask { do { return (index, .success(try await reader(chain).transaction(hash, on: chain))) } catch { return (index, .failure(error)) } }
            }
            group.addTask { try? await Task.sleep(for: patience); return nil }
            var waiting = Set(asks.indices), silent: [Chain] = []
            while !waiting.isEmpty, let next = await group.next(), let (index, answer) = next {
                waiting.remove(index)
                switch answer {
                case .success(let read):
                    group.cancelAll()
                    return .success((read, asks[index].0, asks[index].1))
                case .failure(let error): if error as? ChainProblem != .notFound { silent.append(asks[index].1) }
                }
            }
            group.cancelAll()
            return .failure(Silent(chains: silent + waiting.sorted().map { asks[$0].1 }))
        }
    }

    // MARK: What a coin is

    struct Fact: Sendable {
        var symbol: String, decimals: Int
        var coin: WalletCoin.ID?
        var price: Decimal?
        var isCollectible = false
        /// Calls itself like one of the app's coins and is not.
        var isPretender = false
    }

    /// Each thing by what it is on its chain. A name only counts once the contract has said who it is.
    func facts(_ assets: [String], _ said: [String: ChainRead.Token], on chain: Chain, at date: Date?) async -> [String: Fact] {
        var facts: [String: Fact] = [:], keys: [String: String] = [:]
        for asset in Set(assets) {
            if asset.isEmpty {
                facts[asset] = Fact(symbol: chain.coin.symbol, decimals: chain.coin.decimals, coin: CoinTable.coin(chain.coin.symbol)?.id)
                keys[asset] = chain.coin.price
            } else if let known = KnownToken.find(asset, on: chain) {
                facts[asset] = Fact(symbol: known.symbol, decimals: known.decimals, coin: known.symbol)
                keys[asset] = PastPrices.key(known.symbol)
            } else if asset == EVMReader.wrapped(chain) {
                facts[asset] = Fact(symbol: "W" + chain.coin.symbol, decimals: chain.coin.decimals)
                keys[asset] = chain.coin.price
            } else if asset.contains(":"), let coin = CoinTable.coin(holding: asset), let decimals = coin.assets.first(where: { $0.id == asset })?.decimals {
                facts[asset] = Fact(symbol: coin.symbol, decimals: decimals, coin: coin.id)
                keys[asset] = PastPrices.key(coin.id)
            } else if chain == .hyperliquid, ["usd", "USDC"].contains(asset) {
                facts[asset] = Fact(symbol: "USDC", decimals: asset == "usd" ? 6 : 8, coin: "USDC")
                keys[asset] = PastPrices.key("USDC")
            } else if let prefix = chain.pricePrefix, said[asset]?.isCollectible != true, !asset.hasPrefix("nep") { keys[asset] = "\(prefix):\(asset)" }
        }
        let quotes = await PastPrices(web: web).quotes(keys.values.sorted(), at: date)
        var open: [String] = []
        for asset in Set(assets) {
            let quote = keys[asset].flatMap { quotes[$0] }
            if facts[asset] != nil { facts[asset]!.price = quote?.price; continue }
            let token = said[asset]
            if token?.isCollectible == true { facts[asset] = Fact(symbol: token?.symbol ?? "NFT", decimals: 0, isCollectible: true) } else if let decimals = token?.decimals ?? quote?.decimals, let symbol = token?.symbol ?? quote?.symbol {
                facts[asset] = Fact(symbol: symbol, decimals: decimals, price: quote?.price)
            } else { open.append(asset) }
        }
        if !open.isEmpty {
            let told = await reader(chain).tokens(open.sorted(), on: chain)
            for asset in open {
                guard let decimals = said[asset]?.decimals ?? told[asset]?.decimals ?? keys[asset].flatMap({ quotes[$0] })?.decimals else { continue }
                facts[asset] = Fact(symbol: told[asset]?.symbol ?? said[asset]?.symbol ?? String(localized: "unnamed token"), decimals: decimals, price: keys[asset].flatMap { quotes[$0] }?.price)
            }
        }
        let real = Set(CoinTable.all.map { Foreign.folded($0.symbol) })
        for (asset, fact) in facts where fact.coin == nil && fact.price == nil && !fact.isCollectible && !asset.hasPrefix("nep") && asset != EVMReader.wrapped(chain) && real.contains(Foreign.folded(fact.symbol)) {
            facts[asset]!.isPretender = true
        }
        return facts
    }

    // MARK: A transaction

    func story(_ read: ChainRead, _ hash: String, on chain: Chain, about subject: String? = nil) async -> ChainStory {
        let net = read.net
        async let tags = reader(chain).tags(([read.contract].compactMap { $0 } + net.map(\.owner)).uniqued(12), on: chain)
        let facts = await facts(net.map(\.asset) + [""], read.tokens, on: chain, at: read.date)
        let named = read.names.merging(await tags.compactMapValues(\.name)) { own, _ in own }
        struct Row { let owner: String, fact: Fact, amount: Decimal; var worth: Decimal? { fact.price.map { $0 * amount } } }
        var rows = net.compactMap { change in facts[change.asset].map { Row(owner: change.owner, fact: $0, amount: change.units.shifted($0.decimals)) } }
        var unknowns = read.unknowns
        // A coin held as several assets is one coin to a person.
        rows = rows.reduce(into: [Row]()) { merged, row in
            if row.fact.coin != nil, let index = merged.firstIndex(where: { $0.owner == row.owner && $0.fact.coin == row.fact.coin }) {
                merged[index] = Row(owner: row.owner, fact: merged[index].fact, amount: merged[index].amount + row.amount)
            } else { merged.append(row) }
        }.filter { $0.amount != 0 }
        if net.contains(where: { facts[$0.asset] == nil }) { unknowns.append(String(localized: "Something moved that has no name or size anybody could look up.")) }
        for fact in facts.values where fact.isPretender { unknowns.append(String(localized: "The \(fact.symbol) here is not the \(fact.symbol) in your wallet. It only uses the name.")) }

        func size(_ owner: String) -> Decimal { rows.filter { $0.owner == owner }.reduce(0) { $0 + abs($1.worth ?? 0) } }
        let owners = rows.map(\.owner).uniqued(rows.count)
        let trader = owners.filter { owner in rows.contains { $0.owner == owner && $0.amount < 0 } && rows.contains { $0.owner == owner && $0.amount > 0 } }.max { size($0) < size($1) }
        let hero = subject.flatMap { owners.contains(chain.plain($0)) ? chain.plain($0) : nil } ?? owners.first(where: mine.contains)
            ?? read.sender.flatMap { owners.contains($0) ? $0 : nil } ?? trader ?? owners.max { size($0) < size($1) }
        // Whose story it is comes first, what was given before what was got, then the bigger ones.
        rows.sort { a, b in
            if (a.owner == hero) != (b.owner == hero) { return a.owner == hero }
            if a.owner == hero, (a.amount < 0) != (b.amount < 0) { return a.amount < 0 }
            return abs(a.worth ?? 0) > abs(b.worth ?? 0)
        }
        func name(_ owner: String) -> String? { mine.contains(owner) ? String(localized: "You") : named[owner] }
        let fee = read.fee.map { $0.shifted(chain.coin.decimals) }
        let place = read.contract.flatMap { named[$0] }
        let telling = Telling(
            chain: chain, read: read, hero: hero, isMine: hero.map(mine.contains) ?? false, place: place,
            isService: read.contract.map { contract in !net.contains { $0.asset == contract } } ?? false, name: { name($0) ?? chain.pretty($0).shortAddress }
        )
        let sentence = telling.sentence(rows.map { row in
            .init(owner: row.owner, symbol: row.fact.symbol, amount: row.amount, worth: row.worth, isCoin: row.fact.symbol == chain.coin.symbol, isCollectible: row.fact.isCollectible)
        })
        var story = ChainStory(
            network: chain.shown, hash: hash, status: read.status, date: read.date, sentence: sentence,
            changes: rows.prefix(8).map { row in
                ChainStory.Change(owner: chain.pretty(row.owner), ownerName: name(row.owner), symbol: row.fact.symbol, coin: row.fact.coin, amount: row.amount, worth: row.worth.map { abs($0).rounded(2, .plain) })
            },
            more: max(0, rows.count - 8), fee: fee, feeSymbol: fee == nil ? nil : chain.coin.symbol, feeWorth: fee.flatMap { fee in facts[""]?.price.map { $0 * fee } },
            method: read.method, contract: read.contract.map(chain.pretty), page: chain.page(hash), unknowns: unknowns.uniqued(4)
        )
        story.contractName = place
        return story
    }

    // MARK: An address

    func address(_ address: String, on chains: [Chain]) async throws -> AddressStory {
        let places = await withTaskGroup(of: (Chain, ChainPlace, [(ChainHolding, Fact)])?.self) { group in
            for chain in chains {
                group.addTask {
                    guard let place = try? await reader(chain).place(address, on: chain) else { return nil }
                    let facts = await facts(place.holdings.map(\.asset), place.holdings.reduce(into: [:]) { $0[$1.asset] = $1.token }, on: chain, at: nil)
                    return (chain, place, place.holdings.compactMap { row in facts[row.asset].map { (row, $0) } })
                }
            }
            var found: [(Chain, ChainPlace, [(ChainHolding, Fact)])] = []
            for await row in group { if let row { found.append(row) } }
            return found
        }
        guard !places.isEmpty else { throw Problem.notFound(asked: chains, silent: chains) }
        func worth(_ rows: [(ChainHolding, Fact)]) -> Decimal {
            rows.reduce(0) { sum, row in sum + (row.0.worth ?? row.1.price.map { $0 * row.0.units.shifted(row.1.decimals) } ?? 0) }
        }
        // Seven chains share one form of address. The story is about the one that is used most, and names the others.
        let order = places.sorted { a, b in
            let (x, y) = (worth(a.2), worth(b.2))
            return x == y ? chains.firstIndex(of: a.0)! < chains.firstIndex(of: b.0)! : x > y
        }
        let (chain, place, _) = order[0], isShared = chains.count > 1
        async let tag = reader(chain).tags([chain.plain(address)], on: chain)[chain.plain(address)]
        async let dangers = dangers(of: address, on: chain)
        async let recent = recent(address, on: chain)
        let held = (isShared ? order.flatMap(\.2) : order[0].2).map { row, fact in
            let amount = row.units.shifted(fact.decimals), worth = row.worth ?? fact.price.map { price in price * amount }
            return AddressStory.Holding(symbol: fact.symbol, coin: fact.coin, amount: amount, worth: worth?.rounded(2, .plain))
        }
        // Anybody can send anybody a worthless coin with a loud name. Those are counted and not shown.
        let known = Self.together(held).filter { $0.worth != nil || $0.coin != nil }.sorted { $0.worth ?? 0 > $1.worth ?? 0 }
        var warnings = place.warnings + (await dangers)
        let label = await tag
        if label?.isBad == true { warnings.append(String(localized: "This address is publicly marked as a scam.")) }
        let isMine = mine.contains(address)
        var story = AddressStory(
            network: chain.shown, address: chain.pretty(address), name: isMine ? String(localized: "Your wallet") : place.name ?? label?.name, holdings: Array(known.prefix(8)),
            recent: await recent, warnings: warnings.uniqued(4), page: chain.addressPage(address)
        )
        story.more = max(0, known.count - 8) + held.count - Self.together(held).count
        story.unpriced = Self.together(held).count - known.count
        story.alsoOn = order.dropFirst().filter { worth($0.2) > 1 }.map(\.0.shown)
        story.isContract = place.isContract
        story.isUnused = places.allSatisfy(\.1.isNew)
        return story
    }

    /// The same coin on several chains, or in several accounts, is one line.
    private static func together(_ rows: [AddressStory.Holding]) -> [AddressStory.Holding] {
        var sums: [String: AddressStory.Holding] = [:], order: [String] = []
        for (index, row) in rows.enumerated() {
            let key = row.coin ?? "\(row.symbol) \(index)"
            guard let old = sums[key] else { sums[key] = row; order.append(key); continue }
            let worth = old.worth.flatMap { a in row.worth.map { a + $0 } } ?? old.worth ?? row.worth
            sums[key] = .init(symbol: old.symbol, coin: old.coin, amount: old.amount + row.amount, worth: worth)
        }
        return order.compactMap { sums[$0] }
    }

    private func recent(_ address: String, on chain: Chain) async -> [ChainStory] {
        guard let hashes = try? await reader(chain).latest(address, on: chain, count: 3) else { return [] }
        return await withTaskGroup(of: (Int, ChainStory)?.self) { group in
            for (index, text) in hashes.prefix(3).enumerated() {
                guard let hash = chain.hash(text) else { continue }
                group.addTask {
                    guard let read = try? await reader(chain).transaction(hash, on: chain) else { return nil }
                    return (index, await story(read, hash, on: chain, about: address))
                }
            }
            var found: [(Int, ChainStory)] = []
            for await row in group { if let row { found.append(row) } }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    /// Public lists of stolen money, scams and sanctions. Silence means nobody has reported it, and not that it is safe.
    func dangers(of address: String, on chain: Chain) async -> [String] {
        let ids: [Chain: Int] = [.eth: 1, .base: 8453, .arb: 42161, .op: 10, .pol: 137, .bsc: 56, .avax: 43114]
        guard let id = ids[chain], address.wholeMatch(of: /0x[0-9a-fA-F]{40}/) != nil,
              case .object(let marks)? = try? await web.get("https://api.gopluslabs.io/api/v1/address_security/\(address)?chain_id=\(id)", keep: .seconds(600), timeout: 3)["result"] else { return [] }
        func has(_ names: String...) -> Bool { names.contains { marks[$0]?.text == "1" } }
        var found: [String] = []
        if has("sanctioned") { found.append(String(localized: "This address is under sanctions.")) }
        if has("phishing_activities", "stealing_attack", "honeypot_related_address", "fake_token", "fake_kyc", "blackmail_activities") { found.append(String(localized: "People have reported this address for scams.")) }
        if has("cybercrime", "money_laundering", "financial_crime", "darkweb_transactions", "mixer") { found.append(String(localized: "This address is linked to stolen or laundered money.")) }
        return found
    }
}

/// Puts the moves into words. Only amounts that were worked out from the chain get in.
private struct Telling {
    struct Row { let owner: String, symbol: String, amount: Decimal, worth: Decimal?, isCoin: Bool, isCollectible: Bool }

    let chain: Chain
    let read: ChainRead
    let hero: String?
    let isMine: Bool
    /// The service that was used, where somebody knows its name.
    let place: String?
    /// It is not simply the contract of the coin that moved.
    let isService: Bool
    let name: (String) -> String

    func sentence(_ rows: [Row]) -> String {
        if let told = read.sentence { return told }
        if case .failed(let reason) = read.status {
            let why = reason.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }
            return why.map { String(localized: "Didn't go through: \($0). Only the fee was paid.") } ?? String(localized: "Didn't go through. Only the fee was paid.")
        }
        let own = rows.filter { $0.owner == hero }
        // Rent for an account and the like, next to the thing it was really about.
        func main(_ side: [Row]) -> [Row] { side.count > 1 ? side.filter { !($0.isCoin && abs($0.worth ?? 0) < 1) } : side }
        let gave = main(own.filter { $0.amount < 0 }), got = main(own.filter { $0.amount > 0 })
        let by = place.map { String(localized: " on \($0)") } ?? ""
        let others = rows.filter { $0.owner != hero }
        // Coins that work like cash come from many addresses at once, and those are one payer.
        let payers = rows.filter { $0.amount < 0 && $0.isCoin }, takers = rows.filter { $0.amount > 0 && $0.isCoin }
        if read.isCash, payers.count > 1, takers.count > 0, rows.allSatisfy(\.isCoin), !isMine {
            let total = "\(takers.reduce(0) { $0 + $1.amount }.coins) \(chain.coin.symbol)", place = takers.count == 1 ? name(takers[0].owner) : String(localized: "\(takers.count) addresses")
            return String(localized: "Sent \(total) from \(payers.count) addresses to \(place).")
        }
        switch (gave.count, got.count) {
        case (0, 0):
            let deed = read.method.map { String(localized: "Called \($0)") } ?? String(localized: "Used a contract")
            return read.contract == nil ? String(localized: "No coins moved.") : deed + (place.map { String(localized: " on \($0)") } ?? "") + String(localized: ". No coins moved.")
        case (1, 1):
            if Set([gave[0].symbol, got[0].symbol]) == [chain.coin.symbol, "W" + chain.coin.symbol] {
                return you(got[0].isCoin ? String(localized: "Unwrapped \(text(gave)).") : String(localized: "Wrapped \(text(gave))."))
            }
            return you(String(localized: "Swapped \(text(gave)) for \(text(got))\(by)."))
        case (_, 0):
            let takers = others.filter { row in row.amount > 0 && gave.contains { $0.symbol == row.symbol } }.map(\.owner).uniqued(rows.count)
            let verb = read.status == .pending ? String(localized: "Sending") : String(localized: "Sent")
            if takers.count == 1 { return you("\(verb) \(text(gave)) " + String(localized: "to \(name(takers[0])).")) }
            // A service that splits a payment up is still where it went.
            if takers.count > 1, isService, let place {
                return you("\(verb) \(text(gave)) " + String(localized: "through \(place)."))
            }
            if takers.isEmpty, let other = others.first(where: { $0.amount > 0 }), others.filter({ $0.amount > 0 }).count == 1 {
                return you("\(verb) \(text(gave)). " + String(localized: "\(name(other.owner)) got \(text([other]))."))
            }
            if takers.count > 1 { return you("\(verb) \(text(gave)) " + String(localized: "to \(takers.count) addresses.")) }
            return you("\(verb) \(text(gave))" + (place.map { String(localized: " to \($0)") } ?? "") + ".")
        case (0, _):
            let givers = others.filter { row in row.amount < 0 && got.contains { $0.symbol == row.symbol } }.map(\.owner).uniqued(rows.count)
            return you(String(localized: "Received \(text(got))") + (givers.count == 1 ? String(localized: " from \(name(givers[0]))") : by) + ".")
        default: return you(String(localized: "Gave \(text(gave)) and got \(text(got))\(by)."))
        }
    }

    /// "Sent 5 SOL" is told to its owner as "You sent 5 SOL".
    private func you(_ words: String) -> String { isMine ? String(localized: "You \(words.prefix(1).lowercased() + words.dropFirst())") : words }

    private func text(_ rows: [Row]) -> String {
        rows.prefix(3).map { row in row.isCollectible ? String(localized: "\(abs(row.amount).coins) \(row.symbol) collectible") : "\(abs(row.amount).coins) \(row.symbol)" }.formatted(.list(type: .and))
            + (rows.count > 3 ? String(localized: " and \(rows.count - 3) more") : "")
    }
}

/// A swap or a send as NEAR Intents knows it: by the one-time address it went through.
struct IntentsReader: Sendable {
    let web: Web

    func story(_ deposit: String, names scout: ChainScout) async throws -> ChainStory {
        guard deposit.wholeMatch(of: /[0-9A-Za-z_\-:.]{20,128}/) != nil else { throw ChainScout.Problem.nothingThere }
        let answer: JSON
        do { answer = try await web.get("https://1click.chaindefuser.com/v0/status?depositAddress=\(deposit)") } catch Web.Problem.refused(404) {
            throw ChainScout.Problem.notFound(asked: [.near], silent: [])
        } catch { throw ChainScout.Problem.notFound(asked: [], silent: [.near]) }
        guard let request = answer.at("quoteResponse.quoteRequest"), let word = answer["status"]?.text, let from = request["originAsset"]?.text, let into = request["destinationAsset"]?.text else {
            throw ChainScout.Problem.notFound(asked: [.near], silent: [])
        }
        let details = answer["swapDetails"], stage = SwapStatus.Stage(rawValue: word)
        let date = answer["updatedAt"]?.text.flatMap(Date.init(iso:))
        var read = ChainRead(date: date, sender: request["refundTo"]?.text, contract: Ledger.contract)
        let payer = request["refundTo"]?.text ?? deposit, taker = request["recipient"]?.text ?? payer
        let paid = details?["amountIn"]?.amount, got = details?["amountOut"]?.amount
        read.status = switch stage {
        case .done: .done
        case .refunded: .failed(reason: String(localized: "The swap could not be done, and the money went back"))
        case .failed: .failed(reason: nil)
        default: .pending
        }
        if stage == .done || stage == .processing {
            if let paid { read.move(from, paid, from: payer, to: nil) }
            if let got { read.move(into, got, from: nil, to: taker) }
        }
        read.names = [Ledger.contract: "NEAR Intents"]
        if stage == .waiting { read.sentence = String(localized: "Nothing has been sent to this one-time address yet.") }
        if stage == .refunded { read.sentence = String(localized: "The swap could not be done, so the money went back.") }
        let hash = details?.at("nearTxHashes")?.list?.last?.text ?? details?.at("nearTxHashes.0.hash")?.text ?? deposit
        var story = await scout.story(read, hash, on: .near)
        story.page = OneClick.page(deposit, memo: nil)
        return story
    }
}
