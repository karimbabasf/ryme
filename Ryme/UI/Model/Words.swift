import Foundation

extension WalletProblem {
    /// For a swap or a send. "Your money has not moved" is left out where an earlier move of it may have.
    var sentence: String { sentence(reason) }

    /// The same for a payment of this much of a coin.
    func sentence(paying amount: Decimal, of coin: WalletCoin) -> String { sentence(reason(paying: amount, of: coin)) }

    private func sentence(_ reason: String) -> String {
        switch self {
        case .alreadySent: reason
        case .stillChecking, .lastMayHaveGone: String(localized: "This one was not sent. \(reason)")
        default: String(localized: "Your money has not moved. \(reason)")
        }
    }

    var reason: String {
        switch self {
        case .offline: String(localized: "The network did not answer, so try again in a moment.")
        case .noNetwork: String(localized: "This phone has no network. Check your connection, then try again.")
        case .silent(let service): String(localized: "\(service) is not answering right now. Try again in a moment.")
        case .faceIDRefused: String(localized: "\(Biometrics.name) did not work.")
        case .wrongPassword: String(localized: "That password is not right.")
        case .waitToTry(let until): String(localized: "Too many wrong passwords. Try again after \(until.formatted(date: .omitted, time: .standard)). If \(Biometrics.name) is on, it still works.")
        case .easyPassword: String(localized: "That password is too easy to guess. Pick another one.")
        case .unknownWord(let word): String(localized: "\"\(word)\" is not one of the words wallets use. Check the spelling.")
        case .wordsDoNotMatch: String(localized: "That seed phrase doesn't work. A word is wrong or out of order.")
        case .wordsOfAnother: String(localized: "That seed phrase is for another wallet, so it can't open this one.")
        case .needsFace: Biometrics.isSetUp
            ? String(localized: "Only \(Biometrics.name) can do this. Turn it on in Ryme's Settings first.")
            : String(localized: "Only \(Biometrics.name) can do this, and this phone has none right now. If it is gone for good, send your money to a new wallet with your password.")
        case .belowMinimum: String(localized: "It is too small to move.")
        case .notEnough: String(localized: "It is more than you have.")
        case .quoteExpired: String(localized: "That price ran out.")
        case .noPrice: String(localized: "Nobody on NEAR Intents offers a price for this right now. Try another amount or another coin.")
        // Who is closed, what that means for this move, and that the money is safe. Never only that it does not work.
        case .paused(nil): String(localized: "NEAR Intents is paused right now. Your balance has not changed. Try again later.")
        case .paused(let network?): String(localized: "\(network) is paused on NEAR Intents right now, so nothing can be sent there. Your money is safe. Try again later.")
        case .priceMoved: String(localized: "The price got worse, so here is the new one.")
        case .tooCostly(let share):
            String(localized: "Fees and price would take \(share.formatted(.percent.precision(.fractionLength(0...1)))) of it. A bigger amount loses less.")
        case .badAddress: String(localized: "Nobody has that address on this network. Check it, letter by letter.")
        case .ownAddress: String(localized: "That is your own address. This app can't show you what you send there, so don't.")
        case .coinAddress: String(localized: "That is the address of a coin, not of a person. Anything sent there is gone.")
        case .cannotSendThere: String(localized: "Exchanges on that network need a memo, and this app can't send one.")
        case .stillChecking(let until):
            String(localized: "Your last move of this coin has no answer yet. Wait until \(until.formatted(date: .omitted, time: .shortened)), so it can't go twice.")
        case .lastMayHaveGone:
            String(localized: "Your last move of this coin may have gone through after all. Look in Activity first, and try again only if you want a second one.")
        case .notTrusted: String(localized: "The swap service sent something this app can't check, so it stopped.")
        case .wrongClock: String(localized: "This phone's clock is wrong. Set it to automatic in the Settings app.")
        case .keyTrouble: String(localized: "This phone could not open your key. Try again.")
        case .alreadySent: String(localized: "That one is already on its way. Look in Activity before you do it again.")
        case .notSaved: String(localized: "This phone could not write it down first. Check that it has free space.")
        }
    }

    /// The same for a payment of this much of a coin. "A bigger amount" is no way on for somebody who has no more of it.
    func reason(paying amount: Decimal, of coin: WalletCoin) -> String {
        guard case .tooCostly(let share) = self, needsMore(of: coin, paying: amount) else { return reason }
        return String(localized: "That's all you have, and fees and price would take \(share.formatted(.percent.precision(.fractionLength(0...1)))) of it. Add more \(coin.symbol) first.")
    }

    /// Only more of the coin gets past it: all of it is on the table already, or the least is more than there is.
    func needsMore(of coin: WalletCoin, paying amount: Decimal) -> Bool {
        switch self {
        case .belowMinimum(let least?): least > coin.balance
        case .tooCostly, .belowMinimum(nil): amount >= coin.balance
        default: false
        }
    }

    /// Only another amount gets past these.
    var isAboutAmount: Bool {
        switch self {
        case .belowMinimum, .notEnough: true
        default: false
        }
    }

    /// NEAR Intents has closed the way. Nobody can do anything about it, and it passes by itself.
    var isPaused: Bool { if case .paused = self { true } else { false } }

    /// Only another address gets past these.
    var isAboutAddress: Bool { [.badAddress, .ownAddress, .coinAddress, .cannotSendThere].contains(self) }
}

extension Date {
    /// "Sunday 1:57 AM", for an end up to a day away. The time alone would read as today.
    var dayAndTime: String { formatted(.dateTime.weekday(.wide).hour().minute()) }
}

extension WalletActivity.Status {
    var title: LocalizedStringResource {
        switch self {
        case .checking: "Checking"
        case .moving: "On its way"
        case .done: "Done"
        case .refunded: "Refunded"
        case .held: "Not there yet"
        case .neverLeft: "Not sent"
        case .short: "Too little came"
        }
    }

    /// The money is in the balance it was meant to leave.
    var isBack: Bool { self == .refunded || self == .neverLeft }
    /// Nothing left to find out.
    var isOver: Bool { self == .done || isBack }
}

extension WalletActivity {
    /// How long an answer may take before anybody has to wonder. In the first seconds nothing is wrong, and "Checking" would sound as if something were.
    private static let handover: TimeInterval = 20
    /// From when a move without an answer says so. Nil for one that has its answer.
    var wondersAt: Date? { status == .checking ? date.addingTimeInterval(Self.handover) : nil }
    var isNew: Bool {
        if case .received = kind { return false }
        return wondersAt.map { .now < $0 } ?? false
    }

    /// What happened to the money, said first.
    func story(_ find: (WalletCoin.ID) -> WalletCoin?) -> String {
        if isNew { return String(localized: "You said yes, and NEAR Intents is taking it. That takes a few seconds.") }
        switch kind {
        case .swap(let paid, let from, let got, let to):
            guard let from = find(from), let to = find(to) else { return "" }
            let money = from.exactAmount(paid)
            return switch status {
            case .checking: unknown(money)
            case .moving: String(localized: "Your \(money) is on its way. This usually takes under a minute. You can leave, and it shows in Activity.")
            case .done, .short: String(localized: "\(to.amount(got)) is in your balance.")
            case .held: String(localized: "Your \(money) left your balance and not all of it has arrived yet. The swap service has a problem with it. The app keeps asking. If it takes long, contact support.")
            case .refunded where arrived == nil:
                String(localized: "Your \(from.exactAmount(back ?? paid)) came back to your balance. Nobody could fill the swap at your price.")
            case .refunded: String(localized: "\(from.exactAmount(back ?? 0)) came back to your balance. The rest went through as \(to.amount(arrived ?? 0)).")
            case .neverLeft where arrived == nil: String(localized: "Your \(money) never left your balance. You can try again.")
            case .neverLeft: String(localized: "\(from.exactAmount(back ?? 0)) never left your balance. The rest went through as \(to.amount(arrived ?? 0)).")
            }
        case .sent(let amount, let coin, let address, _):
            guard let coin = find(coin) else { return "" }
            let money = coin.exactAmount(amount), place = address.shortAddress
            return switch status {
            case .checking: unknown(money)
            case .moving: String(localized: "Your \(money) is on its way to \(place). This usually takes under a minute. You can close this.")
            case .done, .short: String(localized: "\(coin.amount(arrived ?? amount)) arrived at \(place).")
            case .held: String(localized: "Your \(money) left your balance and not all of it has reached \(place) yet. The swap service has a problem with it. The app keeps asking. If it takes long, contact support.")
            case .refunded where arrived == nil: String(localized: "Your \(coin.exactAmount(back ?? amount)) came back to your balance. It did not reach \(place).")
            case .refunded: String(localized: "\(coin.exactAmount(back ?? 0)) came back to your balance. The other \(coin.amount(arrived ?? 0)) reached \(place).")
            case .neverLeft where arrived == nil: String(localized: "Your \(money) never left your balance. You can try again.")
            case .neverLeft: String(localized: "\(coin.exactAmount(back ?? 0)) never left your balance. The other \(coin.amount(arrived ?? 0)) reached \(place).")
            }
        case .received(let amount, let coin):
            guard let coin = find(coin) else { return "" }
            return switch status {
            case .done: String(localized: "\(coin.amount(amount ?? 0)) is in your balance.")
            case .short(let missing, let until):
                String(localized: "\(coin.exactAmount(amount ?? 0)) came, which is too little. Send \(coin.exactAmount(missing)) more to the same address before \(until.dayAndTime), or it goes to your balance as it is.")
            case .refunded, .neverLeft: String(localized: "Your \(coin.symbol) is still at your own address, and safe.")
            case .checking: String(localized: "Your \(coin.symbol) is on its way into your balance.")
            case .moving where isConfirmed: String(localized: "Your \(amount.map(coin.exactAmount) ?? coin.symbol) is confirmed and on its way into your balance. You can leave, it goes on by itself.")
            case .moving: String(localized: "Your \(amount.map(coin.exactAmount) ?? coin.symbol) was seen on the network. Once it is confirmed it goes into your balance. You can leave, it goes on by itself.")
            case .held: String(localized: "Your \(coin.symbol) reached the swap service and is not in your balance yet. The service has a problem with it. The app keeps asking. If it takes long, contact support.")
            }
        }
    }

    private func unknown(_ money: String) -> String {
        String(localized: "We're checking if your \(money) went. It takes a few minutes. Please wait before you try again.")
    }
}

/// How far a move has come, in the same words everywhere.
struct MoveStep: Equatable {
    enum State { case done, current, later }

    let text: String
    let state: State
}

extension WalletActivity {
    /// Three steps. None for money that is back, or that waits for more.
    func steps(_ find: (WalletCoin.ID) -> WalletCoin?) -> [MoveStep] {
        let isKnown = status != .checking, isDone = status == .done
        let waits = isNew ? String(localized: "Handing it over") : String(localized: "Still checking")
        let words: [String]
        switch (status, kind) {
        case (.refunded, _), (.neverLeft, _), (.short, _): return []
        case (_, .swap(let paid, let from, _, let to)):
            guard let from = find(from), let to = find(to) else { return [] }
            words = [
                isKnown ? String(localized: "Sent \(from.exactAmount(paid))") : String(localized: "Approved by you"),
                isDone ? String(localized: "Swapped to \(to.symbol)") : isKnown ? String(localized: "Swapping to \(to.symbol)") : waits, String(localized: "In your balance"),
            ]
        case (_, .sent(let amount, let coin, let address, let network)):
            guard let coin = find(coin) else { return [] }
            words = [
                isKnown ? String(localized: "Sent \(coin.exactAmount(amount))") : String(localized: "Approved by you"),
                isDone ? String(localized: "Crossed to \(network.name)") : isKnown ? String(localized: "Crossing to \(network.name)") : waits,
                isDone ? String(localized: "Arrived at \(address.shortAddress)") : String(localized: "Arrives at \(address.shortAddress)"),
            ]
        case (_, .received):
            words = isKnown
                ? [String(localized: "Seen on the network"), String(localized: "Confirmed"), String(localized: "In your balance")]
                : [String(localized: "Approved by you"), String(localized: "Moving into your balance"), String(localized: "In your balance")]
        }
        var isReceiving = false
        if case .received = kind { isReceiving = isKnown }
        let current = status == .done ? words.count : isReceiving && isConfirmed ? 2 : 1
        return words.enumerated().map { MoveStep(text: $1, state: $0 < current ? .done : $0 == current ? .current : .later) }
    }

    /// For the card on Home: what it is.
    func name(_ find: (WalletCoin.ID) -> WalletCoin?) -> String {
        let isDone = status == .done
        switch kind {
        case .swap(let paid, let from, _, let to):
            let paid = find(from)?.amount(paid) ?? "", to = find(to)?.symbol ?? ""
            return isDone ? String(localized: "Swapped \(paid) to \(to)") : String(localized: "Swapping \(paid) to \(to)")
        case .sent(let amount, let coin, _, _):
            let amount = find(coin)?.amount(amount) ?? ""
            return isDone ? String(localized: "Sent \(amount)") : String(localized: "Sending \(amount)")
        case .received(let amount, let coin):
            let coin = find(coin), what = amount.flatMap { coin?.amount($0) } ?? coin?.symbol ?? ""
            return isDone ? String(localized: "Received \(what)") : String(localized: "Receiving \(what)")
        }
    }

    /// And where it is.
    func place(_ find: (WalletCoin.ID) -> WalletCoin?) -> String {
        switch (status, kind) {
        case (.checking, _): isNew ? String(localized: "Approved. Handing it over") : String(localized: "Checking whether it went")
        case (.moving, .received): isConfirmed ? String(localized: "Confirmed. Going into your balance") : String(localized: "Found. The network is confirming it")
        case (.moving, .swap): String(localized: "On its way to your balance")
        case (.moving, .sent(_, _, let address, _)): String(localized: "On its way to \(address.shortAddress)")
        case (.done, .sent(_, _, let address, _)): String(localized: "Arrived at \(address.shortAddress)")
        case (.done, _): String(localized: "In your balance now")
        case (.refunded, _): String(localized: "Came back to your balance")
        case (.neverLeft, _): String(localized: "Never left your balance")
        case (.held, _): String(localized: "Not there yet. The app keeps asking")
        case (.short(let missing, _), .received(_, let coin)): String(localized: "Too little came. Send \(find(coin)?.exactAmount(missing) ?? "more")")
        case (.short, _): String(localized: "Too little came")
        }
    }
}
