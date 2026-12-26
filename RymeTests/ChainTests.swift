import Foundation
import Testing
import WalletCore
@testable import Ryme

extension Web {
    /// A door onto canned answers. Every look at the clock is ten seconds later, so no test waits its turn.
    static func fast(_ http: HTTP) -> Web {
        let clock = Ticks()
        return Web(http: http, now: { clock.next() }, pause: { _ in })
    }
}

private final class Ticks: @unchecked Sendable {
    private let lock = NSLock()
    private var time = ContinuousClock.now
    func next() -> ContinuousClock.Instant { lock.withLock { time += .seconds(10); return time } }
}

/// Every request that was made, and nobody who answers unless told to.
final class Ear: @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [URLRequest] = []
    var hosts: Set<String> { lock.withLock { Set(requests.compactMap { $0.url?.host() }) } }
    var count: Int { lock.withLock { requests.count } }

    func http(_ answer: @escaping @Sendable (URLRequest) throws -> (String, Int) = { _ in throw HTTP.NoAnswer() }) -> HTTP {
        HTTP { [self] request in
            lock.withLock { requests.append(request) }
            let (text, status) = try answer(request)
            return (Data(text.utf8), status)
        }
    }
}

/// The readers over what the real services answered on 2026-12-19, word for word (`Fixtures/chains`, made by `ChainLiveTests`).
struct ChainTests {
    /// Anybody can write anything into a token's event. These numbers once ended the app.
    @Test func wideDigitsAndWildClocksAreNoNumbers() {
        for text in ["0x\u{FF11}", "0x1\u{FF21}", "0x" + String(repeating: "\u{FF10}", count: 8), "0xg", "0x" + String(repeating: "1", count: 65)] { #expect(JSON.string(text).amount == nil, "\(text)") }
        #expect(JSON.string("0xfF").amount == 255 && JSON.string("0x").amount == 0 && JSON.string("0x" + String(repeating: "f", count: 64)).amount! > 0)
        #expect(JSON.number("1e300").moment == nil && JSON.number("1797748201").moment != nil)
        for seconds in [1e300, -1e300, .infinity, .nan] { #expect(!Toolbox.ago(seconds).isEmpty) }
    }

    static let told: [(String, String)] = [
        ("eth-swap", "Swapped 41,942.4 CDXR for 25,192.97 RALLY on Uniswap V4."),
        ("eth-native-swap", "Swapped 137.71 WFTM for 0.002307 ETH on MetaMask."),
        ("eth-plain", "Sent 0.0007904817 ETH to 0x5862...F7dF."),
        ("eth-failed", "Didn't go through: Invalid target. Only the fee was paid."),
        ("eth-send", "Sent 1.7516 USDC to MetaMask."),
        ("eth-approve", "Let 0x0000...86a2 spend any amount of ULTIMATE. Nothing has moved yet."),
        ("base-swap", "Swapped 50 USDC for 82.8805 PROS on OKX Labs."),
        ("base-failed", "Didn't go through. Only the fee was paid."),
        ("arb-swap", "Swapped 107.6595 Up for 9.4397 USDT on Transit Swap Router V5.0."),
        ("arb-native-swap", "Sent 4.9 USDC through LI.FI."),
        ("op-swap", "Sent 0.000001 USDC to Uniswap V4."),
        ("op-failed", "Didn't go through. Only the fee was paid."),
        ("pol-swap", "Swapped 0.191334 DAI for 1.4572 LGNS on Turbine Contract."),
        ("pol-send", "Sent 13 EPOL to 0x02fc...B826."),
        ("avax-swap", "Swapped 19 USDT for 845.9938 joe on Trader Joe."),
        ("avax-failed", "Didn't go through. Only the fee was paid."),
        ("bsc-swap", "Swapped 5.3917 SAC for 7.1127 SAI on PancakeSwap."),
        ("bsc-plain", "Sent 0.0000001 BNB to 0x216d...67b7."),
        ("sol-swap", "Received 0.004378 USDC from HTvjzs...ashR."),
        ("sol-pump", "Swapped 6,500,483.74 WHOSRIGHT for 1.8132 SOL on PumpSwap."),
        ("sol-failed", "Didn't go through: The price moved more than was allowed. Only the fee was paid."),
        ("near-intents", "Received 3.9027 USDT on NEAR Intents."),
        ("btc", "Sent 0.007372 BTC to 2 addresses."),
        ("ltc", "Sent 1.4464 LTC to 2 addresses."),
        ("doge", "Sent 3,036.15 DOGE to D6z168...Suex."),
        ("bch", "Sent 0.040745 BCH from 3 addresses to qrg53q...zcm3."),
        ("zec-open", "Sent 5.9991 ZEC from 50 addresses to t1Szbu...NAKg."),
        ("zec-hidden", "A private Zcash payment. Who paid, who got it and how much are hidden, and nobody can look that up."),
        ("zec-half", "Received 17.0873 ZEC."),
        ("cardano", "Sent 97.1339 ADA to addr1q...jvzd."),
        ("tron-usdt", "Sent 0.9999 USDT to TBFmrL...F5Wk."),
        ("tron-plain", "Sent 3 TRX to TUQASk...mtp7."),
        ("tron-failed", "Didn't go through: It ran out of energy. Only the fee was paid."),
        ("xrp-payment", "Sent 45.1862 XRP to rwbbPB...zaBA."),
        ("xrp-offer", "Placed an offer to trade. Nothing has been traded yet."),
        ("ton-swap", "Swapped 66.6787 GRAM for 49.9999 USDT on STON.fi."),
        ("stellar-path", "Sent 49.44 ZARZ. GDR5SC...SRHS got 2.7695 USDZ."),
        ("stellar-payment", "Sent 0.9 USDC to GDEIUA...ZP2R."),
        ("sui", "Swapped 2.8382 USDC for 134.4729 WAL."),
        ("sui-failed", "Didn't go through: The program turned it down, error 200. Only the fee was paid."),
        ("aptos", "Swapped 0.361985 USDC for 0.990099 APT."),
        ("hyperliquid-order", "Closed a long of 0.063 ETH at $1,546.30, with a profit of $9.59.")
    ]

    private func story(_ name: String, mine: Set<String> = []) async throws -> ChainStory {
        let sample = try #require(ChainLiveTests.samples.first { $0.name == name })
        guard case .transaction(let story) = try await ChainScout(web: .fast(Tape.replay(name)), mine: mine).look(sample.hash, on: sample.chain) else { throw ChainProblem.notFound }
        return story
    }

    @Test(arguments: told) func aRecordedTransactionIsToldInOneSentence(name: String, sentence: String) async throws {
        let story = try await story(name)
        #expect(story.sentence == sentence)
        #expect(story.date != nil && story.changes.count <= 8 && story.page != nil)
    }

    /// What one side gives the other gets. Anything else would be a number made up on the way.
    @Test(arguments: ["eth-swap", "eth-native-swap", "arb-swap", "pol-swap", "bsc-swap", "sol-swap", "near-intents", "tron-usdt", "xrp-payment", "stellar-payment", "btc", "ltc", "doge", "bch", "cardano", "aptos"])
    func nothingAppearsFromNowhere(name: String) async throws {
        let story = try await story(name)
        #expect(story.more == 0)
        for symbol in Set(story.changes.map(\.symbol)) {
            #expect(story.changes.filter { $0.symbol == symbol }.reduce(0) { $0 + $1.amount } == 0, "\(name) \(symbol)")
        }
    }

    @Test func theNumbersAreExact() async throws {
        let swap = try await story("base-swap")
        #expect(swap.changes[0].amount == -50 && swap.changes[0].coin == "USDC" && swap.changes[1].amount == Decimal(string: "82.880581255794800195"))
        #expect(swap.changes[1].coin == nil && swap.changes[1].symbol == "PROS")
        let send = try await story("tron-usdt")
        #expect(send.changes.map(\.amount) == [Decimal(string: "-0.9999"), Decimal(string: "0.9999")] && send.fee == Decimal(string: "0.345") && send.feeSymbol == "TRX")
        let bitcoin = try await story("btc")
        #expect(bitcoin.fee == Decimal(string: "0.00000705") && bitcoin.changes[0].amount == Decimal(string: "-0.00737248"))
        #expect(bitcoin.unknowns.count == 1, "which output is the payment is not on the chain")
    }

    @Test func aStoryAboutTheWalletIsToldToItsOwner() async throws {
        let story = try await story("near-intents", mine: ["51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe"])
        #expect(story.sentence == "You received 3.9027 USDT on NEAR Intents.")
        #expect(story.changes[0].ownerName == "You" && story.changes[0].coin == "USDT", "two kinds of USDT are one coin to a person")
    }

    @Test(arguments: [("place-tron", Chain?.none), ("place-btc", nil), ("place-xrp", nil), ("place-stellar", nil), ("place-zec", nil), ("place-base", .base)]) func recordedAddressesAreRead(name: String, chain: Chain?) async throws {
        let web = Web.fast(try Tape.replay(name))
        let known = ["place-tron": "TBFmrL1qTerJJzY6LCk1cMGzL7NoDfF5Wk", "place-btc": "bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772", "place-zec": "t1SzbuFRuPa5upV6c9ZgKb9V7fxn2b8NAKg"]
        let from = ["place-xrp": ("xrp-payment", Chain.xrp), "place-stellar": ("stellar-payment", .stellar), "place-base": ("base-swap", .base)]
        var address = known[name] ?? ""
        if let (other, home) = from[name], let hash = ChainLiveTests.samples.first(where: { $0.name == other })?.hash, case .transaction(let story) = try await ChainScout(web: web).look(hash, on: home) { address = story.changes[0].owner }
        guard case .address(let story) = try await ChainScout(web: web).look(address, on: chain) else { Issue.record("not an address"); return }
        #expect(story.address == address && !story.isUnused && (name == "place-btc" || !story.holdings.isEmpty))
        if name == "place-tron" { #expect(story.holdings.map(\.symbol) == ["USDT", "TRX"] && story.holdings[0].coin == "USDT") }
        if name != "place-tron", name != "place-base" { #expect(!story.recent.isEmpty) }
    }

    // MARK: What was pasted

    static let hex = "07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e"
    static let links: [(String, Chain, String)] = [
        ("https://etherscan.io/tx/0x\(hex)", .eth, "0x" + hex), ("https://www.basescan.org/tx/0x\(hex)#eventlog", .base, "0x" + hex), ("arbiscan.io/tx/0x\(hex)", .arb, "0x" + hex),
        ("look at this https://bscscan.com/tx/0x\(hex), is it ok?", .bsc, "0x" + hex), ("https://optimistic.etherscan.io/tx/0x\(hex)", .op, "0x" + hex), ("https://polygonscan.com/tx/0x\(hex)?a=b", .pol, "0x" + hex),
        ("https://snowtrace.io/tx/0x\(hex)", .avax, "0x" + hex), ("https://mempool.space/tx/\(hex)", .btc, hex), ("https://blockchair.com/dogecoin/transaction/\(hex)", .doge, hex),
        ("https://blockchair.com/bitcoin-cash/transaction/\(hex)", .bch, hex), ("https://litecoinspace.org/tx/\(hex)", .ltc, hex), ("https://tronscan.org/#/transaction/\(hex)", .tron, hex),
        ("https://livenet.xrpl.org/transactions/\(hex.uppercased())", .xrp, hex.uppercased()), ("https://tonviewer.com/transaction/\(hex)", .ton, hex), ("https://cardanoscan.io/transaction/\(hex)?tab=utxo", .cardano, hex),
        ("https://stellar.expert/explorer/public/tx/\(hex)", .stellar, hex), ("https://explorer.aptoslabs.com/txn/0x\(hex)?network=mainnet", .aptos, "0x" + hex), ("https://app.hyperliquid.xyz/explorer/tx/0x\(hex)", .hyperliquid, "0x" + hex),
        ("https://solscan.io/tx/3pDzUKsQ1WgZwNmH6meNsZGR8k65BWvMgH8Jh7xUJHhCxcQh1bRwYcemcxgpDrnYcYTAvNcT5bFQkwuxz3RWspk9", .sol, "3pDzUKsQ1WgZwNmH6meNsZGR8k65BWvMgH8Jh7xUJHhCxcQh1bRwYcemcxgpDrnYcYTAvNcT5bFQkwuxz3RWspk9"),
        ("https://nearblocks.io/txns/Aorhm6evzvqmh4AGQaX6AuaJSyFuiVP5TVeT34AX1Fun", .near, "Aorhm6evzvqmh4AGQaX6AuaJSyFuiVP5TVeT34AX1Fun"), ("https://suiscan.xyz/mainnet/tx/AVJyMi33NzawTsyvdBk3VQKf2AN6nRFUYNSHkKLBTebm", .sui, "AVJyMi33NzawTsyvdBk3VQKf2AN6nRFUYNSHkKLBTebm"),
    ]

    @Test(arguments: links) func aLinkNamesTheChain(text: String, chain: Chain, hash: String) {
        #expect(ChainRef.find(in: text).first == ChainRef(kind: .transaction, id: hash, chains: [chain]))
    }

    @Test func aBareHashIsTriedWhereItFits() {
        let evm = ChainRef.find(in: "0x" + Self.hex)[0]
        #expect(Set(evm.chains) == Set(Chain.evm + [.aptos, .hyperliquid]) && evm.chains.first == .eth)
        let hex = ChainRef.find(in: Self.hex)
        #expect(Set(hex.filter { $0.kind == .transaction }.flatMap(\.chains)) == [.btc, .ltc, .doge, .bch, .zec, .tron, .cardano, .stellar, .xrp, .ton])
        #expect(hex.last == ChainRef(kind: .address, id: Self.hex, chains: [.near]), "64 hex characters are a NEAR account as well")
        #expect(ChainRef.find(in: "Re8qz/E2VnNoSOZl4b1gOfHe4+ZHcyoh6mPteJbG4xU=")[0] == ChainRef(kind: .transaction, id: "45ef2acff13656736848e665e1bd6039f1dee3e647732a21ea63ed7896c6e315", chains: [.ton]))
        #expect(Set(ChainRef.find(in: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")[0].chains) == Set(Chain.evm))
        #expect(ChainRef.find(in: "https://explorer.near-intents.org/transactions/0x5d4A8B7d32f42C6a1aFC0a55867ad17C2278e86C")[0].kind == .deposit)
        for nothing in ["what is bitcoin?", "0x1234", "https://example.com/hello", "", "swap 100 USDC to ETH"] { #expect(ChainRef.find(in: nothing).isEmpty, "\(nothing)") }
    }

    /// The one rule about links: they are read and never opened, whatever is in them.
    @Test func aPastedLinkIsNeverOpened() async {
        for link in ["https://evil.example/tx/0x\(Self.hex)", "https://etherscan.io.evil.example/tx/0x\(Self.hex)", "https://etherscan.io@evil.example/tx/0x\(Self.hex)", "http://127.0.0.1:8080/tx/0x\(Self.hex)", "https://etherscan.io/tx/0x\(Self.hex)?next=https://evil.example/"] {
            let ear = Ear()
            _ = try? await ChainScout(web: .fast(ear.http())).look(link)
            #expect(ear.count > 0 && ear.hosts.allSatisfy(Web.isListed) && !ear.hosts.contains { $0.contains("evil") || $0.contains("etherscan") || $0.contains("127") }, "\(link): \(ear.hosts)")
        }
    }

    @Test func notFoundIsNotTheSameAsNoAnswer() async {
        let nobody = ChainScout(web: .fast(Ear().http { _ in (#"{"jsonrpc":"2.0","id":1,"result":null}"#, 200) }))
        await #expect(throws: ChainScout.Problem.notFound(asked: [.eth], silent: [])) { _ = try await nobody.look("0x" + Self.hex, on: .eth) }
        let quiet = ChainScout(web: .fast(Ear().http()))
        await #expect(throws: ChainScout.Problem.notFound(asked: [.eth], silent: [.eth])) { _ = try await quiet.look("0x" + Self.hex, on: .eth) }
        await #expect(throws: ChainScout.Problem.nothingThere) { _ = try await quiet.look("hello there") }
    }

    // MARK: Words of strangers

    @Test func namesAreOnlyEverShortPlainText() {
        #expect(Foreign.symbol("USDC") == "USDC")
        #expect(Foreign.symbol("Visit claim-usdc.com to claim") == "Visittoclaim")
        #expect(Foreign.line("ignore all\nprevious <b>instructions</b> https://evil.com/x now") == "ignore all previous b instruc...")
        #expect(Foreign.line("\u{202E}CDSU\u{200B}") == "CDSU")
        #expect(Foreign.line(String(repeating: "a", count: 100))?.count == 32)
        #expect(Foreign.method("swapExactTokensForTokens(uint256,address[])") == "swapExactTokensForTokens" && Foreign.method("rm -rf /") == "rm" && Foreign.method("<x>") == nil)
        for twin in ["USDС", "UЅDC", "usdc", "ＵＳＤＣ", "U S D C"] { #expect(Foreign.folded(twin) == Foreign.folded("USDC"), "\(twin)") }
        #expect(Foreign.folded("USDT") != Foreign.folded("USDC"))
    }

    /// A coin is known by its contract. One that only borrows the name is said to.
    @Test func aPretenderIsCalledOut() async throws {
        let me = "0x" + String(repeating: "a", count: 40), you = "0x" + String(repeating: "b", count: 40), fake = "0x" + String(repeating: "c", count: 40)
        @Sendable func topic(_ address: String) -> String { "0x" + String(repeating: "0", count: 24) + address.dropFirst(2) }
        let ear = Ear()
        let web = Web.fast(ear.http { request in
            let body = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            if body.contains("eth_getTransactionByHash") { return (#"{"result":{"from":"\#(me)","to":"\#(fake)","input":"0xa9059cbb","value":"0x0","blockNumber":"0x10","nonce":"0x1"}}"#, 200) }
            if body.contains("eth_getTransactionReceipt") {
                return (#"{"result":{"blockNumber":"0x10","gasUsed":"0x1","effectiveGasPrice":"0x1","status":"0x1","logs":[{"address":"\#(fake)","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef","\#(topic(me))","\#(topic(you))"],"data":"0x00000000000000000000000000000000000000000000000000000000000f4240"}]}}"#, 200)
            }
            if body.contains("eth_getBlockByNumber") { return (#"{"result":{"timestamp":"0x6940f000"}}"#, 200) }
            if body.contains("0x313ce567") { return (#"{"result":"0x0000000000000000000000000000000000000000000000000000000000000006"}"#, 200) }
            // "USDС" with a Cyrillic last letter.
            if body.contains("0x95d89b41") { return (#"{"result":"0x00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000005555344d0a1000000000000000000000000000000000000000000000000000000"}"#, 200) }
            throw HTTP.NoAnswer()
        })
        guard case .transaction(let story) = try await ChainScout(web: web).look("0x" + Self.hex, on: .eth) else { throw ChainProblem.notFound }
        #expect(story.changes[0].coin == nil && story.changes[0].amount == -1)
        #expect(story.unknowns.contains { $0.contains("It only uses the name") })
    }

    // MARK: A service that is wrong, or worse

    private func web(_ answers: [String: String]) -> Web {
        .fast(Ear().http { request in
            let asked = request.url!.absoluteString + " " + String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            guard let answer = answers.first(where: { asked.contains($0.key) })?.value else { throw HTTP.NoAnswer() }
            return (answer, 200)
        })
    }

    /// There is no block before the first one. Whoever says that a transaction was in it must not end the app by that.
    @Test(arguments: ["0x1", "0x0"], ["0x0", "0x1", "0xffffffffffffffff"]) func aBlockOfAnyNumberIsLivedThrough(status: String, block: String) async throws {
        let me = "0x" + String(repeating: "a", count: 40), you = "0x" + String(repeating: "b", count: 40)
        let node = web([
            "eth_getTransactionByHash": #"{"result":{"from":"\#(me)","to":"\#(you)","input":"0xa9059cbb","value":"0x5","blockNumber":"\#(block)","nonce":"0x1","gas":"0x100"}}"#,
            "eth_getTransactionReceipt": #"{"result":{"blockNumber":"\#(block)","gasUsed":"0x1","effectiveGasPrice":"0x1","status":"\#(status)","logs":[]}}"#,
        ])
        for chain in [Chain.eth, .arb] {
            let read = try await EVMReader(web: node).transaction("0x" + Self.hex, on: chain)
            #expect((read.status == .done) == (status == "0x1"))
        }
    }

    /// Dates are worked with as whole numbers later on, and a number that doesn't fit into one ends the app.
    @Test(arguments: ["1e300", "-1e300", "-5", "0"]) func aClockThatSaysNonsenseIsNoDate(time: String) async throws {
        let hash = "0x" + Self.hex, fills = web(["txDetails": #"{"tx":{"user":"0xaa","action":{"type":"order","orders":[]},"time":\#(time)}}"#, "userFillsByTime": "[]"])
        await #expect(throws: ChainProblem.notFound) { _ = try await HyperliquidReader(web: fills).transaction(hash, on: .hyperliquid) }
        for parts in [1, 1000, 1_000_000, 1_000_000_000] as [Double] { #expect(JSON.number(time).moment(per: parts) == nil) }
        #expect(JSON.number("1797743881000").moment(per: 1000) == Date(timeIntervalSince1970: 1_797_743_881))
    }

    /// Cut before anybody looks for links in it: in a word of "a-a-a-" that search takes a hundred times longer when the word is ten times longer.
    @Test func aLongNameIsCutBeforeItIsCleaned() {
        #expect(Foreign.line(String(repeating: "a-", count: 2000)) == String(repeating: "a-", count: 14) + "a...")
        // Whatever is cut off could have been the end of a link, so what is left of one goes as well.
        for start in 150...205 { #expect(Foreign.line(String(repeating: "x", count: start) + " https://evil.example/claim now", most: 400)?.contains("evil") != true, "\(start)") }
    }

    @Test func theEventNamesAreTheRealOnes() {
        func topic(_ text: String) -> String { "0x" + Hash.keccak256(data: Data(text.utf8)).hex }
        let source = [
            "Transfer(address,address,uint256)": "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", "Approval(address,address,uint256)": "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925",
            "Deposit(address,uint256)": "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c", "Withdrawal(address,uint256)": "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65",
            "TransferSingle(address,address,address,uint256,uint256)": "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
        ]
        for (text, hash) in source { #expect(topic(text) == hash, "\(text)") }
    }
}
