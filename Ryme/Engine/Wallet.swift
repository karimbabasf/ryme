import Foundation
import WalletCore

/// Everything the screens need: balances, charts, offers, deposits and what became of them. The secret itself stays
/// in the vault, and only `confirm` and `bringInNear` ever ask it to sign.
actor Wallet {
    struct Parts: Sendable {
        var vault = Vault()
        var oneClick = OneClick()
        var ledger = Ledger()
        var markets = Hyperliquid()
        var dollars = Kraken()
        /// What is asked about a TON address before a send to it.
        var web = Web.shared
        var store = ActivityStore()
        var fee = Fee.ryme
        /// The last good balances, for when a new read fails.
        var sheet = URL.applicationSupportDirectory.appending(path: "balances.json")
        var pause: @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
        /// One that nobody can set back.
        var clock: @Sendable () -> ContinuousClock.Instant = { .now }
        /// What NEAR Intents has closed. It says so, and nothing in here ever asks it.
        var status = StatusPage()
        /// How long somebody who approved waits for 1Click's word before they see the move as it is.
        var patience = Duration.seconds(2)
        /// Where the book of moves is kept, how it is asked, and how long an approval waits for it.
        var server = Config.guardedServer
        var door = BookSync.live
        var bookPatience = Duration.seconds(2)
    }

    /// Where to send a coin so that it lands in this wallet.
    struct ReceiveAddress: Equatable, Sendable {
        let coin: Coin
        let network: Network
        let address: String
        /// Half of the address where a network uses one. Money sent without it is lost.
        let memo: String?
        /// The least to send, or what is missing after a deposit that was too small. Nil when any amount works.
        let minimum: Amount?
        /// What a deposit that was too small brought so far.
        let came: Amount?
        /// Nil for the wallet's own address, which never closes.
        let expires: Date?
        let isOneTime: Bool
    }

    /// How long a one-time address is offered for.
    static let addressLife: TimeInterval = 24 * 3600
    /// How long after it was made the same one is shown again. Later somebody may have paid it already: it takes one
    /// deposit, and a Bitcoin payment can go unseen for an hour.
    static let addressReuse: TimeInterval = 10 * 60
    /// How far past a deadline both clocks must be before a transfer is called dead.
    static let deadlineMargin: TimeInterval = 30

    nonisolated let vault: Vault
    /// What the wallet's devices know of one another's moves.
    nonisolated let book: BookSync
    nonisolated let status: StatusPage
    private let oneClick: OneClick
    private let chains: ChainWatch
    private let ledger: Ledger
    private let markets: Hyperliquid
    private let dollars: Kraken
    private let web: Web
    /// The second price of a spend, for half a minute.
    private var second: (markets: [String: Market], read: ContinuousClock.Instant)?
    private var dollarDays: (markets: [String: Market], read: ContinuousClock.Instant)?
    private let store: ActivityStore
    private let sheet: URL
    private let fee: Fee?
    private let pause: @Sendable (TimeInterval) async throws -> Void
    private let clock: @Sendable () -> ContinuousClock.Instant
    private let patience: Duration, bookPatience: Duration
    private var tokenList: (tokens: [Token], read: ContinuousClock.Instant)?
    private var listing: Task<[Token], any Error>?
    /// Offers being confirmed or already signed. One signature per offer, whatever the button does.
    private var taken: Set<UUID> = []
    /// Coins with an approval under way.
    private var leaving: Set<String> = []
    private var isBringingInNear = false

    init(_ parts: Parts = Parts()) {
        vault = parts.vault
        oneClick = parts.oneClick
        chains = ChainWatch(http: parts.oneClick.http)
        ledger = parts.ledger
        markets = parts.markets
        dollars = parts.dollars
        web = parts.web
        store = parts.store
        sheet = parts.sheet
        fee = parts.fee
        (pause, clock, status) = (parts.pause, parts.clock, parts.status)
        (patience, bookPatience) = (parts.patience, parts.bookPatience)
        book = BookSync(server: parts.server, door: parts.door, vault: parts.vault, store: parts.store)
    }

    // MARK: What is held

    /// Throws when the balance could not be read: an unread balance is never an empty one. A price that could not be
    /// read is nil on its row.
    func balances() async throws -> BalanceSheet {
        let account = try await account()
        async let held = ledger.holdings(of: account)
        async let listed = try? tokens()
        async let prices = try? markets.markets()
        async let steady = dollarMarkets()
        let (holdings, tokens, markets, days) = (try await held, await listed, await prices, await steady)
        let rows = CoinBalance.rows(holdings, tokens: tokens ?? [], markets: (markets ?? [:]).merging(days) { first, _ in first })
        let fresh = BalanceSheet(account: account, coins: rows, read: oneClick.now(), hasList: tokens != nil, hasMarkets: markets != nil)
        // One with holes never replaces the last good one.
        if !fresh.hasHoles { try? JSONEncoder().encode(fresh).savePrivately(to: sheet) }
        return fresh
    }

    /// The last good read, to show with its age when a new one fails.
    func lastBalances() async -> BalanceSheet? {
        guard let account = try? await account(), let data = try? Data(contentsOf: sheet),
              let last = try? JSONDecoder().decode(BalanceSheet.self, from: data), last.account == account else { return nil }
        return last
    }

    /// Takes the wallet off this phone. What it did stays on record under its account, so if the same words come back, so
    /// does the warning about a move that may have gone.
    func logOut(_ unlock: Vault.Unlock) async throws {
        // What the book does not have yet goes there first, because nobody else has it.
        await book.finish(patience: bookPatience)
        try await vault.erase(unlock)
        await book.forget()
        try? FileManager.default.removeItem(at: sheet)
    }

    /// The same for somebody who can't open it.
    func abandon() async throws {
        await book.finish(patience: bookPatience)
        try await vault.abandon()
        await book.forget()
        try? FileManager.default.removeItem(at: sheet)
    }

    func chart(_ coin: Coin, _ span: ChartSpan) async throws -> [PricePoint] {
        if let pair = coin.dollarPair { return try await dollars.chart(pair, span, now: oneClick.now()) }
        return try await markets.chart(coin, span)
    }

    /// A dollar coin hardly moves, so once a minute is enough, also after no answer.
    private func dollarMarkets() async -> [String: Market] {
        if let dollarDays, dollarDays.read.duration(to: .now) < .seconds(60) { return dollarDays.markets }
        let fresh = await dollars.markets(CoinTable.all.compactMap(\.dollarPair), now: oneClick.now())
        dollarDays = (fresh, .now)
        return fresh
    }

    // MARK: Swap and send

    /// A price to show while somebody is still typing. Commits nobody.
    func estimate(_ spend: Spend) async throws -> Offer { try await offer(spend, live: false) }

    /// The offer to confirm, for exactly the amount that was on screen and never with a lower minimum. The first ask
    /// keeps a fifth of the slack for a price that moved since, and when that is not enough a second one takes what is left.
    func prepare(_ seen: Offer) async throws -> Offer {
        var spend = Spend(from: seen.spend.from, amount: seen.pays.amount, goal: seen.spend.goal, slippage: seen.spend.slippage * 4 / 5)
        let floor = seen.atLeast.units, first = try await offer(spend, live: true)
        if first.atLeast.units >= floor { return first }
        let gets = first.gets.amount.units
        guard gets > floor else { throw SpendProblem.priceMoved }
        spend.slippage = Int(UInt128(10_000).part(gets - floor, of: gets))
        let second = try await offer(spend, live: true)
        guard second.atLeast.units >= floor else { throw SpendProblem.priceMoved }
        return second
    }

    /// One approval of the offer on screen: a live quote held to what was shown, then signed and handed over. It goes
    /// once however often this is called, and it throws only when nothing was sent. A card in a chat pays once as well,
    /// together with the older cards it took the place of, and again only after the money came back.
    func approve(_ seen: Offer, with unlock: Vault.Unlock, card: UUID? = nil, instead: [UUID] = []) async throws -> Activity {
        guard taken.insert(seen.id).inserted else { throw SpendProblem.alreadySent }
        do {
            let coin = seen.pays.row
            guard leaving.insert(coin).inserted else {
                throw SpendProblem.unsettled(until: oneClick.now() + Transfer.longestLife + Self.deadlineMargin)
            }
            defer { leaving.remove(coin) }
            // What another device of this wallet did counts here too, so its moves come in before anything is decided.
            // The live price takes about as long as that look and commits nobody, so the two go side by side. Whether anything may go out is asked first all the same, and
            // its answer comes first.
            async let pricing = prepare(seen)
            let began = ContinuousClock.now
            await book.look(patience: bookPatience)
            // The look after the face gets what this one leaves of the two seconds, and half a second at least: on a slow line that is where the other device's move comes in.
            let left = max(bookPatience - began.duration(to: .now), bookPatience / 4)
            if let card, try await ActivityStore.isPaid(card, instead, in: store.all(account())) { throw SpendProblem.alreadySent }
            let known = try await knowTheLast(of: coin)
            let offer = try await pricing
            // The price was asked for before the other devices had told of their moves. An address that one of them has paid takes no second payment.
            let used = usedAddresses(in: try await store.all(offer.account))
            guard offer.legs.allSatisfy({ leg in leg.quote.address.map { !used.contains($0.lowercased()) } ?? true }) else { throw QuoteProblem.strangeAddress }
            return try await confirm(offer, with: unlock, card: card, instead: instead, looked: (known, left))
        } catch {
            taken.remove(seen.id)
            throw error
        }
    }

    /// Throws while an earlier transfer of this coin could still run with nobody able to say whether it did. Moving the
    /// coin again then could be the same money twice. Once that one is over it throws a last time if it may have gone
    /// and nobody was told: the person asking again may think it failed. Answers with every move it looked at.
    private func knowTheLast(of coin: String) async throws -> Set<UUID> {
        var ends: Date?, untold: [UUID] = []
        let entries = try await bounded(store.all(account()).filter { [.swap, .send].contains($0.kind) && $0.out.row == coin })
        for entry in entries {
            let isChecking = entry.legs.contains { $0.state == .checking }
            guard isChecking || entry.isUntold == true else { continue }
            let known = isChecking ? await update(entry) : entry
            for leg in known.legs where leg.state == .checking { ends = max(ends ?? leg.deadline, leg.deadline) }
            if known.isUntold == true, known.legs.contains(where: { $0.state != .neverLeft }) { untold.append(known.id) }
        }
        if let past = ends?.addingTimeInterval(Self.deadlineMargin) {
            guard oneClick.now() > past, let block = try? await ledger.rpc.finalBlock(), block.time > past else { throw SpendProblem.unsettled(until: past) }
        }
        guard !untold.isEmpty else { return Set(entries.map(\.id)) }
        // Said once, so never to somebody who has already walked away.
        try Task.checkCancellation()
        for id in untold { _ = try await store.change(id) { $0.isUntold = nil } }
        throw SpendProblem.lastMayHaveGone
    }

    /// A transfer lives for three minutes, so whatever another device signed before now is over soon. Its record can say any end, and a far one would hold the coin back for as long as whoever wrote it
    /// likes. NEAR's clock decides, with the five minutes any clock may be off here. It is written down, so that many such records end together and not one after the other.
    private func bounded(_ entries: [Activity]) async throws -> [Activity] {
        func hold(_ entry: Activity) -> Bool { entry.elsewhere == true && entry.legs.contains { $0.state == .checking } }
        guard entries.contains(where: hold), let now = try? await ledger.rpc.finalBlock().time else { return entries }
        let latest = now.addingTimeInterval(Transfer.longestLife + 300)
        var known = entries
        for index in known.indices where hold(known[index]) && known[index].legs.contains(where: { $0.deadline > latest }) {
            known[index] = try await store.change(known[index].id) { move in
                for leg in move.legs.indices { move.legs[leg].deadline = min(move.legs[leg].deadline, latest) }
            } ?? known[index]
        }
        return known
    }

    /// Signs the offer and hands it over. Once this returns, the activity says what is known and `refresh` finds out
    /// the rest. It throws only when nothing was signed or nothing was sent. Cancelling it works until the key signs.
    /// `looked` is every move an approval has looked at, and how long it still waits for the book of moves.
    func confirm(_ offer: Offer, with unlock: Vault.Unlock, card: UUID? = nil, instead: [UUID] = [], looked: (known: Set<UUID>, left: Duration)? = nil) async throws -> Activity {
        guard let salt = offer.salt, offer.isFresh else { throw SpendProblem.stale }
        guard taken.insert(offer.id).inserted else { throw SpendProblem.alreadySent }
        let signed: [SignedTransfer], activity: Activity
        do {
            if case .face = unlock { await ApprovalTurn.tell(.face) }
            try Task.checkCancellation()
            signed = try await vault.withKey(unlock) { key in
                try Task.checkCancellation()
                guard offer.isFresh else { throw SpendProblem.stale }
                let waited = TimeInterval(offer.made.duration(to: .now).components.seconds)
                return try offer.legs.map { leg in
                    // 1Click's clock, not the phone's, decides when three minutes are up.
                    try leg.transfer(from: offer.account).signed(by: key, salt: salt, now: leg.quote.signedAt.addingTimeInterval(waited))
                }
            }
            await ApprovalTurn.tell(.going)
            // The price and the face took their time, and another device may have moved the same coin meanwhile.
            if let looked { await book.look(patience: looked.left) }
            activity = Activity(offer, signed, card: card, instead: instead)
            // Written down first. If it cannot be, nothing is sent and the signatures die with this call.
            try await store.add(activity) { [now = oneClick.now()] in if let looked { try Self.isStillAlone(activity, among: $0, looked.known, now) } }
        } catch {
            taken.remove(offer.id)
            throw error
        }
        // Written down and signed, so it goes. Tasks of their own: giving up now would only lose the answer. Where that takes long, the activity says so meanwhile. Somebody who still
        // reads "Waiting for Face ID" over money that has gone asks for it a second time.
        let (answers, answer) = AsyncStream.makeStream(of: Activity.self)
        Task { answer.yield(await handOver(signed, activity)) }
        Task { [patience] in
            try? await Task.sleep(for: patience)
            answer.yield(activity)
        }
        return await Task { await answers.first { _ in true } ?? activity }.value
    }

    /// The book can bring another device's move after everything on record was looked at. One of the same coin that could still run, or may have gone, stops this one: nothing of it
    /// was sent, and the next try looks at both. So does one that was made while this one waited, unless its money is back: it can be the same wish, on the phone that was quicker. An
    /// older one that comes late stops nobody.
    private static func isStillAlone(_ activity: Activity, among moves: [Activity], _ known: Set<UUID>, _ now: Date) throws {
        for move in moves where !known.contains(move.id) && [.swap, .send].contains(move.kind) && move.out.row == activity.out.row {
            if move.legs.contains(where: { $0.state == .checking }) || move.isUntold == true && move.state != .neverLeft {
                let past = (move.legs.map(\.deadline).max() ?? now).addingTimeInterval(deadlineMargin)
                throw now > past ? SpendProblem.lastMayHaveGone : .unsettled(until: past)
            }
            if move.date > activity.date - meanwhile, move.legs.contains(where: { !$0.state.isBack }) { throw SpendProblem.lastMayHaveGone }
        }
    }

    /// A move bears the date 1Click signed its price at, by 1Click's clock on every device, and its face can come as long after that as a price may wait for one. The minute is for the looks
    /// and prices between two reads of the book.
    private static let meanwhile = TimeInterval(Offer.freshFor.components.seconds) + 60

    private func handOver(_ signed: [SignedTransfer], _ activity: Activity) async -> Activity {
        let accepted = await withTaskGroup(of: Int?.self) { group in
            for (index, transfer) in signed.enumerated() {
                group.addTask { [oneClick] in (try? await oneClick.submit(transfer)).map { index } }
            }
            var accepted: Set<Int> = []
            for await index in group { if let index { accepted.insert(index) } }
            return accepted
        }
        return await learn(activity) { current in
            for index in accepted where current.legs[index].state == .checking { current.legs[index].state = .moving }
            if accepted.count == current.legs.count { current.isUntold = nil }
        }
    }

    private func offer(_ spend: Spend, live: Bool) async throws -> Offer {
        let account = try await account(), tokens = try await tokens(isLook: !live)
        do { return try await offer(spend, live: live, account, tokens) } catch SpendProblem.tooMuchLoss(let share) {
            // By an older list a dollar coin that just fell looks like a price that takes too much.
            let fresh = try await self.tokens()
            guard fresh != tokens else { throw SpendProblem.tooMuchLoss(share) }
            return try await offer(spend, live: live, account, fresh)
        }
    }

    private func offer(_ spend: Spend, live: Bool, _ account: String, _ tokens: [Token]) async throws -> Offer {
        // The wallet's own account too: what is sent there leaves the balance, and the app can only bring NEAR back in.
        let own = Set(try await store.all(account).filter { $0.kind == .deposit && ($0.elsewhere != true || isSignedFor($0)) }.flatMap { entry in entry.legs.map { (entry.network ?? .near).place($0.address) } } + [account])
        let receiver = try Spend.receiver(spend.goal, tokens: tokens, ownAddresses: own)
        // A NEAR name has no checksum, so a mistyped one shows only by nobody having it.
        if case .send(_, .near) = spend.goal, let receiver, receiver.contains("."), try await near({ try await ledger.rpc.account(receiver) }) == nil {
            throw SpendProblem.badAddress
        }
        if case .send(_, .ton) = spend.goal, let receiver, try await TonMemo.isNeeded(at: receiver, web) { throw SpendProblem.networkNotSupported }
        async let salt = live ? near { try await ledger.salt() } : nil
        let source = CoinBalance.rows(try await near { try await ledger.holdings(of: account) }, tokens: tokens, markets: [:]).first { $0.id == spend.from }
        guard let source, let held = source.amount else { throw SpendProblem.nothingToSpend }

        let target: (coin: Coin, asset: Coin.Asset)
        switch spend.goal {
        case .swap(let coin):
            guard coin.symbol != source.id else { throw SpendProblem.sameCoin }
            target = (coin, coin.received)
        case .send(_, let network):
            guard let coin = source.coin, let asset = coin.asset(on: network) else { throw SpendProblem.networkNotSupported }
            target = (coin, asset)
        }
        let parts = try Spend.split(source.parts, spend.amount ?? held, preferred: [target.asset.id, source.coin?.receives ?? ""])
        let isEverything = spend.amount.map { $0.rescaled(to: held.decimals) == held } ?? true
        let deadline = oneClick.now().addingTimeInterval(600)
        async let other = beside(source.coin, target.coin, tokens)
        let answers = await withTaskGroup(of: (Int, Result<Quote, any Error>).self) { group in
            for (index, part) in parts.enumerated() {
                let request = QuoteRequest(
                    dry: !live, origin: part.asset, destination: target.asset.id, units: part.amount.units,
                    // The same asset has no price to slip, only a fee.
                    slippage: part.asset == target.asset.id ? min(10, spend.slippage) : spend.slippage,
                    recipient: receiver ?? account, to: receiver == nil ? .balance : .destination, refundTo: account, deadline: deadline,
                    fee: receiver == nil ? fee : nil
                )
                group.addTask { [oneClick] in
                    do { return (index, .success(try await oneClick.quote(request))) } catch { return (index, .failure(error)) }
                }
            }
            var answers: [Int: Result<Quote, any Error>] = [:]
            for await (index, answer) in group { answers[index] = answer }
            return answers
        }
        // An address works once. An old answer that somebody plays back within its five minutes is signed too, and names one that was paid.
        var used = usedAddresses(in: try await store.all(account))
        var legs: [Offer.Leg] = []
        for (index, part) in parts.enumerated() {
            do {
                let quote = try answers[index]!.get()
                if let address = quote.address?.lowercased(), !used.insert(address).inserted { throw QuoteProblem.strangeAddress }
                let decimals = target.asset.decimals
                legs.append(.init(
                    quote: quote, out: part.amount, into: Amount(units: quote.unitsOut, decimals: decimals),
                    atLeast: Amount(units: quote.minimumOut, decimals: decimals)
                ))
            } catch let problem as OneClick.Problem {
                // Spending everything leaves behind a scrap nobody will quote, instead of failing over it.
                if isEverything, parts.count > 1, part.amount.value < held.value / 100 { continue }
                if receiver != nil, problem.isClosed { throw SpendProblem.paused(target.asset.network) }
                throw problem.spendProblem(decimals: part.amount.decimals) ?? problem
            }
        }
        return try Offer(spend, account: account, source: source, target: target.coin, legs: legs, salt: await salt, beside: await other)
    }

    /// What each side is worth by Hyperliquid, to hold 1Click's own figures against. Nil where one of them has no second price. A dollar coin is
    /// a dollar for as long as 1Click lists it as one: away from that nobody here can tell a fall from a lie.
    private func beside(_ from: Coin?, _ into: Coin, _ tokens: [Token]) async -> Offer.Beside? {
        if from?.symbol == into.symbol { return .init(from: 1, into: 1) }
        guard let from else { return nil }
        if from.market != nil || into.market != nil, second.map({ $0.read.duration(to: .now) > .seconds(30) }) ?? true { second = await markets.now().map { ($0, .now) } }
        func worth(_ coin: Coin) -> Double? {
            if let market = coin.market { return second?.markets[market].map { $0.price / (coin.marketUnits ?? 1) } }
            return tokens.first { $0.id == coin.receives }?.price.flatMap { abs($0 - 1) < 0.01 ? 1 : nil }
        }
        guard let gives = worth(from), let takes = worth(into) else { return nil }
        return .init(from: gives, into: takes)
    }

    /// 1Click signed that what comes to this address goes into this account. The word of a record alone could make anybody's address one of the wallet's own, and nobody could pay them any more.
    private func isSignedFor(_ deposit: Activity) -> Bool {
        deposit.legs.allSatisfy { signed($0)?["quoteRequest"]?["recipient"]?.text == deposit.account }
    }

    /// What 1Click said when it gave out this address, if it did.
    private func signed(_ leg: Activity.Leg) -> JSON? {
        guard let said = leg.receipt.flatMap({ try? JSON(Data($0.utf8)) }), Quote.isSigned(said, by: oneClick.signingKey), said["quote"]?["depositAddress"]?.text == leg.address else { return nil }
        return said
    }

    /// Every address of 1Click's that took its one payment or waits for it. Another device's word alone names none.
    private func usedAddresses(in moves: [Activity]) -> Set<String> {
        Set(moves.flatMap { move in move.legs.filter { $0.receipt != nil && (move.elsewhere != true || signed($0) != nil) }.map { $0.address.lowercased() } })
    }

    // MARK: Receive

    /// An address to send this coin to. NEAR uses the wallet's own. Every other is made for one deposit and is on
    /// record here before anyone sees it.
    func receive(_ coin: Coin, on network: Network) async throws -> ReceiveAddress {
        let account = try await account()
        guard let asset = coin.asset(on: network) else { throw SpendProblem.networkNotSupported }
        if asset.id == NearDeposit.asset {
            await vault.noteUse()
            return ReceiveAddress(coin: coin, network: network, address: account, memo: nil, minimum: NearDeposit.least, came: nil, expires: nil, isOneTime: false)
        }
        let now = oneClick.now()
        let open = try await store.all(account).first {
            // Only one this phone asked for itself. The key the book opens with needs no face, so whoever has it could write in his own.
            guard $0.kind == .deposit, $0.elsewhere != true, $0.into.symbol == coin.symbol, $0.network == network else { return false }
            // A short deposit is topped up where it is, for as long as that is open.
            return $0.state == .short && $0.legs[0].deadline > now
                || $0.state == .waiting && (0..<Self.addressReuse).contains(now.timeIntervalSince($0.date))
        }
        let activity: Activity
        if let open, let unused = await unused(open) { activity = unused } else {
            activity = try await Deposit.make(coin, asset, account: account, oneClick: oneClick)
            try await store.add(activity)
        }
        let leg = activity.legs[0]
        return ReceiveAddress(
            coin: coin, network: network, address: leg.address, memo: leg.memo, minimum: leg.missing,
            came: leg.state == .short ? leg.received : nil, expires: leg.deadline, isOneTime: true
        )
    }

    /// The address again, if 1Click says right now that it can still take its one deposit. One that was used, or that
    /// nobody can vouch for, is never shown twice.
    private func unused(_ open: Activity) async -> Activity? {
        let leg = open.legs[0]
        guard let status = try? await oneClick.status(of: leg.address, memo: leg.memo) else { return nil }
        let learned = Deposit.learned(status, leg, decimals: open.into.amount.decimals, now: oneClick.now())
        let known = await learn(open) { current in
            guard current.legs[0] == leg else { return }
            current.legs[0] = learned
            current.settle()
        }
        guard status.stage == .waiting || status.stage == .short else { return nil }
        // Paid a moment ago, and 1Click does not know yet.
        if status.stage == .waiting, let seen = await sight(leg, of: open), seen.units > 0 { return nil }
        return known
    }

    /// Plain NEAR on the wallet's own address, waiting for one Face ID to bring it in. Nil when there is none.
    func waitingNear() async throws -> Amount? { try await NearDeposit.waiting(ledger.rpc, account())?.amount }

    func bringInNear(with unlock: Vault.Unlock) async throws -> Activity {
        guard !isBringingInNear else { throw SpendProblem.alreadySent }
        isBringingInNear = true
        defer { isBringingInNear = false }
        await book.look(patience: bookPatience)
        let account = try await account(), rpc = ledger.rpc
        let isFree: @Sendable ([Activity]) throws -> Void = { moves in
            // Another device's counts when this wallet's key signed it. The word of a record alone would hold the NEAR out for good.
            guard moves.allSatisfy({ $0.kind != .nearDeposit || !$0.state.isOpen || $0.elsewhere == true && $0.transaction?.isSigned(by: $0.account) != true }) else { throw SpendProblem.alreadySent }
        }
        try isFree(await store.all(account))
        guard let waiting = try await near({ try await NearDeposit.waiting(rpc, account) }) else { throw SpendProblem.nothingToSpend }
        guard let publicKey = Data(hex: account) else { throw VaultError.damaged }
        async let nonce = near { try await rpc.nonce(account, key: WalletKey.text(publicKey)) }
        let block = try await near { try await rpc.finalBlock() }
        guard let blockHash = Base58.decodeNoCheck(string: block.hash), blockHash.count == 32 else { throw NearRPC.Problem.unreadable }
        let transaction = NearDeposit.transaction(waiting, account: account, nonce: try await nonce + 1, blockHash: blockHash)
        if case .face = unlock { await ApprovalTurn.tell(.face) }
        try Task.checkCancellation()
        let signed = try await vault.withKey(unlock) { key in
            try Task.checkCancellation()
            return try key.sign(transaction)
        }
        await ApprovalTurn.tell(.going)
        let money = Activity.Money(symbol: "NEAR", amount: waiting.amount)
        let activity = Activity(
            id: UUID(), account: account, kind: .nearDeposit, date: oneClick.now(), out: money, into: money, network: .near,
            legs: [.init(address: NearDeposit.wrapper, out: waiting.amount, deadline: oneClick.now(), hash: signed.hash, state: .checking,
                         link: Network.near.page(signed.hash))],
            transaction: .init(hash: signed.hash, bytes: signed.bytes, nonce: transaction.nonce, lastBlock: block.height + NearDeposit.validBlocks)
        )
        try await store.add(activity, isStillFine: isFree)
        // Signed and written down, so it goes, whoever has left.
        return await Task { await update(activity) }.value
    }

    // MARK: What became of it

    func activity() async throws -> [Activity] { try await store.all(account()) }

    /// Asks about everything still open and returns it all. Never throws for a service that did not answer: what is
    /// not known stays as it was.
    func refresh(_ isAsked: @Sendable (Activity) -> Bool = { _ in true }) async throws -> [Activity] {
        let now = oneClick.now()
        let open = try await store.all(account()).filter { $0.isOpen(at: now) && isAsked($0) }
        await withTaskGroup(of: Void.self) { group in
            for entry in open { group.addTask { _ = await self.update(entry) } }
        }
        return try await store.all(account())
    }

    /// Every new state of one activity, quickly at first, until there is nothing left to find out.
    nonisolated func updates(to activity: Activity) -> AsyncStream<Activity> {
        AsyncStream { stream in
            let task = Task {
                var last = activity, seconds = 1.5, turns = 0
                stream.yield(last)
                while last.isOpen(at: oneClick.now()), (try? await pause(seconds)) != nil {
                    let next = await update(last)
                    if next.hasNews(since: last) { stream.yield(next) }
                    last = next
                    turns += 1
                    // Most swaps are over in ten seconds, and somebody watches the first twenty.
                    if turns >= 12 { seconds = min(seconds * 1.2, 4) }
                }
                stream.finish()
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }

    /// What proves a move. The hashes of one from before they were kept, or that came late, are asked for once more.
    func trail(of id: UUID) async -> Trail? {
        guard var activity = try? await activity().first(where: { $0.id == id }) else { return nil }
        guard activity.kind != .nearDeposit else { return Trail(activity) }
        for index in activity.legs.indices where activity.legs[index].settledAs == nil && activity.legs[index].state != .waiting && !activity.legs[index].isOwnPayment {
            let leg = activity.legs[index]
            guard let status = try? await oneClick.status(of: leg.address, memo: leg.memo) else { continue }
            activity = await learn(activity) { $0.legs[index].keepHashes(status) }
        }
        return Trail(activity)
    }

    /// Somebody has looked at how it went, so there is nothing left to warn about. Only the screens can know that.
    func saw(_ id: UUID) async {
        _ = try? await store.change(id) { if $0.state != .checking { $0.isUntold = nil } }
    }

    private func update(_ activity: Activity) async -> Activity {
        var legs = activity.legs
        if activity.transaction != nil {
            legs[0].state = await nearState(activity)
        } else {
            for index in legs.indices where legs[index].isOpen(at: oneClick.now()) && !legs[index].isOwnPayment { legs[index] = await swapLeg(legs[index], of: activity) }
        }
        let asked = activity.legs, learned = legs
        return await learn(activity) { current in
            for index in learned.indices where current.legs[index] == asked[index] { current.legs[index] = learned[index] }
            current.settle()
        }
    }

    /// Writes down what was found out. When it cannot be written the answer still reaches the screen.
    private func learn(_ activity: Activity, _ change: @Sendable (inout Activity) -> Void) async -> Activity {
        if let written = try? await store.change(activity.id, change) { return written }
        var unwritten = activity
        change(&unwritten)
        return unwritten
    }

    private func swapLeg(_ leg: Activity.Leg, of activity: Activity) async -> Activity.Leg {
        guard let status = try? await oneClick.status(of: leg.address, memo: leg.memo) else { return leg }
        var next = await legNow(leg, status, of: activity)
        // Said again with every answer, so it goes when 1Click takes it back.
        next.isFailed = next.state == .held && status.stage == .failed ? true : nil
        return next
    }

    private func legNow(_ leg: Activity.Leg, _ status: SwapStatus, of activity: Activity) async -> Activity.Leg {
        var leg = leg
        leg.keepHashes(status)
        if activity.kind == .deposit { return await depositLeg(leg, status, of: activity) }
        switch status.stage {
        case .done:
            leg.received = status.unitsOut.map { Amount(units: $0, decimals: (leg.into ?? activity.into.amount).decimals) }
            // Sent to another chain it has arrived once there is a payment there, which can come after 1Click's "success".
            leg.link = status.payout.flatMap { activity.network?.page($0) } ?? leg.link
            // Less than 1Click signed for is not done: it owes the rest. The Telegram app says the same of the same move.
            let owes = if let came = leg.received, let least = leg.atLeast { came.decimals == least.decimals && came.units < least.units } else { false }
            // The Telegram app has GRAM it swapped into paid out on TON, and an end said too early never goes away again. Another iPhone's stays in the balance and has no such payment: its end
            // comes with the word of its maker.
            let staysIn = activity.kind == .swap && !(activity.elsewhere == true && activity.into.symbol == "GRAM")
            leg.state = owes ? .held : staysIn || activity.network == .near || status.payout != nil ? .done : .moving
        case .refunded:
            leg.refunded = status.refunded.map { Amount(units: $0, decimals: leg.out.decimals) }
            leg.state = .returned
        case .processing, .seen:
            leg.state = .moving
            if status.stage == .processing { leg.isConfirmed = true }
        case .waiting, .failed, .short, nil:
            // 1Click has not seen the money, or says it failed. Only NEAR can say whether it left.
            switch await fate(of: leg, account: activity.account) {
            case .ran: leg.state = status.stage == .failed || status.stage == .short ? .held : .moving
            case .dead: leg.state = .neverLeft
            case .unknown: break
            }
        }
        return leg
    }

    private func depositLeg(_ leg: Activity.Leg, _ status: SwapStatus, of activity: Activity) async -> Activity.Leg {
        let decimals = activity.into.amount.decimals, now = oneClick.now()
        var learned = Deposit.learned(status, leg, decimals: decimals, now: now)
        guard status.stage == .waiting, learned.isOpen(at: now), let seen = await sight(learned, of: activity) else { return learned }
        learned = Deposit.sighted(seen, learned, decimals: decimals, now: now)
        if let hash = seen.hash, learned.told != hash, (try? await oneClick.tell(hash, paidTo: leg.address, memo: leg.memo)) != nil {
            learned.told = hash
        }
        return learned
    }

    private func sight(_ leg: Activity.Leg, of activity: Activity) async -> ChainWatch.Sighting? {
        guard let network = activity.network, let asset = CoinTable.coin(activity.into.symbol)?.asset(on: network),
              let token = try? await tokens().first(where: { $0.id == asset.id }) else { return nil }
        return try? await chains.sight(leg.address, on: network, contract: token.contract)
    }

    enum Fate: Equatable { case ran, dead, unknown }

    /// Whether a signed transfer ran, and whether it still can. Dead takes four facts about one final block: it is
    /// past the deadline, the nonce is unused there, its salt is still accepted, and the nonce's own life is not over.
    /// The last two are what make "unused" mean it never ran, because intents.near forgets old nonces.
    private func fate(of leg: Activity.Leg, account: String) async -> Fate {
        guard let nonce = leg.nonce.flatMap(Nonce.init), let block = try? await ledger.rpc.finalBlock(),
              let ran = try? await ledger.hasRun(nonce, for: account, at: block.hash) else { return .unknown }
        if ran { return .ran }
        let past = leg.deadline.addingTimeInterval(Self.deadlineMargin)
        guard block.time > past, oneClick.now() > past, block.time < nonce.deadline,
              (try? await ledger.accepts(salt: nonce.salt, at: block.hash)) == true else { return .unknown }
        return .dead
    }

    private func nearState(_ activity: Activity) async -> Activity.State {
        guard let transaction = activity.transaction else { return activity.state }
        let rpc = ledger.rpc, units = activity.out.amount.units
        do {
            // The same bytes again are the same transaction, so this both sends it and asks about it.
            if let state = NearDeposit.outcome(try await rpc.send(transaction.bytes), units: units) { return state }
        } catch {}
        if let answer = try? await rpc.transaction(transaction.hash, from: activity.account),
           let state = NearDeposit.outcome(answer, units: units) { return state }
        guard let block = try? await rpc.finalBlock(), block.height > transaction.lastBlock,
              let key = Data(hex: activity.account),
              let used = try? await rpc.nonce(activity.account, key: WalletKey.text(key)) else { return .checking }
        // No block will take it any more. A key that has not reached its nonce means none ever did.
        if used < transaction.nonce { return .neverLeft }
        // Something used that nonce, perhaps the same words in another wallet, and no node remembers what. If the NEAR is
        // still here it was not this.
        guard let isHere = try? await NearDeposit.stillHolds(units, rpc, activity.account) else { return .checking }
        return isHere ? .neverLeft : .done
    }

    // MARK: Shared reads

    private func account() async throws -> String {
        guard case .ready(let account) = try await vault.state() else { throw VaultError.noWallet }
        return account.id
    }

    /// 1Click's list, at most a minute old. It takes longer to come than a price, so for a price that is only looked at (`isLook`) one of the last hour will do, and the new one
    /// comes behind it, in time for the yes.
    private func tokens(isLook: Bool = false) async throws -> [Token] {
        let age = tokenList?.read.duration(to: clock())
        if let tokenList, let age, age < .seconds(60) { return tokenList.tokens }
        let fresh = listing ?? Task { try await list() }
        listing = fresh
        if isLook, let tokenList, let age, age <= .seconds(3600) { return tokenList.tokens }
        // Whoever gives up stops waiting, and the list still comes for the next one.
        let (done, tell) = AsyncStream.makeStream(of: Never.self)
        Task { _ = await fresh.result; tell.finish() }
        for await _ in done {}
        try Task.checkCancellation()
        return try await fresh.value
    }

    private func list() async throws -> [Token] {
        defer { listing = nil }
        let tokens = try await oneClick.tokens()
        tokenList = (tokens, clock())
        return tokens
    }

    /// The nodes of NEAR go by its name when they are silent.
    private func near<T: Sendable>(_ ask: () async throws -> T) async throws -> T {
        do { return try await ask() } catch is HTTP.NoAnswer { throw HTTP.NoAnswer(service: .near) }
    }
}
