import XCTest

/// One movement after another with a rest between them, while `tools/motion.sh` records. Each `beat` is one burst of change
/// in the film, in this order, and the script names its sheets after them.
final class MotionTests: RymeUITestCase {
    override func setUp() async throws {
        try await super.setUp()
        try XCTSkipIf(ProcessInfo.processInfo.environment["MOTION"] == nil, "Run it through tools/motion.sh")
    }

    /// `cuts` when one page takes the place of another at once, which is how the tabs are meant to be.
    private func beat(_ name: String, cuts: Bool = false, rest: Double = 1.6, _ act: () -> Void = {}) {
        // Read by the script: the name, and when it began by the Mac's clock, which the simulator shares.
        print("BEAT \(name) \(Date().timeIntervalSince1970)\(cuts ? " cut" : "")")
        act()
        Thread.sleep(forTimeInterval: rest)
        print("REST \(Date().timeIntervalSince1970)")
    }

    private func rest(_ seconds: Double = 1.6) { Thread.sleep(forTimeInterval: seconds) }

    private func begin(_ scenario: String, extra: [String] = [], at first: String = "coin-btc", open: Bool = true) {
        launch(scenario, open: open, extra: extra + ["-film"])
        see(first)
        rest(2)
    }

    /// A finger that goes down here and lets go there.
    private func drag(_ id: String, by x: Double, _ y: Double = 0, hold: Double = 0.1) {
        let from = self[id].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: x, dy: y)), withVelocity: .default, thenHoldForDuration: hold)
    }

    func testActivity() {
        begin("full")
        beat("tab-activity", cuts: true) { self["tab-activity"].tap() }
        let rows = app.descendants(matching: .any).matching(identifier: "activity-row")
        beat("popup-opens") { rows.element(boundBy: 0).tap() }
        beat("details-open") { self["move-details"].tap() }
        beat("details-close") { self["move-details"].tap() }
        beat("popup-closes") { self["popup-close"].tap() }
        beat("filter-swaps") { self["filter-swaps"].tap() }
        beat("search-opens") { self["activity-look"].tap() }
        beat("search-closes") { self["activity-look"].tap() }
    }

    func testHome() {
        begin("full")
        beat("coin-opens") { self["coin-sol"].tap() }
        beat("range") { self["range-1W"].tap() }
        beat("chart-to-activity") { self["view-activity"].tap() }
        beat("activity-to-chart") { self["view-activity"].tap() }
        beat("send-opens") { self["coin-send"].tap() }
        beat("send-closes") { self["close"].tap() }
        beat("swap-opens") { self["coin-swap"].tap() }
        beat("swap-picker") { self["swap-into"].tap() }
        beat("swap-picked") { self["coin-eth"].tap() }
        beat("swap-details-open") { self["details"].tap() }
        beat("swap-details-close") { self["details"].tap() }
    }

    func testPointsAndSettings() {
        begin("full")
        beat("tab-points", cuts: true) { self["tab-points"].tap() }
        beat("claim") { self["claim"].tap() }
        rest(1)
        app.swipeUp()
        rest()
        beat("rules-open") { self["points-rules"].tap() }
        beat("rules-close") { self["points-rules"].tap() }
        beat("tab-agent", cuts: true) { self["tab-agent"].tap() }
        beat("tab-wallet", cuts: true) { self["tab-wallet"].tap() }
        beat("settings-open") { self["home-settings"].tap() }
        beat("settings-backup") { self["settings-backup"].tap() }
        beat("good-to-know") { self["good-to-know"].tap() }
        beat("settings-back") { self["back"].tap() }
        beat("settings-close") { self["close"].tap() }
        beat("receive-open") { self["home-receive"].tap() }
        beat("receive-coin") { self["choice-usdc"].tap() }
        beat("receive-network") { self["network-base"].tap() }
    }

    func testAgentSettings() {
        begin("full")
        self["home-settings"].tap()
        rest()
        beat("agent-opens") { self["settings-agent"].tap() }
        beat("limits-open") { self["agent-limits"].tap() }
        beat("limit-picked") { self["agent-most-100"].tap() }
        beat("limits-close") { self["agent-limits"].tap() }
        beat("facts-open") { self["agent-facts"].tap() }
        beat("fact-forgotten") { self["agent-forget"].tap() }
        beat("facts-close") { self["agent-facts"].tap() }
        beat("delete-opens") { self["agent-delete"].tap() }
        beat("chats-deleted") { self["agent-delete-sure"].tap() }
        beat("agent-off") { self["agent-on"].tap() }
        beat("agent-on") { self["agent-on"].tap() }
        beat("agent-closes") { self["back"].tap() }
    }

    func testAgentConsent() {
        begin("full", extra: ["-ask-first"])
        self["tab-agent"].tap()
        rest(2.4)
        beat("agreed") { self["agent-agree"].tap() }
    }

    func testChartSpans() {
        begin("full", extra: ["-say", "draw"], at: "retry")
        rest(3)
        beat("marks-on-days") { self["span-1D"].tap() }
        beat("marks-on-weeks") { self["span-1W"].tap() }
        beat("marks-on-hours") { self["span-1H"].tap() }
    }

    func testLogOut() {
        begin("full", extra: ["-wordsAreChecked", "NO"])
        self["home-settings"].tap()
        rest()
        beat("log-out-opens") { self["settings-log-out"].tap() }
        beat("log-out-second") { self["log-out-anyway"].tap() }
        beat("log-out-last") { self["log-out-sure"].tap() }
        beat("log-out-let-go") { self["log-out-hold"].press(forDuration: 0.9) }
        beat("log-out-held", rest: 2.4) { self["log-out-hold"].press(forDuration: 2.4) }
    }

    func testBackup() {
        begin("full", extra: ["-wordsAreChecked", "NO"])
        self["home-settings"].tap()
        rest()
        self["settings-backup"].tap()
        rest()
        beat("words-show", rest: 2.2) { self["show-words"].tap() }
        beat("words-written") { self["words-written"].tap() }
        let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor".split(separator: " ").map(String.init)
        func pick(right: Bool) {
            let word = words[Int(self["question"].label.filter(\.isNumber))! - 1]
            let other = words.first { $0 != word && self["pick-\($0)"].exists }!
            self["pick-\(right ? word : other)"].tap()
        }
        beat("word-right", rest: 2) { pick(right: true) }
        beat("word-wrong") { pick(right: false) }
        beat("words-again") { self["words-again"].tap() }
        self["words-written"].tap()
        rest()
        for _ in 0..<2 {
            pick(right: true)
            rest(2)
        }
        beat("backup-done", rest: 2.2) { pick(right: true) }
        beat("backup-leaves") { self["backup-leave"].tap() }
    }

    func testChangePassword() {
        begin("full")
        self["home-settings"].tap()
        rest()
        beat("password-page") { self["settings-password"].tap() }
        type("a brand new one", into: "password")
        rest()
        beat("password-changed", rest: 2.4) { self["approve"].tap() }
    }

    func testSend() {
        begin("full")
        self["coin-sol"].tap()
        rest()
        self["coin-send"].tap()
        rest()
        beat("send-picker-opens") { self["choice-chosen"].tap() }
        beat("send-picker-closes") { self["choice-chosen"].tap() }
        self["address"].tap()
        rest()
        beat("send-address-read") { self["address"].typeText("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU\n") }
        self["amount"].tap()
        self["amount"].typeText("2")
        rest()
        beat("send-review", rest: 2.2) { self["review"].tap() }
        beat("send-back") { self["back"].tap() }
        self["review"].tap()
        rest(2.2)
        beat("send-goes", rest: 2.2) { self["approve"].tap() }
        beat("send-done", rest: 3)
        beat("send-leaves") { self["send-done"].tap() }
    }

    func testReceive() {
        begin("arrived")
        self["home-receive"].tap()
        rest()
        self["choice-usdc"].tap()
        rest()
        // Its money comes a second and a half after the address, in three steps.
        beat("receive-arrives", rest: 2.6) { self["network-base"].tap() }
        beat("receive-confirmed", rest: 1.2)
        beat("receive-done", rest: 2)
        beat("receive-leaves") { self["receive-done"].tap() }
        self["home-receive"].tap()
        rest()
        self["choice-eth"].tap()
        rest()
        beat("receive-coins-open") { self["choice-chosen"].tap() }
        beat("receive-coins-close") { self["choice-chosen"].tap() }
    }

    func testCopy() {
        begin("full")
        self["home-receive"].tap()
        rest()
        self["choice-btc"].tap()
        rest()
        beat("address-copied", rest: 3) { self["copy"].tap() }
        beat("receive-other-coin") { self["choice-chosen"].tap() }
        beat("receive-other-picked", rest: 2.2) { self["choice-near"].tap() }
    }

    func testCards() {
        begin("incoming")
        see("move")
        rest(2)
        beat("card-let-go") { drag("move", by: 60, hold: 0.4) }
        beat("card-swiped") { drag("move", by: -260) }
        beat("pull", rest: 2.6) {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)), withVelocity: .default, thenHoldForDuration: 0.2)
        }
        beat("pull-let-go") {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.52)), withVelocity: .default, thenHoldForDuration: 0.2)
        }
    }

    func testSwap() {
        begin("full")
        openSwap()
        rest()
        beat("swap-half") { self["take-50"].tap() }
        beat("swap-goes", rest: 2.2) { self["approve"].tap() }
        beat("swap-done", rest: 3)
        beat("swap-leaves") { self["swap-done"].tap() }
        self["coin-btc"].tap()
        rest()
        beat("coin-closes") { self["coin-btc"].tap() }
    }

    /// The price takes the place of what was wrong, by itself.
    func testPriceComesBack() {
        begin("paused-ends", at: "coin-usdc")
        self["coin-usdc"].tap()
        tap("coin-swap")
        rest()
        tap("take-25")
        beat("price-comes-back", rest: 17)
        beat("price-renews") { self["take-50"].tap() }
        XCTAssertFalse(self["get-note"].exists)
        begin("silent", at: "coin-usdc")
        self["coin-usdc"].tap()
        tap("coin-swap")
        rest()
        beat("no-price-comes") { self["take-25"].tap() }
    }

    func testRefusedFace() {
        begin("face-refused")
        openSwap()
        self["take-25"].tap()
        rest()
        beat("password-asked", rest: 2.4) { self["approve"].tap() }
        self["password"].typeText("wrong one")
        rest()
        beat("password-wrong", rest: 2.2) { self["approve-password"].tap() }
        self["password"].typeText("plain sample")
        rest()
        beat("password-right", rest: 2.4) { self["approve-password"].tap() }
    }

    func testStart() {
        begin("new", at: "create")
        beat("start-how") { self["create"].tap() }
        beat("start-password") { self["how-continue"].tap() }
        self["password"].typeText("long enough")
        rest()
        self["password-again"].tap()
        beat("start-matched") { self["password-again"].typeText("long enough") }
        beat("start-risks") { self["continue"].tap() }
        beat("start-tick") { self["tick"].tap() }
        beat("start-back") { self["back"].tap() }
        self["password-again"].tap()
        self["password-again"].typeText("long enough")
        self["continue"].tap()
        rest()
        self["tick"].tap()
        rest()
        beat("start-opens", rest: 3) { self["understand"].tap() }
        skipGuide()
        rest()
        self["home-settings"].tap()
        rest()
        beat("locks") { self["settings-lock"].tap() }
        beat("unlocks", rest: 2.2) { self["approve"].tap() }
    }

    func testHoldMenu() {
        begin("full", extra: ["-fast"])
        self["tab-agent"].tap()
        rest()
        self["chats"].tap()
        rest()
        let row = app.descendants(matching: .any).matching(identifier: "chat-row").element(boundBy: 3)
        beat("hold-menu-opens") { row.press(forDuration: 0.8) }
        beat("hold-menu-closes") { app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.85)).tap() }
    }

    /// The next taps come while things still move, and each has to turn the movement around from where it is.
    func testInterrupted() {
        begin("full")
        interrupt("coin-interrupted", self["coin-sol"])
        self["coin-sol"].tap()
        rest()
        interrupt("activity-interrupted", self["view-activity"])
        self["coin-swap"].tap()
        rest()
        interrupt("swap-details-interrupted", self["details"])
        self["close"].tap()
        rest()
        self["tab-activity"].tap()
        rest()
        app.descendants(matching: .any).matching(identifier: "activity-row").element(boundBy: 0).tap()
        rest()
        interrupt("details-interrupted", self["move-details"])
        self["popup-close"].tap()
        rest()
        interrupt("search-interrupted", self["activity-look"])
        self["tab-wallet"].tap()
        self["home-settings"].tap()
        rest()
        let backup = spot(self["settings-backup"])
        backup.tap()
        rest()
        let back = spot(self["back"])
        back.tap()
        rest()
        Quiescence.isOff = true
        beat("settings-interrupted") { [backup, back, backup].forEach { $0.tap() } }
        Quiescence.isOff = false
        interrupt("good-to-know-interrupted", self["good-to-know"])
    }

    /// Opens, closes and opens it, taps it where it is in each state, and closes it again.
    private func interrupt(_ name: String, _ element: XCUIElement) {
        let closed = spot(element)
        closed.tap()
        rest()
        let open = spot(element)
        open.tap()
        rest()
        Quiescence.isOff = true
        beat(name) { [closed, open, closed].forEach { $0.tap() } }
        Quiescence.isOff = false
        open.tap()
        rest()
    }

    private func spot(_ element: XCUIElement) -> XCUICoordinate {
        let frame = element.frame
        return app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: frame.midY))
    }
}

/// XCTest waits until nothing moves before it taps. This turns that off, with a method of its own that has no public name.
private enum Quiescence {
    private nonisolated(unsafe) static let original: (Method, IMP)? = ["waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", "waitForQuiescenceIncludingAnimationsIdle:"].lazy
        .compactMap { class_getInstanceMethod(NSClassFromString("XCUIApplicationProcess"), Selector($0)) }
        .first.map { ($0, method_getImplementation($0)) }
    private nonisolated(unsafe) static let none = imp_implementationWithBlock({ _, _, _ in } as @convention(block) (AnyObject, Bool, Bool) -> Void)

    @MainActor static var isOff = false {
        didSet {
            guard let (method, wait) = original else { return XCTFail("XCTest waits in another way now") }
            method_setImplementation(method, isOff ? none : wait)
        }
    }
}
