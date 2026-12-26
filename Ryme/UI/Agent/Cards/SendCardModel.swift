import SwiftUI

/// A send as far as it was said, and what is filled in here by hand. The address is read, the price asked and the money sent by `SendModel`, the same as
/// on the send page. Nothing is chosen for anybody, apart from a network when there is only one.
@MainActor
@Observable
final class SendCardModel {
    private var start: SendDraft
    /// As with a swap.
    private let id: UUID
    private let replaces: [UUID]
    /// From the moment there is a coin.
    private(set) var send: SendModel?
    /// Its coins were looked up, so a coin that is missing now is one to ask for.
    private(set) var isPrepared = false
    /// The one they said or tapped. It stays while the address is missing, and for another address that can be reached over it.
    private var network: WalletNetwork?
    /// Where only these may get something, by their own settings.
    var onlyTo: [String]?
    /// Whoever got something from them before, so that an address that only looks like one of theirs is told apart.
    var paid: [String] = [] { didSet { send?.paid = paid } }
    /// Those of them this phone paid itself.
    var paidHere: [String] = [] { didSet { send?.paidHere = paidHere } }
    private(set) var isDeclined = false
    /// A newer card took its place. Nothing can be approved here any more, and an approval that isn't signed yet is called off.
    var isReplaced = false { didSet { if isReplaced { send?.approving.callOff() } } }
    private(set) var isOld = false
    private(set) var isResting = false
    private(set) var touches = 0
    /// Its owner was sent to Activity from here. After that the button tries again.
    var hasLooked = false
    private var isAwake = false
    /// What stopped the last try, when it was neither the face nor the password.
    private(set) var trouble: WalletProblem?
    private var attempt = 0
    private var hasToldOfFailure = false
    /// As with a swap.
    private var isPartlyDone = false
    /// The address that was read last. The page tells of the one the card came with too.
    private var lastRead: String?

    init(_ draft: SendDraft, id: UUID = UUID(), replaces: [UUID] = []) { (start, network, self.id, self.replaces) = (draft, draft.network, id, replaces) }

    // MARK: What is on it

    /// Right now, with what was filled in by hand.
    var draft: SendDraft {
        guard let send else { return start }
        let isRead = !send.addressNetworks.isEmpty
        return SendDraft(
            coin: send.coin.id, network: isRead ? send.network : network.flatMap { send.coin.networks.contains($0) ? $0 : nil }, address: isRead ? send.address : nil,
            amount: send.entry.amount > 0 ? send.entry.amount : nil, known: start.known
        )
    }

    /// What would be sent. Nil until every part of it is there.
    var request: WalletSendRequest? {
        guard let send, let network = send.network, send.entry.amount > 0, isAllowed else { return nil }
        return WalletSendRequest(coin: send.coin.id, network: network, address: send.address, amount: send.entry.amount)
    }

    /// Their settings may keep it to people they have paid.
    var isAllowed: Bool { onlyTo.map { only in only.contains { MoneyRules.isSame($0, send?.address ?? "") } } ?? true }

    func prepare(_ find: (WalletCoin.ID) -> WalletCoin?, isLoaded: Bool, service: any WalletService) {
        guard !isPrepared, isLoaded else { return }
        isPrepared = true
        // One this wallet doesn't have is asked for, like one nobody named.
        if let coin = start.coin.flatMap(find) { pick(coin, service: service) } else { start.coin = nil }
    }

    /// What they said without a coin stays. Twenty-five of one coin are not twenty-five of another, so from then on another coin starts without an amount.
    func pick(_ coin: WalletCoin, service: any WalletService) {
        guard coin.id != send?.coin.id else { return }
        if let send { send.pick(coin) } else {
            let new = SendModel(coin: coin, service: service)
            (new.paidHere, new.paid) = (paidHere, paid)
            new.address = start.address ?? ""
            new.readAddress()
            lastRead = new.address
            // They named one that this coin can't go over, so the only other one is theirs to pick as well.
            if start.address != nil, start.network.map({ !new.choices.contains($0) }) ?? (coin.id == start.coin) { new.pick(nil as WalletNetwork?) }
            if let amount = start.amount { new.entry.take(percent: 100, of: amount.rounded(coin.decimals, .down)) }
            send = new
        }
        keepNetwork()
    }

    func pick(_ network: WalletNetwork) {
        self.network = network
        send?.pick(network)
    }

    /// After each change to it. Another address is asked for its network again, unless they said one that it has.
    func readAddress() {
        guard let send, send.address != lastRead else { return }
        send.readAddress()
        lastRead = send.address
        keepNetwork()
    }

    private func keepNetwork() {
        guard let send, let network, send.choices.contains(network) else { return }
        send.pick(network)
    }

    // MARK: Its price

    /// As with a swap.
    var wasApproved: Bool { isPartlyDone || send?.tracked != nil || isUnderWay }
    var isUnderWay: Bool { send?.approving.isUnderWay == true }
    var isOpen: Bool { send?.tracked == nil && !isDeclined && !isReplaced }
    var isClosed: Bool { isReplaced && send?.tracked == nil && !isUnderWay }

    /// Only a tap gets a quote now.
    var isWaiting: Bool { request != nil && (isOld || (isResting && send?.quote == nil)) }

    /// The quote is for exactly what is on the card.
    var isReady: Bool {
        guard let send, let request, let quote = send.quote, send.problem == nil, !send.isQuoting, !isOld else { return false }
        // A code may write an address in capitals. It is signed in small letters, which mean the same.
        let spelled = request.address == request.address.uppercased() ? [request.address, request.address.lowercased()] : [request.address]
        return spelled.contains { quote.request == WalletSendRequest(coin: request.coin, network: request.network, address: $0, amount: request.amount) }
    }

    struct Watch: Equatable {
        var request: WalletSendRequest?
        var balance: Decimal
        var attempt: Int
        var isOn: Bool
    }

    func watch(balance: Decimal, isLast: Bool) -> Watch {
        Watch(request: request, balance: balance, attempt: attempt, isOn: isOpen && (isLast || isAwake) && !isResting && request != nil)
    }

    /// Asks for a quote, and for the next one before that runs out.
    func keepQuoted(balance: Decimal) async {
        guard let send, let request, request.amount <= balance else { return }
        send.clearProblem()
        guard (try? await Task.sleep(for: .milliseconds(250))) != nil else { return }
        while !Task.isCancelled {
            await send.review()
            guard !Task.isCancelled, send.problem == nil, let quote = send.quote else { return }
            try? await Task.sleep(for: .seconds(max(1, quote.expiresAt.timeIntervalSinceNow - 4)))
        }
    }

    func touch() {
        touches += 1
        (isResting, isOld, hasLooked, isAwake, trouble) = (false, false, false, true, nil)
    }

    /// Something on it was changed by hand. What was being approved is not on the card any more.
    func edited() {
        send?.approving.callOff()
        touch()
    }

    func renew() {
        touch()
        send?.clearProblem()
        attempt += 1
    }

    func rest() { (isResting, isAwake) = (true, false) }

    func expire() async {
        guard let quote = send?.quote else { return isOld = false }
        isOld = quote.expiresAt <= .now
        guard !isOld, (try? await Task.sleep(for: .seconds(quote.expiresAt.timeIntervalSinceNow))) != nil else { return }
        isOld = true
    }

    // MARK: Their answer

    /// As with a swap.
    func decline() -> Bool {
        guard !isUnderWay else { return false }
        withAnimation(Theme.spring) { isDeclined = true }
        return true
    }

    func approve(_ approval: WalletApproval, note: (AgentCardOutcome) -> Void) async -> WalletProblem? {
        guard let send, isOpen, isReady else { return .noPrice }
        touch()
        let problem = await send.submit(approval, card: id, instead: replaces)
        if let sent = send.tracked {
            note(.approved(sent.id))
            return nil
        }
        switch problem {
        case .faceIDRefused, .wrongPassword, .waitToTry: return problem
        case nil: return nil
        default:
            withAnimation(Theme.spring) { trouble = problem }
            note(.failed)
            return nil
        }
    }

    /// Too much, too little or an address that is none: those wait for another one, and nothing has failed.
    func checkForFailure(_ note: (AgentCardOutcome) -> Void) {
        let hasFailed = send?.tracked?.status.isBack == true || send?.problem.map { !$0.isAboutAmount && !$0.isAboutAddress } == true
        if hasFailed, !hasToldOfFailure { note(.failed) }
        hasToldOfFailure = hasFailed
    }

    func again() {
        isPartlyDone = isPartlyDone || send?.tracked?.arrived != nil
        send?.again()
        renew()
    }
}
