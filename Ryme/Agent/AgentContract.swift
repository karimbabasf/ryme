import Foundation

// The seam between the agent's brain and its screens. The brain sends these, the screens draw them, and neither knows
// more about the other. Amounts, prices and addresses in here come from the wallet or a chain, never from the model's words.

/// Whoever answers. One stream for one message, ending when the answer is complete.
@MainActor
protocol AgentBrain {
    /// Get ready before the first word is typed: the proof of the model's hardware takes seconds the first time.
    func warmUp()
    func answer(_ text: String, in chat: UUID) -> AsyncStream<AgentSignal>
    /// What became of a card, so the agent knows it next time it is asked.
    func noted(_ outcome: AgentCardOutcome, on card: UUID, in chat: UUID)
    /// What somebody filled in or changed on a card by hand. "Make it 30" is about the card as they see it.
    func changed(_ card: AgentCard, _ id: UUID, in chat: UUID)
    /// Takes the last turns back, for an edit or another try.
    func rewind(_ chat: UUID, turns: Int)
    func forget(_ chat: UUID)
    /// The name somebody gave a chat, and whether it is pinned.
    func keep(_ chat: UUID, name: String?, isPinned: Bool)

    /// Their yes, and what the agent may set up. Without the yes nothing leaves the phone, not even to get ready.
    var settings: AgentSettings { get }

    /// The chats kept on this phone, the last one used first, to show again after the app was closed.
    func saved() async -> [SavedChat]
    /// What the agent remembers about its person, at most ten lines. They can see them and delete them.
    var facts: [String] { get }
    func forget(fact: String)
    /// Every chat. What it remembers stays.
    func forgetChats()
    /// For a log out: every chat and every fact, off this phone.
    func forgetEverything()
}

/// So a stand-in only needs the first few.
extension AgentBrain {
    func changed(_ card: AgentCard, _ id: UUID, in chat: UUID) {}
    func keep(_ chat: UUID, name: String?, isPinned: Bool) {}
    func saved() async -> [SavedChat] { [] }
    var facts: [String] { [] }
    func forget(fact: String) {}
    func forgetChats() {}
    func forgetEverything() {}
}

/// A chat as it was left. One turn is one message of the person, or everything that answered it.
struct SavedChat: Codable, Equatable, Identifiable, Sendable {
    /// Under the id it was shown with, and what became of it.
    struct Card: Codable, Equatable, Identifiable, Sendable {
        let id: UUID
        var card: AgentCard
        var outcome: AgentCardOutcome?
        /// The older cards it took the place of. None of them can be approved any more, for as long as this one is in the chat. A file from before has none.
        var replaces: [UUID]?
    }

    struct Turn: Codable, Equatable, Sendable {
        let isMine: Bool
        var text: String
        let date: Date
        var cards: [Card] = []
        /// Words of strangers were read for it.
        var readOutside = false
        /// What was looked up, for the model to go on with. Not for a screen.
        var notes: [String] = []
        /// There was a secret in it, and this only holds its place. It is never written to a file.
        var isStopped = false

        private enum CodingKeys: String, CodingKey { case isMine, text, date, cards, readOutside, notes }
    }

    let id: UUID
    var turns: [Turn] = []
    /// Only what somebody chose. A file from before has neither.
    var name: String?
    var pinned: Bool?

    var date: Date { turns.last?.date ?? .distantPast }
    var isPinned: Bool { pinned ?? false }
    /// Its first question, until it gets a name.
    var title: String { name ?? Self.title(for: turns.first(where: \.isMine)?.text ?? "") }

    static func title(for text: String) -> String {
        let line = text.split(separator: "\n").first.map(String.init) ?? text
        guard line.count > 36 else { return line }
        let words = line.prefix(36).split(separator: " ").dropLast().joined(separator: " ")
        // A link or a hash is one long word, and nothing of it would be left.
        return (words.count < 10 ? String(line.replacing("https://", with: "").prefix(28)) : words) + "..."
    }
}

enum AgentSignal: Sendable {
    /// "Reading your balance", and "Read your balance" once it has.
    case began(id: UUID, title: String, past: String)
    /// `missed` takes the place of `past` when nothing came of it: "Didn't set up the send".
    case finished(id: UUID, detail: String, missed: String? = nil)
    /// Words as they arrive. The screen sets the pace.
    case text(String)
    /// `replaces` are the older cards it takes the place of.
    case card(id: UUID, AgentCard, replaces: [UUID] = [])
    /// New drawings for a chart that is already in this chat. They take the place of the ones it had, so none at all
    /// wipes it clean.
    case draw(on: UUID, [ChartDrawing])
    /// A seed phrase or a key that they wrote. It leaves the screen too, wherever it stands.
    case hide(Secret)
    /// The answer stopped here. Words for a person, ready to show.
    case trouble(AgentTrouble)
}

/// What must not stay anywhere, told by its looks. It holds no secret itself.
struct Secret: Sendable {
    /// Nil for a seed phrase.
    let key: KeyTalk.Key?
    var mark: String { key == nil ? Self.phrase : KeyTalk.mark }
    static let phrase = "(a seed phrase, taken out)"

    func isIn(_ text: String) -> Bool { key.map { KeyTalk.find(in: text) == $0 } ?? OwnWords.holdsSecret(text) }
}

enum AgentTrouble: Equatable, Sendable {
    case offline
    case busy
    /// Today's messages are used up.
    case dailyLimit(until: Date)
    /// The model's hardware could not prove itself, so nothing was sent.
    case notPrivate
}

enum AgentCardOutcome: Codable, Equatable, Sendable { case approved(WalletActivity.ID), declined, failed }

/// A send as far as it is settled. Each part is what the person plainly wrote or tapped themselves, or it is missing, and then they fill it in on the card.
struct SendDraft: Equatable, Sendable {
    var coin: WalletCoin.ID?, network: WalletNetwork?, address: String?, amount: Decimal?
    /// The addresses in this chat, to tap. Nobody says that one of them is meant.
    var known: [String] = []

    var isWhole: Bool { coin != nil && network != nil && address != nil && amount != nil }
}

/// The same for a swap. The agent may have chosen the coins and the amount, where the person left them open.
struct SwapDraft: Equatable, Sendable {
    var from: WalletCoin.ID, to: WalletCoin.ID?, pay: Decimal?
    /// 0.005 is 0.5%.
    var slippage = Decimal(string: "0.005")!

    var isWhole: Bool { to != nil && pay != nil }
}

enum AgentCard: Codable, Equatable, Sendable {
    /// Filled in as far as it is clear, and not agreed to. The card asks for its own quote and keeps it fresh.
    case swap(SwapDraft)
    case send(SendDraft)
    case receive(WalletCoin.ID, WalletNetwork?)
    case balance
    case price(WalletCoin.ID)
    case chart(ChartAsk)
    case story(ChainStory)
    case address(AddressStory)
    case news([NewsItem])
}

// MARK: Charts

enum CandleSpan: String, CaseIterable, Codable, Identifiable, Sendable {
    case quarter = "15m", hour = "1H", fourHours = "4H", day = "1D", week = "1W"
    var id: String { rawValue }

    var seconds: TimeInterval {
        switch self {
        case .quarter: 900
        case .hour: 3600
        case .fourHours: 14_400
        case .day: 86_400
        case .week: 604_800
        }
    }
}

struct Candle: Equatable, Sendable {
    let time: Date
    let open, high, low, close, volume: Double
}

/// What a chart shows. `symbol` is for a coin the wallet doesn't hold.
struct ChartAsk: Codable, Equatable, Sendable {
    let coin: WalletCoin.ID?
    let symbol: String
    let name: String
    var span: CandleSpan
    var drawings: [ChartDrawing] = []
}

protocol CandleSource: Sendable {
    /// Oldest first, at most `count`, the last one still open unless `before` is given.
    func candles(_ ask: ChartAsk, span: CandleSpan, before: Date?, count: Int) async throws -> [Candle]
}

/// Already checked against the candles: every time and price in here is real, or a target the app allowed.
struct ChartDrawing: Codable, Equatable, Identifiable, Sendable {
    struct Spot: Codable, Equatable, Sendable { let time: Date, price: Double }

    enum Shape: Codable, Equatable, Sendable {
        case level(Double)
        case zone(Double, Double)
        case line(Spot, Spot)
        case marker(Spot)
        case plan(isLong: Bool, entry: Double, stop: Double, target: Double)
    }

    let id: UUID
    let shape: Shape
    /// At most 24 characters, on the chart.
    let label: String
    /// One line under "Why".
    var reason = ""
}

// MARK: Chains

/// One transaction, explained.
struct ChainStory: Codable, Equatable, Sendable {
    enum Status: Codable, Equatable, Sendable { case pending, done, failed(reason: String?) }

    /// What one account gained or lost. Positive came in.
    struct Change: Codable, Equatable, Sendable {
        let owner: String
        /// A name somebody is known by, such as "Uniswap", or nil.
        let ownerName: String?
        let symbol: String
        let coin: WalletCoin.ID?
        let amount: Decimal
        /// In dollars at the time.
        let worth: Decimal?
    }

    let network: WalletNetwork
    let hash: String
    let status: Status
    let date: Date?
    /// "Swapped 1,200 USDC for 0.31 ETH on Uniswap", made from the changes.
    let sentence: String
    /// The account it is about first. At most eight, `more` counts the rest.
    let changes: [Change]
    var more = 0
    var fee: Decimal?
    var feeSymbol: String?
    var feeWorth: Decimal?
    var method: String?
    var contract: String?
    /// What that contract is known as, such as "Uniswap".
    var contractName: String?
    var page: URL?
    /// What could not be found out, one short line each.
    var unknowns: [String] = []
}

struct AddressStory: Codable, Equatable, Sendable {
    struct Holding: Codable, Equatable, Sendable {
        let symbol: String
        let coin: WalletCoin.ID?
        let amount: Decimal
        let worth: Decimal?
    }

    let network: WalletNetwork
    let address: String
    let name: String?
    let holdings: [Holding]
    let recent: [ChainStory]
    var warnings: [String] = []
    var page: URL?
    /// Holdings with a price that did not fit in the list, and those nobody prices, which are mostly junk.
    var more = 0, unpriced = 0
    /// Other networks where the same address holds something.
    var alsoOn: [WalletNetwork] = []
    /// Nil when nobody could say.
    var isContract: Bool?
    /// Nothing has ever happened there.
    var isUnused = false
}

struct NewsItem: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    let source: String
    let date: Date
    var summary: String?
    let page: URL
}
