import Foundation

extension Amount {
    /// The same number for the screens. Exact for every amount: a Decimal holds 128 bits of digits, as many as the units.
    var decimal: Decimal {
        let high = Decimal(UInt64(units >> 64)), low = Decimal(UInt64(truncatingIfNeeded: units))
        return Decimal(sign: .plus, exponent: -decimals, significand: high * Self.word + low)
    }

    private static let word = Decimal(UInt64.max) + 1

    /// What the screens chose, cut to the coin's smallest unit and never rounded up. Nil for anything that is not an amount.
    init?(_ value: Decimal, decimals: Int) { self.init("\(value)", decimals: decimals) }
}

extension Decimal {
    /// A price or a share, by its shortest spelling, so 0.1 stays 0.1. Never for an amount of a coin.
    init(price: Double) { self = Decimal(string: "\(price)", locale: Locale(identifier: "en_US_POSIX")) ?? 0 }
}

extension Activity.Money {
    var shown: String { "\(amount.decimal.coins) \(symbol)" }
}

extension WalletNetwork {
    init(_ network: Network) {
        self.init(
            id: network.rawValue, name: network.name,
            exchangeName: network.exchangeName == network.name ? nil : network.exchangeName, canSend: network.canSend
        )
    }
}

extension Network {
    /// Every one an address is good on, also those this app can't send over.
    static func networks(of address: String) -> [WalletNetwork] { allCases.filter { $0.address(address) != nil }.map(WalletNetwork.init) }
}

extension WalletCoin {
    /// Nil for something held that nobody has a number of decimals for: there is no amount to show.
    init?(_ row: CoinBalance) {
        guard let amount = row.amount else { return nil }
        self.init(
            id: row.id, symbol: row.symbol, name: row.name, decimals: amount.decimals,
            networks: (row.coin?.receiveNetworks ?? []).map(WalletNetwork.init), hasChart: row.coin.map { $0.market ?? $0.dollarPair } != nil,
            balance: amount.decimal, price: row.price.map(Decimal.init(price:)), dayChange: row.change.map(Decimal.init(price:)),
            isOffered: row.coin != nil, isDollar: row.coin?.dollarPair != nil, formerly: row.coin?.formerly, alsoCalled: row.coin?.alsoCalled ?? []
        )
    }
}

extension WalletCoin {
    /// As the app's own table has it, before anything was read: no balance and no price.
    init(_ coin: Coin) {
        self.init(
            id: coin.id, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, networks: coin.receiveNetworks.map(WalletNetwork.init),
            hasChart: (coin.market ?? coin.dollarPair) != nil, balance: 0, isDollar: coin.dollarPair != nil, formerly: coin.formerly, alsoCalled: coin.alsoCalled ?? []
        )
    }
}

extension WalletSnapshot {
    init(_ sheet: BalanceSheet) {
        self.init(coins: sheet.coins.compactMap(WalletCoin.init), readAt: sheet.read)
        unlisted = sheet.coins.count { $0.amount == nil }
    }
}

private extension Activity {
    /// The page about its first part. A move of another device brings none along, and one that a record names is never opened.
    var page: URL? {
        let leg = legs[0]
        if let transaction { return Network.near.page(transaction.hash) }
        if kind == .send, let network, let hash = leg.paidOutAs?.first { return network.page(hash) }
        return leg.isOwnPayment ? nil : OneClick.page(leg.address, memo: leg.memo)
    }
}

extension WalletActivity {
    /// Nil for an address nobody has paid, because nothing has happened there.
    init?(_ entry: Activity) {
        let leg = entry.legs[0]
        switch entry.state {
        case .waiting, .expired: return nil
        case .checking: status = .checking
        case .moving: status = .moving
        case .done: status = .done
        case .returned: status = .refunded
        case .held: status = .held
        case .neverLeft: status = .neverLeft
        // The rest goes to an address that only the device that asked for it can vouch for, so here nobody is asked for more.
        case .short: status = entry.elsewhere == true ? .held : .short(missing: leg.missing.decimal, until: leg.deadline)
        }
        (id, isElsewhere) = (entry.id.uuidString, entry.elsewhere == true)
        date = leg.landed ?? entry.date
        switch entry.kind {
        case .swap:
            kind = .swap(paid: entry.out.amount.decimal, from: entry.out.row, got: entry.into.amount.decimal, to: entry.into.row)
        case .send:
            kind = .sent(entry.out.amount.decimal, coin: entry.out.row, to: entry.recipient ?? "", network: WalletNetwork(entry.network ?? .near))
        case .deposit:
            // Until it is over, the amount on record is only what was asked for.
            let came = entry.state == .done ? entry.into.amount : leg.received ?? leg.found
            kind = .received(came?.decimal, coin: entry.into.row)
        case .nearDeposit:
            kind = .received(entry.out.amount.decimal, coin: entry.into.row)
        }
        isConfirmed = entry.legs.allSatisfy { $0.isConfirmed == true || !$0.state.isOpen }
        (link, card, references) = (leg.link ?? entry.page, entry.card, entry.references)
        isSeen = entry.seen != nil && entry.seen == entry.state.news
        // One part can arrive while another comes back, and then the screen says both.
        let landed = entry.legs.filter { $0.state == .done }
        let returned = entry.legs.filter { $0.state == .returned || $0.state == .neverLeft }
        let isCounted = landed.count == entry.legs.count || landed.allSatisfy { $0.received != nil }
        arrived = landed.isEmpty || !isCounted || entry.state.isOpen ? nil : entry.into.amount.decimal
        back = returned.isEmpty ? nil : returned.reduce(0) { $0 + ($1.refunded ?? $1.out).decimal }
    }
}

extension WalletProblem {
    /// What an engine error means to a person. All of these stopped before anything was sent: once something was, the
    /// engine returns what it knows instead of throwing.
    init(_ error: any Error, held: Decimal = 0, hasNoNetwork: Bool = PhoneLine.isDown) {
        self = switch error {
        case let problem as WalletProblem: problem
        case let problem as VaultError: Self.of(problem)
        case let problem as SpendProblem: Self.of(problem, held)
        case QuoteProblem.notFresh: .wrongClock
        case is QuoteProblem: .notTrusted
        case is TransferProblem: .keyTrouble
        case OneClick.Problem.refused: .noPrice
        case is CancellationError: .offline
        case is HTTP.NoAnswer where hasNoNetwork, is OneClick.Problem where hasNoNetwork, is NearRPC.Problem where hasNoNetwork: .noNetwork
        case let silence as HTTP.NoAnswer: silence.service.map { .silent($0.rawValue) } ?? .offline
        case is OneClick.Problem, is NearRPC.Problem, is Hyperliquid.Problem, is Kraken.Problem: .offline
        default: .notSaved
        }
    }

    private static func of(_ problem: VaultError) -> WalletProblem {
        switch problem {
        case .wrongPassword: .wrongPassword
        case .cancelled, .faceUnavailable, .faceChanged: .faceIDRefused
        case .words(.unknown(let word)): .unknownWord(word)
        case .words(.otherWallet): .wordsOfAnother
        case .words: .wordsDoNotMatch
        case .needsFace: .needsFace
        case .waitToTry(let seconds): .waitToTry(until: Date(timeIntervalSinceNow: seconds))
        case .passwordTooShort, .passwordTooEasy: .easyPassword
        case .noWallet, .walletExists, .phoneLocked, .damaged, .keychain: .keyTrouble
        }
    }

    private static func of(_ problem: SpendProblem, _ held: Decimal) -> WalletProblem {
        switch problem {
        case .nothingToSpend, .notEnough: .notEnough(held)
        case .badAddress: .badAddress
        case .ownDepositAddress: .ownAddress
        case .tokenContract: .coinAddress
        case .networkNotSupported: .cannotSendThere
        case .sameCoin, .noPrice: .noPrice
        case .paused(let network): .paused(network.name)
        case .tooSmall(let least): .belowMinimum(least?.decimal)
        case .tooMuchLoss(let share): .tooCostly(Decimal(price: share))
        case .priceMoved: .priceMoved
        case .stale: .quoteExpired
        case .alreadySent: .alreadySent
        case .unsettled(let until): .stillChecking(until: until)
        case .lastMayHaveGone: .lastMayHaveGone
        }
    }
}

extension WalletTrail {
    init(_ trail: Trail) {
        marks = trail.marks.map { mark in
            let step: Mark.Step = switch mark.step {
            case .came: .came
            case .settled: .settled
            case .paidOut: .paidOut
            }
            return Mark(step: step, network: WalletNetwork(mark.network), hash: mark.hash, page: mark.page)
        }
        (pages, references, network) = (trail.pages, trail.references, trail.network.map(WalletNetwork.init))
        worth = trail.paid.map(Decimal.init(price:))
        if let paid = trail.paid, let got = trail.got, paid > got { cost = Decimal(price: paid - got) }
    }
}
