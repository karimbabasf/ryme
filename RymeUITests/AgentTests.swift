import XCTest

/// The chat under a finger: scrolling and typing while it writes, cards that are worked with, and the chart.
/// With `TEST_RUNNER_SHOTS` set it takes pictures on the way.
final class AgentTests: RymeUITestCase {
    private func shoot(_ name: String, after seconds: Double = 0.6) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: seconds)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "agent-\(name).png"))
    }

    private func say(_ words: String, _ scenario: String = "full", extra: [String] = []) { launch(scenario, extra: ["-say", words] + extra) }

    private func drag(_ element: XCUIElement, from: CGVector, to: CGVector, hold: Double = 0.05, then rest: Double = 0.1, _ speed: XCUIGestureVelocity = .default) {
        element.coordinate(withNormalizedOffset: from).press(forDuration: hold, thenDragTo: element.coordinate(withNormalizedOffset: to), withVelocity: speed, thenHoldForDuration: rest)
    }

    // MARK: Words

    /// What was asked goes to the top, the answer fills in below it, and nobody is pulled along.
    func testReadingWhileItWrites() {
        say("long")
        let question = see("my-message", 6)
        Thread.sleep(forTimeInterval: 1.2)
        let top = question.frame.minY
        XCTAssertLessThan(top, 190, "The question is not at the top")
        // It is past the end of the page by now, and the page stands still.
        XCTAssertTrue(self["to-latest"].waitForExistence(timeout: 12))
        XCTAssertEqual(question.frame.minY, top, accuracy: 1, "The page moved by itself")
        shoot("01-writes-on-below")
        drag(app, from: CGVector(dx: 0.5, dy: 0.6), to: CGVector(dx: 0.5, dy: 0.45), then: 0.3, .slow)
        let read = question.frame.minY
        XCTAssertLessThan(read, top - 40, "It can't be scrolled while it writes")
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(question.frame.minY, read, accuracy: 1, "The reader was pulled away")
        // Back up, to the question, while it still writes.
        drag(app, from: CGVector(dx: 0.5, dy: 0.45), to: CGVector(dx: 0.5, dy: 0.7), then: 0.3, .slow)
        XCTAssertEqual(question.frame.minY, top, accuracy: 2)
        XCTAssertEqual(self["chat-send"].label, "Stop", "It was done before this was tested")
    }

    func testComingBackFromAnotherTab() {
        launch("full", extra: ["-messages", "20", "-say", "markdown", "-fast"])
        see("retry", 12)
        let questions = app.descendants(matching: .any).matching(identifier: "my-message")
        let asked = questions.element(boundBy: questions.count - 1), top = asked.frame.minY
        XCTAssertLessThan(top, 190, "The question is not at the top")
        tap("tab-wallet")
        tap("tab-agent")
        XCTAssertTrue(asked.waitForExistence(timeout: 3))
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(asked.frame.minY, top, accuracy: 2, "It comes back somewhere else in the chat")
    }

    func testToTheLatestFollowsUntilAFinger() {
        say("long")
        // The answer has to outgrow the page first.
        see("to-latest", 15)
        tap("to-latest")
        XCTAssertTrue(self["to-latest"].waitForNonExistence(timeout: 3))
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertFalse(self["to-latest"].exists, "It doesn't stay with the end")
        XCTAssertEqual(self["chat-send"].label, "Stop", "It was done before this was tested")
        drag(app, from: CGVector(dx: 0.5, dy: 0.4), to: CGVector(dx: 0.5, dy: 0.6), then: 0.2, .slow)
        XCTAssertTrue(self["to-latest"].waitForExistence(timeout: 4), "A finger doesn't stop it")
        see("retry", 30)
    }

    /// On the keys of the screen. With a pretend hardware keyboard the simulator puts the cursor nowhere near a tap.
    private func press(_ keys: String) {
        for key in keys {
            let name = key == " " ? "space" : String(key)
            (app.keys[name].exists ? app.keys[name] : app.keys[name.lowercased()]).tap()
        }
    }

    func testTypingWhileItWrites() {
        say("long")
        see("answer", 6)
        let field = see("composer"), low = field.frame.minY
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
        press("Hello you")
        XCTAssertEqual(self["chat-send"].label, "Stop", "It was done before this was tested")
        XCTAssertEqual(field.value as? String, "Hello you")
        XCTAssertLessThan(field.frame.minY, low - 150, "The field is not over the keyboard")
        XCTAssertLessThan(app.keyboards.firstMatch.frame.minY - field.frame.maxY, 80, "There is a hole between the field and the keyboard")
        shoot("02-typing")
        // A tap beside the words is still a tap in the field.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: -8)).tap()
        // A tap in the words puts the cursor there.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 2, dy: 0)).tap()
        Thread.sleep(forTimeInterval: 0.5)
        press("X")
        XCTAssertEqual((field.value as? String)?.lowercased(), "xhello you")
        tap("chat-send")
        XCTAssertTrue(app.staticTexts["You stopped this."].waitForExistence(timeout: 3))
        XCTAssertEqual((field.value as? String)?.lowercased(), "xhello you", "Stopping took the words away")
        tap("chat-send")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3), "The keyboard stays in front of the answer")
        XCTAssertEqual(field.frame.minY, low, accuracy: 1)
    }

    func testRetryAndEdit() {
        say("markdown", extra: ["-fast"])
        tap("retry")
        see("retry", 10)
        self["my-message"].press(forDuration: 0.8)
        shoot("03-menu")
        app.buttons["Edit"].tap()
        XCTAssertTrue(self["my-message"].waitForNonExistence(timeout: 3))
        XCTAssertEqual(self["composer"].value as? String, "markdown")
        shoot("04-edit")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
    }

    func testCodeScrollsWithoutOpeningTheChats() {
        say("code", extra: ["-fast"])
        let code = see("code", 8)
        drag(code, from: CGVector(dx: 0.8, dy: 0.5), to: CGVector(dx: 0.1, dy: 0.5))
        drag(code, from: CGVector(dx: 0.2, dy: 0.5), to: CGVector(dx: 0.9, dy: 0.5))
        XCTAssertFalse(self["chats-away"].exists, "The page went along with the code")
        drag(app, from: CGVector(dx: 0.2, dy: 0.6), to: CGVector(dx: 0.9, dy: 0.6))
        XCTAssertTrue(self["chats-away"].waitForExistence(timeout: 2), "A pull on the page doesn't open the chats")
    }

    // MARK: Cards

    func testSwapCard() {
        say("swap", extra: ["-fast"])
        expectEnabled("card-approve", 10)
        shoot("10-swap")
        let before = self["card-get"].label
        tap("amount")
        XCTAssertTrue(self["amount-done"].waitForExistence(timeout: 3))
        shoot("11-swap-typing", after: 1)
        XCTAssertTrue(self["card-get"].isHittable && self["card-approve"].isHittable, "The keyboard covers the card")
        tap("amount-25")
        expect("card-more", says: "You'll get at least")
        tap("amount-done")
        expectEnabled("card-approve")
        XCTAssertNotEqual(self["card-get"].label, before, "Another amount and the same price")
        tap("card-flip")
        expect("card-get", says: "SOL")
        expectEnabled("card-approve")
        shoot("12-swap-turned")
        tap("card-more")
        XCTAssertTrue(app.staticTexts["Rate"].waitForExistence(timeout: 3) || app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Rate'")).firstMatch.exists)
        shoot("13-swap-more")
        tap("card-approve")
        see("move-progress")
        expect("move-progress", says: "In your balance")
        shoot("14-swap-done")
        XCTAssertFalse(self["retry"].exists, "A swap that went through can be taken back out of the chat")
        tap("move-progress")
        see("popup-amount")
        shoot("15-swap-popup")
    }

    func testSendCard() {
        say("send", extra: ["-fast"])
        expectEnabled("card-approve", 10)
        XCTAssertTrue(self["card-address"].label.contains("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"), "Not the whole address")
        tap("card-approve")
        expect("move-progress", says: "Arrived at 7xKXtg")
        shoot("20-send-done")
    }

    func testSayingNo() {
        say("swap", extra: ["-fast"])
        see("card-approve", 10)
        tap("card-no")
        see("card-declined")
        see("retry")
        shoot("21-declined")
    }

    /// "Make it 2" closes the card from before, and only one can be approved. "Also" leaves it as it is, and it still works from there.
    func testANewerCardClosesTheOldOne() {
        func cards(_ id: String) -> XCUIElementQuery { app.descendants(matching: .any).matching(identifier: id) }
        say("swap", extra: ["-fast"])
        expectEnabled("card-approve", 10)
        shoot("25-one-card")
        type("make it 2", into: "composer")
        tap("chat-send")
        XCTAssertTrue(self["card-replaced"].waitForExistence(timeout: 8))
        see("retry", 10)
        shoot("26-the-newer-card")
        let question = cards("my-message").element(boundBy: 1)
        XCTAssertLessThan(question.frame.minY, 190, "The page jumped when the older card closed")
        XCTAssertEqual(cards("swap-card").count, 1)
        XCTAssertEqual(cards("card-approve").count, 1, "Both can be approved")
        drag(app, from: CGVector(dx: 0.5, dy: 0.4), to: CGVector(dx: 0.5, dy: 0.75))
        expect("card-replaced", says: "A newer card took its place.")
        shoot("27-the-older-one")

        type("also some bitcoin", into: "composer")
        tap("chat-send")
        XCTAssertTrue(cards("swap-card").element(boundBy: 1).waitForExistence(timeout: 8))
        see("retry", 10)
        XCTAssertEqual(cards("card-replaced").count, 1, "A second wish closed the first")
        shoot("28-two-wishes")
        // The older one asks for a price again once somebody wants it.
        drag(app, from: CGVector(dx: 0.5, dy: 0.35), to: CGVector(dx: 0.5, dy: 0.8))
        let renew = self["card-renew"]
        XCTAssertTrue(renew.waitForExistence(timeout: 40), "The older card never says that its price is old")
        shoot("29-the-older-card-waits")
        renew.tap()
        XCTAssertTrue(renew.waitForNonExistence(timeout: 5))
        expectEnabled("card-approve", 10)
        tap("card-approve")
        expect("move-progress", says: "In your balance")
        shoot("30-the-older-card-went")
    }

    /// The chat's button is the same one as everywhere, so the password takes over when the face doesn't work.
    func testApproveWithThePassword() {
        say("swap", "face-refused", extra: ["-fast"])
        expectEnabled("card-approve", 10)
        tap("card-approve")
        type("plain sample", into: "password")
        shoot("22-password")
        tap("approve-password")
        see("move-progress")
    }

    func testReceiveCard() {
        say("receive", "arrived", extra: ["-fast"])
        tap("card-network-base")
        XCTAssertTrue(self["move-progress"].waitForExistence(timeout: 8))
        expect("move-progress", says: "In your balance")
        say("receive")
        tap("card-network-base")
        see("card-copy", 8)
        tap("card-copy")
        shoot("30-receive-copied", after: 0.2)
        tap("card-network")
        tap("card-network-near")
        expect("card-network", says: "NEAR")
        see("card-copy", 8)
        shoot("31-receive-near")
    }

    /// Cards from before the app was closed say what became of them. None of them moves money without a new price first.
    func testAChatFromBefore() {
        launch("full", extra: ["-saved"])
        tap("tab-agent")
        tap("chats")
        app.buttons["Buy Bitcoin for $1,200"].firstMatch.tap()
        XCTAssertTrue(self["card-renew"].waitForExistence(timeout: 5))
        XCTAssertTrue(self["card-renew"].isHittable, "It doesn't open where it was left off")
        XCTAssertFalse(self["card-approve"].exists, "A card from before can be approved as it is")
        shoot("70-from-before")
        tap("card-renew")
        expectEnabled("card-approve", 10)
        let first = self["past-move"]
        for _ in 0..<3 where !first.isHittable { app.swipeDown() }
        shoot("71-from-before-top")
        expect("move-progress", says: "In your balance")
    }

    /// Every way a swap can end, and what the card says about the money first.
    func testHowASwapCanEnd() {
        func approve(_ scenario: String) {
            say("swap", scenario, extra: ["-fast"])
            expectEnabled("card-approve", 10)
            tap("card-approve")
        }
        approve("refunded")
        expect("move-story", says: "came back to your balance")
        shoot("60-swap-came-back")
        tap("move-again")
        expectEnabled("card-approve", 10)
        approve("never-left")
        expect("move-story", says: "never left your balance")
        shoot("61-swap-never-left")
        approve("held")
        expect("move-story", says: "not all of it has arrived yet")
        shoot("62-swap-held")
        approve("checking")
        expect("move-progress", says: "Handing it over")
        expect("move-progress", says: "Checking whether it went", 30)
        shoot("63-swap-checking")
        approve("still-checking")
        expect("card-trouble", says: "This one was not sent")
        shoot("64-swap-waits-for-the-last-one")
        expect("card-renew", says: "Wait until")
        expectEnabled("card-renew", 12)
        tap("card-renew")
        expectEnabled("card-approve", 10)
        approve("moved")
        expect("card-trouble", says: "Your money has not moved. The price got worse")
        shoot("65-swap-price-moved")
        expectEnabled("card-approve", 10)
        tap("card-approve")
        expect("move-progress", says: "In your balance")
        say("swap")
        see("card-approve", 10)
        shoot("66-swap-getting-a-price", after: 0)
        expectEnabled("card-approve", 10)
        tap("card-approve")
        shoot("67-swap-waiting-for-the-face", after: 0)
        see("move-progress", 5)
        shoot("68-swap-moving")
    }

    // MARK: Chart

    private func place(_ chart: XCUIElement) -> String { (chart.value as? String ?? "").components(separatedBy: ". ").first ?? "" }

    /// What VoiceOver hears is a second or two behind the picture.
    private func waits(_ chart: XCUIElement, _ isRight: @escaping (String) -> Bool) -> String {
        for _ in 0..<40 where !isRight(place(chart)) { Thread.sleep(forTimeInterval: 0.25) }
        return place(chart)
    }

    func testChart() {
        say("draw")
        let chart = see("candles", 10)
        see("retry", 15)
        let start = waits(chart) { $0.hasPrefix("From") }, page = self["my-message"].frame.minY
        shoot("40-chart")

        drag(chart, from: CGVector(dx: 0.2, dy: 0.5), to: CGVector(dx: 0.7, dy: 0.5), .slow)
        let panned = waits(chart) { $0 != start }
        XCTAssertNotEqual(panned, start, "It doesn't pan")
        XCTAssertFalse(self["chats-away"].exists, "The page went along with the chart")
        shoot("41-chart-panned")

        chart.pinch(withScale: 2.5, velocity: 3)
        let zoomed = waits(chart) { $0 != panned }
        XCTAssertNotEqual(zoomed, panned, "It doesn't zoom")
        XCTAssertEqual(self["my-message"].frame.minY, page, accuracy: 1, "The page scrolled along with the pinch")
        shoot("42-chart-zoomed")

        drag(chart, from: CGVector(dx: 0.3, dy: 0.5), to: CGVector(dx: 0.6, dy: 0.4), hold: 0.6, then: 0.5, .slow)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertEqual(place(chart), zoomed, "Holding a candle moved the chart")
        XCTAssertFalse(self["held-candle"].exists, "The candle is still held")

        chart.doubleTap()
        XCTAssertEqual(waits(chart) { $0 == start }, start, "Two taps don't go back")

        tap("span-1D")
        XCTAssertNotEqual(waits(chart) { $0 != start }, start)
        XCTAssertTrue(chart.label.contains("1D"))
        shoot("43-chart-days")

        tap("card-expand")
        let full = see("chart-full")
        XCTAssertTrue(full.exists)
        let big = app.descendants(matching: .any).matching(identifier: "candles").element(boundBy: 0)
        XCTAssertGreaterThan(big.frame.height, 400)
        shoot("44-chart-full", after: 1)
        Thread.sleep(forTimeInterval: 2)
        let before = place(big)
        big.pinch(withScale: 0.5, velocity: -2)
        XCTAssertNotEqual(waits(big) { $0 != before }, before)
        XCTAssertTrue(self["chart-full"].exists, "A pinch closed the page")
        self["chart-full"].descendants(matching: .button)["Why"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Buyers stepped in'")).firstMatch.waitForExistence(timeout: 3))
        shoot("45-chart-full-why")
        tap("chart-close")
        XCTAssertTrue(self["chart-full"].waitForNonExistence(timeout: 3))
        see("candles")
    }

    /// An up and down drag on the chart is the chat's, and older candles come in on the left.
    func testChartInTheMiddleOfAChat() {
        say("draw")
        let chart = see("candles", 10)
        see("retry", 15)
        for _ in 0..<7 { chart.swipeRight(velocity: .fast) }
        Thread.sleep(forTimeInterval: 3)
        let early = place(chart)
        for _ in 0..<7 { chart.swipeRight(velocity: .fast) }
        Thread.sleep(forTimeInterval: 3)
        XCTAssertNotEqual(place(chart), early, "It ends at the first 300 candles")
        XCTAssertFalse(self["chats-away"].exists)
        type("long", into: "composer")
        tap("chat-send")
        see("to-latest", 12)
        tap("chat-send")
        drag(app, from: CGVector(dx: 0.5, dy: 0.3), to: CGVector(dx: 0.5, dy: 0.8))
        drag(app, from: CGVector(dx: 0.5, dy: 0.3), to: CGVector(dx: 0.5, dy: 0.6))
        let y = chart.frame.midY
        XCTAssertTrue(chart.isHittable)
        drag(chart, from: CGVector(dx: 0.4, dy: 0.8), to: CGVector(dx: 0.42, dy: -0.2), .slow)
        XCTAssertNotEqual(chart.frame.midY, y, accuracy: 30, "The chat can't be scrolled from on top of the chart")
    }

    func testAChartThatCantLoad() {
        say("chart", extra: ["-candles", "none", "-fast"])
        see("candles-retry", 10)
        shoot("46-chart-failed")
    }
}
