import Foundation

/// Everything the screens need from the wallet. Amounts are exact `Decimal` values in whole coins,
/// prices are US dollars.
///
/// Calls that move money take the approval with them. They throw `faceIDRefused` when Face ID says no,
/// and the screen then asks for the password and calls again. A transfer that was sent but got no answer
/// is not an error: it returns an activity that is still `checking`. On the way they say what the wait is for (`ApprovalTurn`).
@MainActor
protocol WalletService: PointsService {
    var hasWallet: Bool { get }
    /// The wallet was left on this phone by an earlier install. The first unlock takes it over.
    var isLeftover: Bool { get }
    /// A wallet was in this app before and its key is not on this phone. Only the seed phrase brings it back.
    var isKeyBehind: Bool { get }
    /// Face ID does not open the wallet: the phone had none, or its faces changed.
    var lacksFace: Bool { get }
    /// The last good read, kept on the phone. Shown with its age when a new read fails.
    var lastSnapshot: WalletSnapshot? { get }

    func create(password: String) async throws(WalletProblem)
    func restore(words: [String], password: String) async throws(WalletProblem)
    func unlock(_ approval: WalletApproval) async throws(WalletProblem)
    func backupWords(_ approval: WalletApproval) async throws(WalletProblem) -> [String]
    /// The old password is no proof.
    func changePassword(to new: String, proof: WalletProof) async throws(WalletProblem)

    func turnOnFace(password: String) async throws(WalletProblem)

    /// Whether this phone has anything on record for the wallet, also an address nobody has paid yet. Yes when it can't tell.
    func hasHistory() async -> Bool
    /// Takes the wallet off this phone. Only the seed phrase brings it back.
    func logOut(_ approval: WalletApproval) async throws(WalletProblem)
    /// The same without opening it, once the phone knows its owner.
    func startOver() async throws(WalletProblem)
    /// Throws what is wrong with them when they are not the seed phrase of the wallet on this phone.
    func check(words: [String]) async throws(WalletProblem)

    func snapshot() async throws(WalletProblem) -> WalletSnapshot
    /// What NEAR Intents has closed right now, and nothing when nobody said. It only informs: a price that comes counts whatever this says.
    func outages() async -> [Outage]
    func chart(coin: WalletCoin.ID, range: WalletChartRange) async throws(WalletProblem) -> [WalletPricePoint]
    func activity(coin: WalletCoin.ID) async throws(WalletProblem) -> [WalletActivity]
    /// Everything that moved money on this phone or another device of the wallet, newest first, after asking about whatever is still open.
    func moves() async -> [WalletActivity]
    /// Brings in the moves the wallet's other devices wrote into its book, and sends what this phone did. At most every 30 seconds: whoever shows Home or Activity asks for it. True
    /// when a move came in or changed.
    func catchUp() async -> Bool
    /// What proves a move and helps to find it. Nil when there is nothing on record.
    func trail(of activity: WalletActivity) async -> WalletTrail?
    /// Every new state of one activity, ending once there is nothing left to find out.
    func updates(to activity: WalletActivity) -> AsyncStream<WalletActivity>
    /// Its owner looked at it, so nothing is left to warn about before the next one.
    func saw(_ activity: WalletActivity) async
    /// What comes to a one-time address, from the first sign of it.
    func arrivals(at deposit: WalletDeposit) -> AsyncStream<WalletActivity>

    func swapQuote(_ request: WalletSwapRequest) async throws(WalletProblem) -> WalletSwapQuote
    func swap(_ quote: WalletSwapQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity

    /// The networks an address can be valid on, also those this app cannot send to. Empty means it is not an address.
    func networks(for address: String) -> [WalletNetwork]
    func sendQuote(_ request: WalletSendRequest) async throws(WalletProblem) -> WalletSendQuote
    func send(_ quote: WalletSendQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity

    /// Somebody opened the app. Whoever hears of it is never told who. Only ever called with the owner's yes to points.
    func noteOpening() async

    /// Every coin that can come in. It is known before anything is read, and has no balance or price then.
    var receivable: [WalletCoin] { get }
    func deposit(coin: WalletCoin.ID, network: WalletNetwork) async throws(WalletProblem) -> WalletDeposit
    /// Moves NEAR that arrived at the wallet's own address into the balance.
    func bringIn(_ deposit: WalletDeposit, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity
}

/// Whoever counts the points. On another machine, so it can be away, and there may be none at all.
@MainActor
protocol PointsService {
    /// Without a server the app never mentions sending anything.
    var hasPoints: Bool { get }
    /// Sends what the server needs and brings back what it says. Only ever called with the owner's yes.
    func points(_ ask: PointsAsk) async throws(PointsProblem) -> PointsState
}

enum WalletApproval: Equatable, Sendable {
    case faceID
    case password(String)
}

enum WalletProof: Equatable, Sendable {
    case faceID
    case words([String])
}

enum WalletProblem: Error, Equatable, Sendable {
    /// Nobody answered, and nobody knows who should have.
    case offline
    /// The phone itself says that it has no network.
    case noNetwork
    /// This one did not answer, "NEAR Intents" or "NEAR".
    case silent(String)
    case faceIDRefused
    case wrongPassword
    /// Too many wrong ones in a row.
    case waitToTry(until: Date)
    /// A new password somebody could guess.
    case easyPassword
    case unknownWord(String)
    case wordsDoNotMatch
    /// They fit together and open another wallet.
    case wordsOfAnother
    /// The password is not enough for this, and Face ID is not working for this wallet.
    case needsFace
    /// Nil when nobody said how much is enough.
    case belowMinimum(Decimal?)
    case notEnough(Decimal)
    case quoteExpired
    case noPrice
    /// NEAR Intents has closed the way over this network. Its name, or nil when all of it is closed. Every coin here is inside NEAR Intents, so a network alone stops no swap.
    case paused(String?)
    /// At approval the price was worse than the minimum on screen.
    case priceMoved
    /// Fees and price would take more of it than the app allows. The share lost.
    case tooCostly(Decimal)
    case badAddress
    /// One of this wallet's own.
    case ownAddress
    /// The contract of a coin.
    case coinAddress
    case cannotSendThere
    /// The coin's last move has no answer yet. Until then a second one could be the same money twice.
    case stillChecking(until: Date)
    /// The coin's last move got no answer and may have gone after all. Said once, before a second one.
    case lastMayHaveGone
    /// A service said something that did not pass the app's checks.
    case notTrusted
    case wrongClock
    /// The key on this phone could not be opened or used.
    case keyTrouble
    /// The move could not be written down on this phone, so it was not sent.
    case notSaved
    /// This very move went out before. The one problem that does not mean the money stayed.
    case alreadySent
}

struct WalletNetwork: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    /// What an exchange's withdraw screen calls it, where that differs.
    var exchangeName: String?
    var canSend = true

    var longName: String { exchangeName ?? name }
}

struct WalletCoin: Identifiable, Hashable, Sendable {
    let id: String
    let symbol: String
    let name: String
    let decimals: Int
    let networks: [WalletNetwork]
    let hasChart: Bool
    var balance: Decimal
    var price: Decimal?
    /// 0.021 is up 2.1% since this time yesterday.
    var dayChange: Decimal?
    /// False for something held that the app can only swap away.
    var isOffered = true
    /// Worth a dollar by design, so a chart of it must not blow a hundredth of a cent up into a crash.
    var isDollar = false
    /// Its old name, "TON" for GRAM.
    var formerly: String?
    /// What else somebody may type to find it.
    var alsoCalled: [String] = []

    var value: Decimal? { price.map { $0 * balance } }
}

struct WalletSnapshot: Equatable, Sendable {
    /// Every coin the app knows, held or not.
    var coins: [WalletCoin]
    var readAt: Date
    /// NEAR at the wallet's own address that is not in the balance yet.
    var waitingNear: Decimal = 0
    /// False when something could not be read, so nothing on show does not mean nothing there.
    var isWhole = true
    /// Coins with a move that is not over.
    var moving: Set<WalletCoin.ID> = []
    /// How many things are held that nobody lists, so there is no name, amount or price to show. Anybody can drop one in.
    var unlisted = 0
}

enum WalletChartRange: String, CaseIterable, Identifiable, Sendable {
    case hour = "1H", day = "1D", week = "1W", month = "1M", year = "1Y"
    var id: String { rawValue }
}

struct WalletPricePoint: Equatable, Sendable {
    let date: Date
    let price: Decimal
}

struct WalletActivity: Identifiable, Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case swap(paid: Decimal, from: WalletCoin.ID, got: Decimal, to: WalletCoin.ID)
        case sent(Decimal, coin: WalletCoin.ID, to: String, network: WalletNetwork)
        /// Nil while it is on its way and nobody has said how much.
        case received(Decimal?, coin: WalletCoin.ID)
    }

    enum Status: Equatable, Sendable {
        /// Signed, and nobody has said yet whether it went.
        case checking
        /// It left, or it is coming in.
        case moving
        case done
        /// Back in the balance.
        case refunded
        /// It left and has neither arrived nor come back.
        case held
        /// Proven: it never went and no longer can.
        case neverLeft
        /// Too little came to a one-time address. The rest can still follow.
        case short(missing: Decimal, until: Date)
    }

    let id: String
    let kind: Kind
    let date: Date
    var status: Status
    /// What reached the other side of a send.
    var arrived: Decimal?
    /// What came back or never left, when that is known.
    var back: Decimal?
    /// What support needs to find it at the swap service.
    var references: [String] = []
    /// Past being seen: the network is sure of it.
    var isConfirmed = false
    /// A public page about it.
    var link: URL?
    /// The card in a chat it was approved on.
    var card: UUID?
    /// Its owner has had this news of it in the Telegram app already.
    var isSeen = false
    /// Another device of this wallet says so. It is shown, and it never vouches for an address: the key that writes such a record opens without a face.
    var isElsewhere = false

    /// What another try is about: only what came back, or the part that went through would go twice. Nil when it is all of it.
    var rest: Decimal? { arrived != nil || (back ?? 0) > 0 ? back ?? 0 : nil }
}

/// For somebody who has to show that a payment was made, or to ask about one.
struct WalletTrail: Equatable, Sendable {
    struct Mark: Equatable, Sendable, Identifiable {
        enum Step: Sendable { case came, settled, paidOut }

        let step: Step
        let network: WalletNetwork
        let hash: String
        let page: URL?
        var id: String { hash }
    }

    var marks: [Mark] = []
    var pages: [URL] = []
    var references: [String] = []
    /// Where it came from or went to.
    var network: WalletNetwork?
    /// In dollars at the time. `cost` is what fees and price took together.
    var worth: Decimal?
    var cost: Decimal?
}

struct WalletSwapRequest: Hashable, Sendable {
    let from: WalletCoin.ID
    let to: WalletCoin.ID
    let pay: Decimal
    /// 0.005 is 0.5%.
    let slippage: Decimal
}

struct WalletSwapQuote: Equatable, Sendable {
    let id: String
    let request: WalletSwapRequest
    let get: Decimal
    let minimum: Decimal
    /// In dollars, already taken out of `get`.
    let fee: Decimal?
    /// Ryme's own part of `fee`. Nil when nobody can say, zero when it takes none.
    var share: Decimal?
    /// The same as a part of what is paid: 0.0025 is 0.25%.
    var shareRate: Decimal?
    let expiresAt: Date
    /// The card in a chat this is approved on, if it is one, and the older ones it took the place of. All of them together pay once, and the move remembers them.
    var card: UUID?
    var instead: [UUID] = []

    /// "Ryme's fee, 0.25%", by what this very quote takes and not by what it should.
    var shareTitle: LocalizedStringResource { "Ryme's fee, \((shareRate ?? 0).formatted(.percent.precision(.fractionLength(0...2))))" }
}

struct WalletSendRequest: Hashable, Sendable {
    let coin: WalletCoin.ID
    let network: WalletNetwork
    let address: String
    let amount: Decimal
}

struct WalletSendQuote: Equatable, Sendable {
    let id: String
    /// The amount and address that will be signed, letter by letter.
    let request: WalletSendRequest
    /// In the coin itself, already taken out of `arrives`.
    let fee: Decimal
    let arrives: Decimal
    let minimum: Decimal
    /// How many payments it goes out as. One of several can fail alone.
    var payments = 1
    let expiresAt: Date
    /// As with a swap.
    var card: UUID?
    var instead: [UUID] = []
}

struct WalletDeposit: Equatable, Sendable {
    enum Life: Equatable, Sendable {
        case once(until: Date)
        /// The wallet's own address. `waiting` has arrived and is not in the balance yet.
        case permanent(waiting: Decimal)
    }

    let coin: WalletCoin.ID
    let network: WalletNetwork
    let address: String
    /// Half of the address on networks that use one. Money sent without it is lost.
    var memo: String?
    /// The least to send, or what is still missing.
    let minimum: Decimal?
    /// What came so far, when that was too little.
    var came: Decimal?
    let life: Life

    func isFor(_ coin: WalletCoin.ID?, _ network: WalletNetwork?) -> Bool { self.coin == coin && self.network == network }
}
