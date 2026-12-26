import Foundation

/// A part of a card about money, in the order it stands there.
enum CardPart: CaseIterable {
    case coin, amount, address, network, goal

    /// For the model, and for the person.
    var name: String { switch self { case .coin: "which coin"; case .amount: "how much"; case .address: "who gets it"; case .network: "which network"; case .goal: "the coin they get" } }
    fileprivate var shown: String {
        switch self {
        case .coin: String(localized: "the coin")
        case .amount: String(localized: "how much")
        case .address: String(localized: "who gets it")
        case .network: String(localized: "the network")
        case .goal: String(localized: "the coin you get")
        }
    }
}

extension AgentCard {
    /// What is still missing on it.
    var open: [CardPart] {
        switch self {
        case .send(let draft): (draft.coin == nil ? [.coin] : []) + (draft.amount == nil ? [.amount] : []) + (draft.address == nil ? [.address] : []) + (draft.network == nil ? [.network] : [])
        case .swap(let draft): (draft.pay == nil ? [.amount] : []) + (draft.to == nil ? [.goal] : [])
        default: []
        }
    }
}

/// What the agent says once it has put up a card with an empty part. Whoever reads "995 USDC is on the card" doesn't look at the card any more, so this is not asked of the model nicely. A
/// sentence that names a value for an empty part, or speaks of that part as if it were there, is left out. Where nobody has said that a part is empty, the app does. The lists hold the words
/// this app can read, so a word that is missing ends in the app's own line, and never in a wrong one.
struct CardWords {
    let coins: [WalletCoin]
    private var open: [CardPart] = [], said: Set<CardPart> = []
    /// Amounts on the cards, and the numbers the model was told to explain: what they hold, or their limit.
    private var filled: [OwnWords.Amount] = [], facts: [OwnWords.Amount] = []
    /// With a card in front of them each sentence is looked at, whole or not.
    private var hasCard = false
    /// There is a card from before and none in this answer. Then only what it says about a card counts.
    private var isOld = true
    private var coinsThere: Set<WalletCoin.ID> = []
    private var held = "", last: Character?
    /// Of a sentence.
    private var ends: Regex<Substring> { #/[.!?]["*)\u{201D}]*\s+|\n+|[\u{3002}\u{FF01}\u{FF1F}]/# }

    /// `standing` is the card that is there already.
    init(_ coins: [WalletCoin], standing: AgentCard?) {
        self.coins = coins
        if let standing { put(standing) }
    }

    /// `told` is what the model heard about it.
    mutating func add(_ card: AgentCard, told: String) {
        guard card.isMoney else { return }
        if isOld { (open, coinsThere, filled, isOld) = ([], [], [], false) }
        put(card)
        facts += OwnWords(text: told, isAsking: false).amounts.filter { !filled.contains($0) }
    }

    private mutating func put(_ card: AgentCard) {
        hasCard = hasCard || card.isMoney
        open += card.open.filter { !open.contains($0) }
        let (there, amount) = switch card {
        // "On Arbitrum" is the network that is there, and not the coin of that name.
        case .send(let draft): ([draft.coin] + coins.filter { $0.name == draft.network?.name }.map(\.id), draft.amount)
        case .swap(let draft): ([draft.from, draft.to], draft.pay)
        default: ([], nil)
        }
        coinsThere.formUnion(there.compactMap(\.self))
        if let amount { filled.append(.coins(amount)) }
    }

    /// Whole sentences only. The last one waits for its end.
    mutating func take(_ text: String) -> String {
        guard hasCard else { return text }
        held += text
        guard let end = held.matches(of: ends).last?.range.upperBound else { return "" }
        let part = String(held[..<end])
        held = String(held[end...])
        return checked(part)
    }

    /// The rest, and at the end of the answer what nobody has said.
    mutating func finish(isOver: Bool) -> String {
        guard hasCard else { return "" }
        var text = checked(held)
        held = ""
        if isOver, !isOld, !open.isEmpty, !Set(open).isSubset(of: said) {
            let line = String(localized: "Still open on the card: \(CardPart.allCases.filter(open.contains).map(\.shown).formatted(.list(type: .and))).")
            text += (last?.isWhitespace == false ? " " : "") + line
            said = Set(open)
        }
        return text
    }

    private mutating func checked(_ text: String) -> String {
        var shown = "", start = text.startIndex
        for end in text.matches(of: ends).map(\.range.upperBound) + [text.endIndex] where end > start {
            let sentence = String(text[start..<end])
            if !isClaim(sentence) { shown += sentence }
            start = end
        }
        last = shown.last ?? last
        return shown
    }

    // MARK: One sentence

    /// Clause by clause: "25 USDC to that address, just pick the network" is right about the network and wrong about the address.
    private mutating func isClaim(_ sentence: String) -> Bool {
        let plain = sentence.replacing("*", with: "").lowercased().replacing("\u{2019}", with: "'")
        if plain.contains(Self.deed) { return true }
        if open.isEmpty || plain.contains(Self.warning) || isOld && !plain.contains(Self.card) { return false }
        // "You only hold 1,000 USDC, so 5,000 won't fit."
        let explains = OwnWords(text: plain, isAsking: false).amounts.contains(where: facts.contains)
        var told: Set<CardPart> = []
        for clause in plain.split(separator: #/[,;:]\s(?!like|such)|\s\(|\)/#).map(String.init) {
            let asks = clause.contains(Self.filling)
            for part in open {
                if !(explains && part == .amount), names(part, clause, asks) { return true }
                guard clause.contains(Self.word(for: part)) else { continue }
                if !asks { return true }
                told.insert(part)
            }
        }
        said.formUnion(told)
        return false
    }

    /// Whether there is a value for it in here.
    private func names(_ part: CardPart, _ clause: String, _ asks: Bool) -> Bool {
        switch part {
        case .amount:
            let words = OwnWords(text: clause, isAsking: false), amounts = words.clearAmounts(coins)
            return (words.isUnclear || !amounts.isEmpty) && !amounts.contains(where: filled.contains)
        case .address: return clause.contains(#/0x[0-9a-f]{3,}|[0-9a-z]{4,}(?:\.{2,3}|\u{2026})[0-9a-z]{3,}|[0-9a-z]{26,}|\ba[1-6]\b|\.near\b/#)
        // "Pick another one, like Ethereum" is advice.
        case .network: return !asks && Self.places.contains { name in clause.ranges(of: name).contains { Self.isWord($0, in: clause) } }
        case .coin, .goal: return !asks && OwnWords(text: clause, isAsking: false).named(coins).contains { !coinsThere.contains($0.id) }
        }
    }

    private static func isWord(_ range: Range<String.Index>, in text: String) -> Bool {
        (range.lowerBound == text.startIndex || !text[text.index(before: range.lowerBound)].isLetter) && (range.upperBound == text.endIndex || !text[range.upperBound].isLetter)
    }

    private static let places: [String] = Network.allCases.map { $0.name.lowercased() }

    // MARK: The words it can read

    private static func word(for part: CardPart) -> Regex<Substring> {
        switch part {
        case .coin, .goal: #/\bcoins?\b|\btokens?\b|moneda|münze|monnaie|moneta|moeda|\bmunt|монет|币|コイン|코인/#
        case .amount: #/\bamount|how much|cantidad|importe|monto|cu[aá]nto|montant|combien|betrag|wie ?viel|importo|quant[ioa]|\bvalor\b|bedrag|hoeveel|kwot|сумм|сколько|miktar|tutar|jumlah|s[oố] ti[eề]n|金额|金額|数量|금액/#
        case .address: #/address|recipient|\bwho(?:m|se)?\b|direcci|destinat|adres|indirizz|endere|адрес|получател|одержувач|alamat|penerima|[dđ]ịa chỉ|người nhận|地址|アドレス|宛先|주소/#
        case .network: #/network|\bchain\b|\bred\b|réseau|netzwerk|\brete\b|\brede\b|netwerk|\bsie[cć]|сеть|сети|мереж|\ba[gğ][ıi]?\b|jaringan|mạng|网络|ネットワーク|네트워크/#
        }
    }

    private static var card: Regex<Substring> { #/\bcards?\b|tarjeta|karte\b|\bcarte\b|\bcarta\b|cartão|kaart|\bkart[aey]?\b|карт|kartu|thẻ|卡|カード|카드/# }

    /// Doing it, and not having done it: "add", and never "added".
    private static var filling: Regex<Substring> {
        #/\b(?:add|fill|paste|enter|type|tap|pick|choose|select|scan|missing|empty|blank|open|añade|agrega|pega|elige|elijas|escoge|rellena|falta|faltan|escribe|introduce|pon|ajoute[rz]?|rempli[rs]?|collez?|choisi[rs]|choisissez|saisi[rs]|manque|trage?|f[uü]lle?|f[uü]ge?|w[aä]hle?|erg[aä]nze?|fehlt|fehlen|gib|offen|aggiungi|inserisci|compila|incolla|scegli|manca|mancano|adicione|preencha|cole|escolha|insira|coloque|vul|plak|kies|voeg|ontbreekt|dodaj|wklej|wybierz|uzupełnij|wpisz|brakuje|ekle|yapıştır|seç|gir|doldur|eksik|tambahkan|tempel|pilih|isi|masukkan|thêm|dán|chọn|điền|nhập)\b|добавь|вставь|выбер|вибер|укаж|вкаж|впиш|заполн|заповн|填|选|選|粘|输入|入力|貼|입력|선택|붙여/#
    }

    /// It moves nothing and takes nothing back, so this is never so. "You sent 40 USDC yesterday" and "once it's sent" are.
    private static var deed: Regex<Substring> {
        #/\bi(?:'ve| have)?(?: just| already| now| also)* (?:sent|swapped|moved|transferred|paid|converted|bought|sold|cancell?ed)\b|^\W*(?:(?:done|ok|okay|all set|great)\W+)?(?:it's|it is|it has been|it's been|that's) (?:now |all |already )*(?:sent|gone|paid|cancell?ed)\b/#
    }

    /// Nobody is kept from a warning, whatever it names.
    private static var warning: Regex<Substring> {
        #/\bscam|\bfraud|phishing|suspicious|red flag|(?:don't|do not|never|wouldn't) (?:send|pay|approve)|estafa|fraude|cuidado con|betrug|arnaque|truffa|\bgolpe|oplicht|oszust|мошен|шахрай|dolandır|penipu|lừa đảo|诈骗|骗|詐欺|사기/#
    }
}
