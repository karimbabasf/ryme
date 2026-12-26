import XCTest

/// The four tabs, and what can be done in each. With `TEST_RUNNER_SHOTS` set it takes pictures on the way.
final class TabsTests: RymeUITestCase {
    private func shoot(_ name: String, after seconds: Double = 0.8) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: seconds)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "tabs-\(name).png"))
    }

    /// A swipe to the side goes to the page beside it, and back.
    func testSwipingBetweenPages() {
        launch("full")
        see("total")
        app.swipeLeft()
        see("chats")
        app.swipeLeft()
        XCTAssertTrue(app.buttons["Activity"].isSelected || self["chats"].waitForNonExistence(timeout: 3))
        app.swipeRight()
        see("chats")
    }

    func testActivity() {
        launch("full")
        see("coin-btc")
        shoot("01-wallet")
        tap("tab-activity")
        XCTAssertFalse(self["coin-btc"].exists, "Home is still there for VoiceOver")
        see("activity-row")
        shoot("02-activity")
        self["activity-row"].tap()
        expect("popup-amount", says: "+0.011631 BTC")
        shoot("03-popup")
        XCTAssertFalse(app.staticTexts["Paid"].exists, "The details are not folded")
        app.buttons["Details"].tap()
        XCTAssertTrue(app.staticTexts["1,200 USDC"].waitForExistence(timeout: 3) || app.staticTexts["Paid, 1,200 USDC"].exists)
        see("open-hash")
        shoot("04-popup-details")
        app.swipeUp()
        tap("copy-all")
        shoot("04-popup-details-end")
        tap("popup-close")
        tap("tab-wallet")
        see("coin-btc")
        launch("empty")
        tap("tab-activity")
        XCTAssertTrue(app.staticTexts["Nothing here yet"].waitForExistence(timeout: 5))
        shoot("05-activity-empty")
    }

    func testTheBarMakesRoomForASwap() {
        launch("full")
        tap("coin-btc")
        XCTAssertTrue(self["tab-agent"].isHittable)
        shoot("06-coin")
        tap("coin-swap")
        see("swap-into")
        XCTAssertFalse(self["tab-agent"].isHittable)
        shoot("07-swap")
    }

    func testClaim() {
        launch("full")
        tap("tab-points")
        see("claim")
        shoot("10-points", after: 1.5)
        let before = self["points-balance"].label
        tap("claim")
        for frame in 0..<6 { shoot("11-claim-\(frame)", after: 0.12) }
        see("nothing-to-claim")
        XCTAssertNotEqual(self["points-balance"].label, before)
        shoot("12-claimed")
        app.swipeUp()
        self["points-rules"].tap()
        // The page goes along, and takes no tap while it moves.
        Thread.sleep(forTimeInterval: 0.8)
        shoot("13-rules")
        self["task-coins"].tap()
        tap("task-sheet-go")
        see("swap-into")
    }

    private func until(_ id: String, says words: String) {
        wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", words), object: self[id])], timeout: 5)
    }

    /// Check says "Done", or how far it is.
    /// A tap on a way to earn shows what counts for it, with its own check and a way to do it.
    func testATaskOpensItsSheet() {
        launch("full")
        tap("tab-points")
        see("claim")
        app.swipeUp()
        tap("task-coins")
        expect("task-sheet-progress", says: "2 of 3")
        see("task-sheet-go")
        shoot("17-task-sheet", after: 0.6)
        tap("task-sheet-check")
        see("task-sheet-progress")
    }

    func testCheckingTasks() {
        launch("full")
        tap("tab-points")
        see("claim")
        app.swipeUp()
        shoot("15-tasks")
        tap("check-coins")
        XCTAssertTrue(self["task-coins"].label.contains("2 of 3"))
        tap("check-send")
        until("task-send", says: "Done")
        XCTAssertFalse(self["check-send"].exists)
        shoot("16-task-done", after: 0.5)
        app.buttons["5 more ways"].tap()
        shoot("17-more-tasks", after: 0.6)
        launch("empty")
        tap("tab-points")
        see("nothing-to-claim")
        shoot("14-points-empty", after: 1.5)
        app.swipeUp()
        tap("check-swap")
        until("task-swap", says: "$0 of $5")
    }

    func testPointsWithoutAServerOrAYes() {
        for (name, extra, id) in [("offline", [], "points-again"), ("closed", [], "points-note"), ("refused", [], "points-again"), ("tomorrow", [], "points-note"), ("slow", [], "points-looking"), ("full", ["-no-points"], "points-start")] {
            launch("full", extra: ["-points", name] + extra)
            tap("tab-points")
            see(id)
            shoot("18-points-\(extra.isEmpty ? name : "off")", after: 1.5)
        }
        tap("points-start")
        see("claim")
        shoot("19-points-on", after: 1)
        launch("full", extra: ["-points", "dropped"])
        tap("tab-points")
        tap("claim")
        see("points-trouble")
        shoot("20-claim-offline", after: 0.5)
    }

    /// "I understand" turns the points on, beside the words that say so. One switch in Settings turns them off.
    func testConsent() {
        launch("new", open: false, extra: ["-points", "new"])
        tap("create")
        tap("how-continue")
        type("plain sample", into: "password")
        type("plain sample", into: "password-again")
        tap("continue")
        XCTAssertTrue(app.staticTexts["Four things to know"].waitForExistence(timeout: 5))
        shoot("21-consent", after: 1)
        tap("tick")
        tap("understand")
        skipGuide()
        tap("tab-points")
        see("points-balance")
        XCTAssertFalse(self["points-start"].exists)
        launch("full")
        openSettings("points")
        shoot("22-settings-points", after: 0.5)
    }

    func testStop() {
        // It thinks for a minute.
        launch("full", extra: ["-say", "silent"])
        see("my-message")
        tap("chat-send")
        XCTAssertTrue(app.staticTexts["You stopped this."].waitForExistence(timeout: 3))
        see("retry")
    }

    func testChats() {
        launch("full", extra: ["-fast"])
        tap("tab-agent")
        tap("chats")
        let row = app.buttons["What is Zcash?"]
        XCTAssertTrue(row.waitForExistence(timeout: 3))
        shoot("30-chats")
        row.press(forDuration: 1)
        shoot("31-menu")
        app.buttons["Rename"].tap()
        let name = see("chat-name")
        Thread.sleep(forTimeInterval: 0.8)
        name.typeText(" And is it private?\n")
        let renamed = app.buttons["What is Zcash? And is it private?"]
        XCTAssertTrue(renamed.waitForExistence(timeout: 3))
        renamed.press(forDuration: 1)
        app.buttons["Delete"].tap()
        XCTAssertTrue(renamed.waitForNonExistence(timeout: 3))
        shoot("32-deleted")
        tap("undo-delete")
        XCTAssertTrue(renamed.waitForExistence(timeout: 3))
        type("seed", into: "chat-search")
        shoot("33-search")
        app.buttons["Safest way to keep my seed phrase"].tap()
        expect("chat-title", says: "Safest way")
        shoot("34-old-chat")
        tap("chats")
        shoot("35-open-chat-in-the-list")
    }

    func testLargeText() {
        launch("full", extra: ["-fast", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        tap("tab-activity")
        see("activity-row")
        shoot("40-large-activity")
        tap("tab-points")
        XCTAssertTrue(see("claim").isHittable)
        shoot("41-large-points")
        app.swipeUp()
        shoot("42-large-tasks")
        tap("tab-agent")
        shoot("43-large-agent")
        tap("idea-2")
        see("card-approve", 8)
        shoot("44-large-chat")
    }

    func testDollarCoinsHaveAChart() {
        launch("full")
        tap("coin-usdc")
        see("chart")
        shoot("50-usdc", after: 1.2)
        launch("full")
        app.buttons["Receive"].tap()
        tap("choice-usdc")
        see("network-base")
        shoot("51-networks")
        tap("network-base")
        shoot("52-network-chosen", after: 1.5)
    }

    func testSendToAnAddressOnManyNetworks() {
        launch("full")
        tap("coin-eth")
        tap("coin-send")
        type("0x52908400098527886E0F7030069857D2E4169EE7\n", into: "address")
        see("network-base")
        shoot("53-send-networks")
        tap("network-base")
        see("network-chosen")
        shoot("54-send-chosen")
    }

    func testFindAMove() {
        launch("full")
        tap("tab-activity")
        see("activity-row")
        let rows = app.descendants(matching: .any).matching(identifier: "activity-row")
        let all = rows.count
        app.buttons["Swaps"].tap()
        shoot("60-swaps")
        XCTAssertLessThan(rows.count, all)
        app.buttons["All"].tap()
        tap("activity-look")
        self["activity-search"].typeText("7xKX")
        shoot("61-search")
        XCTAssertEqual(rows.count, 1, "An address finds its one send")
        self["activity-search"].typeText("zzz")
        tap("show-all")
        XCTAssertEqual(rows.count, all)
        XCTAssertTrue(self["tab-wallet"].isHittable)
        launch("new")
        shoot("62-welcome", after: 2)
    }
}
