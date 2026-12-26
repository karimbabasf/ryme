import XCTest

/// What NEAR Intents has closed is said before anybody types, in the words of what they wanted to do. An amount nobody can read is asked about, and the button says what it waits for.
final class OutageTests: RymeUITestCase {
    private let onTon = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P"

    func testAPauseOfAllIsNamedBeforeAnybodyTypesAndThePriceComesByItself() {
        launch("paused-ends")
        tap("coin-usdc")
        tap("coin-swap")
        expect("get-note", says: "NEAR Intents is paused right now. Your balance has not changed.")
        expect("approve", says: "Waiting for NEAR Intents")
        XCTAssertFalse(self["approve"].isEnabled)
        expect("paused-since", says: "Paused since")
        type("20", into: "amount")
        expect("approve", says: "Swap", 40)
        expectEnabled("approve", 10)
        XCTAssertFalse(self["get-note"].exists)
        XCTAssertTrue(self["details"].exists)
    }

    func testACoinIsFoundByItsOldName() {
        launch("paused-all")
        tap("coin-usdc")
        tap("coin-swap")
        tap("swap-into")
        for name in ["ton", "Toncoin", "GRAM"] {
            let field = app.textFields.firstMatch
            field.tap()
            field.typeText(name)
            expect("coin-gram", says: "Formerly TON")
            expect("coin-gram", says: "Paused")
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: name.count))
        }
    }

    func testAClosedTonStopsNoSwapAndIsSaidWhereMoneyGoesOverIt() {
        launch("paused", extra: ["-fast"])
        tap("coin-gram")
        tap("coin-swap")
        type("5", into: "amount")
        expectEnabled("approve")
        XCTAssertFalse(self["get-note"].exists)
        launch("paused", extra: ["-fast"])
        tap("coin-gram")
        tap("coin-send")
        type(onTon + "\n", into: "address")
        expect("send-trouble", says: "TON is paused on NEAR Intents right now, so nothing can be sent there. Your money is safe.")
        // On the smallest phone it starts under the button.
        Thread.sleep(forTimeInterval: 1.2)
        XCTAssertTrue(isInSight("send-trouble", over: "review"))
        picture("send-paused-in-sight")
        launch("paused", extra: ["-fast"])
        tap("coin-usdt")
        tap("coin-receive")
        expect("network-ton", says: "Paused")
        tap("network-ton")
        expect("deposit-paused", says: "Send nothing to this address until it is back.")
    }

    func testAnAmountNobodyCanReadIsSaid() {
        launch("full", extra: ["-fast", "-paste", "1.5 BTC"])
        tap("coin-usdc")
        tap("coin-swap")
        expect("pay-note", says: "That is not an amount")
        type("25", into: "amount")
        expect("pay-note", says: "You have")
    }

    func testTheButtonSaysWhatTheWaitIsFor() {
        launch("full", extra: ["-slow-price", "-slow-face"])
        tap("coin-usdc")
        tap("coin-swap")
        type("20", into: "amount")
        expectEnabled("approve")
        tap("approve")
        expect("approve", says: "Getting the final price")
        expect("approve", says: "Waiting for", 12)
        see("swap-done", 15)
    }

    /// `TEST_RUNNER_SHOTS`, and `TEST_RUNNER_SHOTS_IN` for another language.
    func testPictures() throws {
        try XCTSkipIf(ProcessInfo.processInfo.environment["SHOTS"] == nil)
        func swap(_ scenario: String, _ extra: [String] = []) {
            launch(scenario, extra: extra)
            tap("coin-usdc")
            tap("coin-swap")
        }
        swap("paused-all")
        see("get-note")
        picture("1-swap-paused")
        tap("swap-into")
        picture("2-picker-paused")
        app.textFields.firstMatch.tap()
        app.textFields.firstMatch.typeText("ton")
        picture("3-picker-ton")
        for (index, scenario) in ["silent", "no-price", "costly"].enumerated() {
            swap(scenario)
            type("20", into: "amount")
            see("get-note")
            picture("\(4 + index)-swap-\(scenario)")
        }
        swap("full", ["-paste", "1.5 BTC"])
        see("pay-note")
        picture("7-swap-unread", after: 2.5)
        swap("full", ["-paste", "1.234"])
        picture("8-swap-either", after: 2.5)
        swap("full", ["-slow-price"])
        type("20", into: "amount")
        expectEnabled("approve")
        picture("9-swap-ready")
        tap("approve")
        picture("10-swap-final-price")
        launch("paused")
        tap("coin-gram")
        tap("coin-send")
        type(onTon + "\n", into: "address")
        see("send-trouble")
        picture("11-send-paused")
        launch("paused")
        tap("coin-gram")
        tap("coin-receive")
        see("deposit-paused")
        picture("12-deposit-paused")
        launch("paused")
        tap("coin-usdt")
        tap("coin-receive")
        see("network-ton")
        picture("13-networks-paused")
        launch("paused", extra: ["-no-address"])
        tap("coin-gram")
        tap("coin-receive")
        picture("14-no-address", after: 2)
        launch("paused")
        tap("coin-gram")
        tap("coin-send")
        see("choice-chosen")
        tap("choice-chosen")
        picture("15-send-coins")
        launch("silent", extra: ["-say", "swap", "-fast"])
        see("card-trouble", 15)
        picture("16-card-silent")
        launch("full", extra: ["-say", "swap", "-slow-price"])
        expectEnabled("card-approve", 20)
        tap("card-approve")
        picture("17-card-final-price")
    }
}
