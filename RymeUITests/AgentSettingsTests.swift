import XCTest

/// The yes before the first message, and the page in Settings that takes it back and sets the limits.
/// With `TEST_RUNNER_SHOTS` set it takes pictures on the way.
final class AgentSettingsTests: RymeUITestCase {
    private func shoot(_ name: String, after seconds: Double = 0.8) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: seconds)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "agent-set-\(name).png"))
    }

    private func gone(_ id: String, _ seconds: Double = 4, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(self[id].waitForNonExistence(timeout: seconds), "\(id) is still there", file: file, line: line)
    }

    private func isOn(_ id: String) -> Bool { see(id).value as? String == "1" }

    /// A switch is hit on its own right side. Its words are beside it.
    private func flip(_ id: String) {
        let was = isOn(id)
        self[id].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", was ? "0" : "1"), object: self[id])
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 4), .completed, "\(id) did not change")
    }

    func testTheYesComesFirst() {
        launch("full", extra: ["-fast", "-ask-first", "-say", "price"])
        see("agent-consent")
        // What was said at the start went nowhere, and there is nowhere to type.
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertFalse(self["my-message"].exists || self["composer"].exists || self["idea-0"].exists)
        shoot("01-consent")
        tap("chats")
        app.buttons["What is Zcash?"].tap()
        see("my-message")
        XCTAssertFalse(self["composer"].exists || self["retry"].exists)
        shoot("02-old-chat-without-a-yes")
        tap("agent-turn-on")
        tap("agent-agree")
        gone("agent-consent")
        see("composer")
        shoot("03-agreed")
        tap("idea-0")
        see("retry", 12)
        // Asked once.
        tap("new-chat")
        see("composer")
        XCTAssertFalse(self["agent-consent"].exists)
    }

    func testTakingTheYesBack() {
        launch("full", extra: ["-fast"])
        openSettings("agent")
        XCTAssertTrue(isOn("agent-on") && isOn("agent-swaps") && isOn("agent-sends"), "It doesn't start open")
        shoot("10-settings")
        flip("agent-on")
        gone("agent-swaps")
        gone("agent-limits")
        shoot("11-settings-off")
        tap("back")
        tap("close")
        tap("tab-agent")
        see("agent-consent")
        XCTAssertFalse(self["composer"].exists)
    }

    func testLimitsStayAsTheyWereSet() {
        launch("full", extra: ["-fast"])
        openSettings("agent")
        flip("agent-swaps")
        tap("agent-limits")
        tap("agent-most-100")
        flip("agent-paid-before")
        shoot("12-limits")
        tap("back")
        tap("settings-agent")
        XCTAssertFalse(isOn("agent-swaps"))
        tap("agent-limits")
        XCTAssertTrue(see("agent-most-100").isSelected && isOn("agent-paid-before"))
    }

    func testTheLastCardOpensInSight() {
        launch("full", extra: ["-fast"])
        openSettings("agent")
        tap("agent-limits")
        tap("agent-facts")
        self["agent-delete"].tap()
        shoot("15-delete-below-open-cards")
        Thread.sleep(forTimeInterval: 1)
        let edge = app.windows.firstMatch.frame.maxY
        XCTAssertLessThan(see("agent-delete-sure").frame.maxY, edge - 20)
        XCTAssertTrue(self["agent-delete-sure"].isHittable)
    }

    func testWhatItRemembersAndAllChats() {
        launch("full", extra: ["-fast"])
        openSettings("agent")
        tap("agent-facts")
        let facts = app.descendants(matching: .any).matching(identifier: "agent-fact")
        see("agent-fact")
        shoot("13-facts")
        XCTAssertEqual(facts.count, 2)
        for left in [1, 0] {
            self["agent-forget"].tap()
            let fewer = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == %d", left), object: facts)
            XCTAssertEqual(XCTWaiter().wait(for: [fewer], timeout: 4), .completed)
        }
        see("agent-no-facts")
        tap("agent-facts")
        tap("agent-delete")
        shoot("14-delete")
        tap("agent-delete-sure")
        gone("agent-delete-sure")
        expect("agent-delete-note", says: "no chats")
        tap("back")
        tap("close")
        tap("tab-agent")
        tap("chats")
        XCTAssertTrue(app.staticTexts["Your chats will be here."].waitForExistence(timeout: 4))
        shoot("15-no-chats")
    }

    /// Whoever makes the next wallet on this phone is asked again.
    func testALogOutTakesTheYesAlong() {
        launch("full", extra: ["-fast", "-wordsAreChecked", "YES"])
        openSettings("log-out")
        tap("log-out")
        tap("create")
        tap("how-continue")
        choosePassword("plain sample")
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        tap("tab-agent")
        see("agent-consent")
        tap("chats")
        XCTAssertTrue(app.staticTexts["Your chats will be here."].waitForExistence(timeout: 4))
    }

    func testLargeText() {
        launch("full", extra: ["-fast", "-ask-first", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        tap("tab-agent")
        see("agent-consent")
        shoot("20-large-consent")
        for _ in 0..<3 where !self["agent-agree"].isHittable { app.swipeUp() }
        tap("agent-agree")
        see("composer")
        tap("tab-wallet")
        openSettings("agent")
        tap("agent-limits")
        shoot("21-large-settings")
    }
}
