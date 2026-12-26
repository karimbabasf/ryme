import XCTest

/// The app as a person gets it, on mainnet, with a throwaway wallet that holds nothing. No money moves. Each step runs by
/// itself, because the app is deleted and the Keychain emptied between some of them: see tools/live-walk.sh.
final class LiveWalkTests: RymeUITestCase {
    private var folder = ""
    private let password = "throwaway pass"

    private struct Made: Codable {
        var words: [String] = []
        var near = ""
    }

    private var record: URL { URL(filePath: folder).appending(path: "throwaway.json") }

    override func setUp() async throws {
        try await super.setUp()
        folder = ProcessInfo.processInfo.environment["LIVE"] ?? ""
        try XCTSkipIf(folder.isEmpty, "Set TEST_RUNNER_LIVE to a folder to walk the live app")
    }

    private func start(_ arguments: [String] = []) {
        app.terminate()
        app.launchArguments = arguments
        app.launch()
    }

    private func shoot(_ name: String, after seconds: Double = 0.8) {
        Thread.sleep(forTimeInterval: seconds)
        XCTAssertNoThrow(try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png")))
    }

    private func note(_ what: String) { print("WALK \(what)") }

    /// The wallet's own address, as the Receive sheet shows it.
    private func nearAddress() -> String {
        app.buttons["Receive"].firstMatch.tap()
        tap("choice-NEAR")
        see("deposit-life", 20)
        let address = self["deposit-address"].label
        tap("close")
        return address
    }

    private func unlock() {
        if self["approve-password"].waitForExistence(timeout: 12) {
            type(password, into: "password")
            tap("approve-password")
        }
        see("total", 20)
    }

    func test1Make() throws {
        start()
        see("create", 10)
        shoot("01-start", after: 1.5)
        tap("create")
        tap("how-continue")
        choosePassword(password)
        tap("continue")
        shoot("02-risks")
        let began = Date()
        tap("tick")
        tap("understand")
        skipGuide()
        expect("total", says: "$0.00", 20)
        note("first balance after \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
        expect("coin-BTC", says: "price $", 10)
        shoot("03-home-empty", after: 1.5)
        for coin in ["BTC", "ETH", "USDC", "PEPE"] { note(self["coin-\(coin)"].exists ? self["coin-\(coin)"].label : "\(coin) is further down") }

        tap("coin-BTC")
        let chart = see("chart", 15)
        var seen: Set<String> = []
        for range in ["1D", "1H", "1W", "1M", "1Y"] {
            tap("range-\(range)")
            Thread.sleep(forTimeInterval: 2.5)
            let value = chart.value as? String ?? ""
            note("chart \(range): \(value)")
            XCTAssertTrue(value.contains("Low $"), "\(range) has no chart")
            seen.insert(value)
            shoot("04-chart-\(range)", after: 0.3)
        }
        XCTAssertEqual(seen.count, 5, "Two ranges show the same chart")
        tap("coin-BTC")

        var made = Made()
        made.near = nearAddress()
        XCTAssertEqual(made.near.count, 64)
        app.buttons["Receive"].firstMatch.tap()
        tap("choice-NEAR")
        see("deposit-life", 20)
        shoot("05-receive-near")
        tap("choice-chosen")
        tap("choice-USDC")
        shoot("06-receive-usdc-networks")
        tap("network-base")
        see("deposit-life", 30)
        let base = self["deposit-address"].label
        note("USDC on Base: \(base.prefix(6))... \(base.count) characters, \(self["deposit-life"].label)")
        XCTAssertTrue(base.hasPrefix("0x") && base.count == 42)
        shoot("07-receive-usdc-base")
        tap("close")

        app.buttons["Settings"].tap()
        tap("settings-terms")
        shoot("08-terms")
        tap("back")
        tap("settings-backup")
        tap("show-words")
        if self["approve-password"].waitForExistence(timeout: 5) {
            type(password, into: "password")
            tap("approve-password")
        }
        see("words", 10)
        for number in 1...12 {
            let row = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(number), ")).firstMatch
            made.words.append(row.label.components(separatedBy: ", ").last ?? "")
        }
        XCTAssertEqual(made.words.filter { !$0.isEmpty }.count, 12)
        try JSONEncoder().encode(made).write(to: record)
    }

    /// Stellar needs a memo as well as an address.
    func test2Memo() {
        start()
        unlock()
        app.buttons["Receive"].firstMatch.tap()
        tap("choice-XLM")
        see("deposit-memo", 30)
        note("memo: \(self["deposit-memo"].label)")
        XCTAssertFalse(self["deposit-memo"].label.isEmpty)
        shoot("09-receive-memo")
        tap("copy-memo")
    }

    /// Everything but the balance is real: the quote, the signature, the submit, and NEAR's proof that nothing left.
    func test3SwapItCannotAfford() {
        start(["-holds", "USDC=25.5,ETH=0.01"])
        unlock()
        shoot("10-home-pretend-balance", after: 1.5)
        tap("coin-USDC")
        tap("coin-swap")
        tap("swap-into")
        tap("coin-ETH")
        tap("max")
        expectEnabled("approve", 20)
        note("pays \(self["pay-note"].label), gets \(self["get"].exists ? self["get"].label : "combined")")
        tap("details")
        shoot("11-swap-quote")
        note("minimum \(self["minimum"].label)")
        tap("details")
        tap("approve")
        see("approve-password", 20)
        type(password, into: "password")
        tap("approve-password")
        expect("outcome", says: "Checking", 60)
        shoot("12-swap-checking")
        // Nobody calls it failed. After the deadline NEAR proves that it never ran.
        // Its deadline, half a minute of margin, and a node that has seen both.
        let began = Date()
        expect("outcome", says: "Not sent", 480)
        note("not sent, known after \(Int(Date().timeIntervalSince(began))) s")
        shoot("13-swap-never-left")
        tap("swap-done")
        tap("coin-USDC")
        shoot("14-activity", after: 2)
    }

    func test4SendItCannotAfford() {
        start(["-holds", "USDC=25.5,ETH=0.01"])
        unlock()
        tap("coin-USDC")
        tap("coin-send")
        type("0xb9Dbe955A7384beFB90E42860B754a02102B7a00", into: "address")
        tap("network-base")
        type("5", into: "amount")
        tap("review")
        see("review-amount", 30)
        note("send review: \(self["review-amount"].label), they get \(self["arrives"].label)")
        shoot("15-send-review")
    }

    /// The app is killed with a real signed swap out and no answer back. It comes back knowing, and refuses a second one
    /// before it asks for a face or a password.
    func test4bKilledThenTriedAgain() {
        func offerAllTheETH() {
            tap("coin-ETH")
            tap("coin-swap")
            tap("swap-into")
            tap("coin-USDC")
            tap("max")
            expectEnabled("approve", 20)
            tap("approve")
        }
        start(["-holds", "USDC=25.5,ETH=0.01"])
        unlock()
        offerAllTheETH()
        see("approve-password", 20)
        type(password, into: "password")
        tap("approve-password")
        expect("outcome", says: "Checking", 60)
        start(["-holds", "USDC=25.5,ETH=0.01"])
        unlock()
        // Home says it before anything is opened.
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Checking'")).firstMatch.waitForExistence(timeout: 10))
        shoot("16-after-the-kill")
        offerAllTheETH()
        expect("get-note", says: "has no answer yet. Wait until", 30)
        XCTAssertFalse(self["approve-password"].exists)
        note("after the kill: \(self["get-note"].label)")
        shoot("16-second-try-refused")
    }

    /// The app was deleted and installed again. The key is still in the Keychain, so it opens instead of starting over.
    func test5Reinstalled() throws {
        start()
        see("approve-password", 12)
        XCTAssertFalse(self["create"].exists)
        shoot("17-unlock-after-reinstall", after: 1.5)
        unlock()
        XCTAssertEqual(nearAddress(), try JSONDecoder().decode(Made.self, from: Data(contentsOf: record)).near)
        note("the same account after a reinstall")
    }

    /// Another phone: no app, no Keychain, only the seed phrase.
    func test6Restored() throws {
        let made = try JSONDecoder().decode(Made.self, from: Data(contentsOf: record))
        start()
        tap("restore")
        type(made.words.joined(separator: " "), into: "phrase")
        expect("phrase-note", says: "Your whole seed phrase is in")
        tap("words-continue")
        choosePassword(password)
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        expect("total", says: "$0.00", 20)
        XCTAssertEqual(nearAddress(), made.near)
        note("the same account from the seed phrase")
        shoot("18-home-restored")
    }

    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// With a face enrolled on the simulator and the script answering every prompt with it: it opens the wallet, signs, and
    /// needs no password once.
    func test7FaceIDSignsAndOpens() {
        start(["-holds", "ETH=0.02"])
        tap("create")
        tap("how-continue")
        choosePassword(password)
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        tap("coin-ETH")
        tap("coin-swap")
        tap("swap-into")
        tap("coin-USDC")
        tap("max")
        expectEnabled("approve", 20)
        tap("approve")
        let allow = springboard.buttons.matching(NSPredicate(format: "label IN {'OK', 'Allow'}")).firstMatch
        if allow.waitForExistence(timeout: 15) { allow.tap() }
        expect("outcome", says: "Checking", 60)
        XCTAssertFalse(self["approve-password"].exists)
        note("a face signed the swap")
        start()
        see("total", 30)
        XCTAssertFalse(self["approve-password"].exists)
        note("a face opened the wallet")
    }

    /// The same phone and a face it does not know.
    func test8AWrongFaceAsksForThePassword() {
        start()
        let cancel = springboard.buttons["Cancel"].firstMatch
        if cancel.waitForExistence(timeout: 20) {
            shoot("19-wrong-face", after: 0.3)
            cancel.tap()
        }
        expect("approve-note", says: "still locked", 15)
        shoot("20-password-instead")
        unlock()
        note("a wrong face opened nothing, and the password did")
    }

    /// The agent in the live app, first without a server and then with the one on this Mac, which really asks NEAR for its proof:
    /// `server/start.sh real`, then TEST_RUNNER_LIVE_SERVER=http://127.0.0.1:57321. With no key to NEAR on that server the proof holds and the question
    /// ends in "too many people", because nobody answers it. With one it is answered.
    func test9TheAgent() throws {
        let server = try XCTUnwrap(ProcessInfo.processInfo.environment["LIVE_SERVER"], "which server?")
        for (name, arguments) in [("agent-off", []), ("agent-on", ["-server", server])] {
            start(arguments)
            if self["create"].waitForExistence(timeout: 6) {
                tap("create")
                tap("how-continue")
                choosePassword(password)
                tap("continue")
                tap("tick")
                tap("understand")
                skipGuide()
                see("total", 20)
            } else { unlock() }
            tap("tab-agent")
            // With somebody to answer it asks first, and only once.
            if !arguments.isEmpty {
                see("agent-consent")
                tap("agent-agree")
            }
            type("what do I own?", into: "composer")
            app.buttons["Send"].firstMatch.tap()
            let words = arguments.isEmpty ? "switched on" : "asking right now"
            XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: 40), name)
            shoot(name)
        }
        // The chat is still there after the app was closed.
        start(["-server", server])
        unlock()
        tap("tab-agent")
        see("composer")
        XCTAssertFalse(self["agent-consent"].exists, "It asks a second time")
        tap("chats")
        shoot("agent-again", after: 2)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "what do I own?")).firstMatch.waitForExistence(timeout: 10), "the old chat")
    }
}
