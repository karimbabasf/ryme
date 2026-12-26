import SwiftUI

@MainActor
@Observable
final class SendModel {
    enum Step: Equatable {
        case edit, review
    }

    private(set) var step = Step.edit
    private(set) var coin: WalletCoin
    private(set) var entry: AmountEntry
    private(set) var network: WalletNetwork?
    /// Where this address could live, before the coin has its say.
    private(set) var addressNetworks: [WalletNetwork] = []
    private(set) var quote: WalletSendQuote?
    private(set) var problem: WalletProblem?
    private(set) var isQuoting = false
    private(set) var tracked: WalletActivity?
    let approving = Approving()
    /// The network a scanned code named, for as long as its address stays.
    private var code: AddressText.Code?
    private var readLast = ""
    var address = ""
    private let service: any WalletService
    /// Whoever has got something from this wallet, by the word of any of its devices. It is here only to tell an address apart that looks like one of theirs.
    var paid: [String] = [] {
        didSet {
            guard paid != oldValue, imitated != nil else { return }
            readAddress()
            edit()
        }
    }

    /// Those of them this phone paid itself. Known before `paid`, so that nobody of them is called an imitation for a moment.
    var paidHere: [String] = [] {
        didSet { if paidHere != oldValue, addressNetworks.isEmpty { readAddress() } }
    }

    init(coin: WalletCoin, service: any WalletService) {
        self.coin = coin
        self.service = service
        entry = AmountEntry(decimals: coin.decimals, unit: coin.symbol)
    }

    var choices: [WalletNetwork] { coin.networks.filter { $0.canSend && addressNetworks.contains($0) } }
    var isUnknownAddress: Bool { !address.isEmpty && addressNetworks.isEmpty }
    /// A good address on a network this app does not send to.
    var deadEnd: WalletNetwork? { addressNetworks.contains(where: \.canSend) ? nil : addressNetworks.first }
    /// The address is fine, and another coin can go there.
    var needsOtherCoin: Bool { isWrongNetwork && deadEnd == nil }
    var isWrongNetwork: Bool { !addressNetworks.isEmpty && choices.isEmpty }

    /// Only more of the coin gets past what is in the way.
    var needsMore: Bool { problem?.needsMore(of: coin, paying: entry.amount) == true }

    /// Somebody they paid, whose address this one only looks like. An address this phone paid is no imitation: a move from another device can't make a stranger of a friend.
    var imitated: String? { paidHere.contains { MoneyRules.isSame($0, address) } ? nil : paid.first { AddressText.looksLike(address, $0) } }

    /// Not every exchange is on the list that is asked about an address, so its owner is told as well.
    var memoNote: String? {
        network?.id == Network.ton.rawValue ? String(localized: "If an exchange gave you a memo with this address, don't send from here. This app can't add it, so the money could be lost.") : nil
    }

    /// Why nothing can go to this address, for the line under it.
    var addressNote: String? {
        if imitated != nil { return String(localized: "This isn't the address you paid before. It only starts and ends the same, which is a known scam. Copy it again from the person you're paying.") }
        if let problem, problem.isAboutAddress { return problem.reason }
        if code?.hasMemo == true { return String(localized: "This code asks for a memo that this app can't send. Without it the money could be lost, so ask for an address that needs none.") }
        if let network = deadEnd { return String(localized: "This app can't send on \(network.name). Exchanges there need a memo that it can't add, so the money could be lost.") }
        if isUnknownAddress { return String(localized: "This app does not know that kind of address. Check it, letter by letter.") }
        guard isWrongNetwork, let first = addressNetworks.first else { return nil }
        return addressNetworks.count > 1
            ? String(localized: "\(coin.name) can't go to this address. It is for \(first.name) and networks like it, so pick another coin.")
            : String(localized: "\(coin.name) can't go to this address. It is on the \(first.name) network, so pick another coin.")
    }

    func readAddress() {
        problem = nil
        let read = AddressText.read(address)
        if read.network != nil || read.address != code?.address { code = read }
        // Another address is another person, so the network is asked again.
        if read.address != readLast { network = nil }
        address = read.address
        readLast = address
        // One that imitates another goes nowhere, like one that is none.
        addressNetworks = address.isEmpty || imitated != nil || code?.hasMemo == true ? [] : service.networks(for: address).filter { code?.network == nil || $0.id == code?.network }
        settleNetwork()
    }

    func pick(_ next: WalletCoin) {
        coin = next
        entry = AmountEntry(decimals: next.decimals, unit: next.symbol)
        problem = nil
        settleNetwork()
    }

    func pick(_ next: WalletNetwork?) {
        guard next.map(choices.contains) ?? true else { return }
        network = next
        problem = nil
    }

    private func settleNetwork() {
        if let network, choices.contains(network) { return }
        network = choices.count == 1 ? choices.first : nil
    }

    func clearProblem() { problem = nil }

    func review() async {
        guard let network else { return }
        let request = WalletSendRequest(coin: coin.id, network: network, address: address, amount: entry.amount)
        isQuoting = true
        defer { isQuoting = false }
        do throws(WalletProblem) {
            let fresh = try await service.sendQuote(request)
            if Task.isCancelled { return }
            quote = fresh
            problem = nil
            withAnimation(Theme.spring) { step = .review }
        } catch {
            if Task.isCancelled { return }
            problem = error
        }
    }

    /// Back to the form. A send that has not been signed yet stops here.
    func edit() {
        approving.callOff()
        withAnimation(Theme.spring) {
            step = .edit
            problem = nil
        }
    }

    /// Back to the form after the money came back, for as much as did.
    func again() {
        if let rest = tracked?.rest { entry.take(percent: 100, of: rest) }
        withAnimation(Theme.spring) { tracked = nil }
        edit()
    }

    func submit(_ approval: WalletApproval, card: UUID? = nil, instead: [UUID] = []) async -> WalletProblem? {
        guard var quote else { return .noPrice }
        (quote.card, quote.instead) = (card, instead)
        switch await approving.run({ [service, quote] () async throws(WalletProblem) in try await service.send(quote, approval: approval) }) {
        case nil: return nil
        case .success(let sent):
            withAnimation(Theme.spring) { tracked = sent }
            return nil
        case .failure(let error):
            switch error {
            case .faceIDRefused, .wrongPassword: break
            // The button says why, and the new numbers take the place of the old ones.
            case .priceMoved: await review()
            default: problem = error
            }
            return error
        }
    }

    func track(_ update: WalletActivity) {
        withAnimation(Theme.spring) { tracked = update }
    }
}

enum AddressText {
    /// "0x52 9084 0009". Names such as somebody.near stay whole.
    static func grouped(_ address: String) -> String {
        guard address.count > 14, !address.contains(".") else { return address }
        let letters = Array(address)
        return stride(from: 0, to: letters.count, by: 4)
            .map { String(letters[$0..<min($0 + 4, letters.count)]) }
            .joined(separator: " ")
    }

    /// Scammers make addresses with the start and the end of one that somebody pays, and wait for the wrong one to be copied. By chance that is one in hundreds of millions.
    static func looksLike(_ address: String, _ other: String) -> Bool {
        guard !MoneyRules.isSame(address, other), address.count >= 25, other.count >= 25 else { return false }
        func ends(_ text: String) -> (Substring, Substring) {
            // What every address of a network starts with says nothing.
            let bare = text.lowercased().replacing(#/^(?:0x|bc1[qp]?|ltc1[qp]?|addr1[qv]?|(?:bitcoincash:)?q|t(?=[a-z0-9]{33}$))/#, with: "")
            return (bare.prefix(3), bare.suffix(4))
        }
        return ends(address) == ends(other)
    }

    struct Code: Equatable {
        var address: String
        /// The code asks for a memo too. Without it the money could be nobody's, so it is never left out in silence.
        var hasMemo = false
        /// What the code said, by this app's name for it. A chain the app does not know keeps its number, and matches nothing.
        var network: String?
    }

    /// `label` and `message` are for the payer's own eyes. What begins with `req-` has to be understood, or the code is not to be paid (BIP21).
    /// The same names as in telegram/src/engine/payment-code.ts.
    private static func asksForMemo(_ text: String) -> Bool {
        guard let start = text.firstIndex(of: "?") else { return false }
        return text[text.index(after: start)...].split(whereSeparator: { "&?;".contains($0) }).contains { pair in
            let halves = pair.split(separator: "=", maxSplits: 1), name = String(halves[0]).removingPercentEncoding ?? String(halves[0])
            return halves.count == 2 && name.wholeMatch(of: #/memo(?:[_\-]?(?:id|text|hash))?|reference|dt|tag|dest(?:ination)?[_\-]?tag|(?:tx[_\-]?)?payment[_\-]?id|text|bin|comment|req-.*/#.ignoresCase()) != nil
        }
    }

    private static let chains = ["1": "eth", "10": "op", "56": "bsc", "137": "pol", "8453": "base", "42161": "arb", "43114": "avax"]

    /// An address, or the address and network in a payment code. In `ethereum:<contract>@8453/transfer?address=<person>`
    /// the first address is the coin's contract, and money sent there is gone.
    static func read(_ raw: String) -> Code {
        let text = raw.filter { !$0.isWhitespace }, hasMemo = asksForMemo(text)
        if text.lowercased().hasPrefix("ton:") { return Code(address: clean(raw).replacing(#/^transfer\//#, with: ""), hasMemo: hasMemo, network: Network.ton.rawValue) }
        guard text.lowercased().hasPrefix("ethereum:") else { return Code(address: clean(raw), hasMemo: hasMemo) }
        let halves = text.dropFirst("ethereum:".count).split(separator: "?", maxSplits: 1)
        let path = (halves.first ?? "").split(separator: "/"), target = (path.first ?? "").split(separator: "@")
        let network = target.count > 1 ? chains[String(target[1])] ?? String(target[1]) : nil
        // This calls a contract, so the address in it is the contract's. The form then says that it is not an address.
        if halves.count > 1, halves[1].contains(#/(?:^|&)(?:data|function|bytecode)=/#.ignoresCase()) { return Code(address: text, network: network) }
        guard path.count > 1 else { return Code(address: clean(raw), hasMemo: hasMemo, network: network) }
        let person = halves.count > 1 ? halves[1].split(separator: "&").first { $0.hasPrefix("address=") }?.dropFirst("address=".count) : nil
        // Anything but a transfer to somebody is not an address at all, and the form says so.
        guard path[1] == "transfer", let person else { return Code(address: text, network: network) }
        return Code(address: String(person), hasMemo: hasMemo, network: network)
    }

    /// QR codes often wrap the address: `bitcoin:bc1...?amount=1` becomes `bc1...`.
    static func clean(_ raw: String) -> String {
        var text = raw.filter { !$0.isWhitespace }
        if let colon = text.firstIndex(of: ":") { text = String(text[text.index(after: colon)...]) }
        while text.hasPrefix("/") { text.removeFirst() }
        for mark in ["?", "@"] {
            if let end = text.firstIndex(of: Character(mark)) { text = String(text[..<end]) }
        }
        return text
    }
}
