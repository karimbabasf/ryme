import XCTest

/// The moments where wrong words or a missing button would cost somebody money.
final class MoneyStateTests: RymeUITestCase {
    private func readySwap(_ scenario: String, extra: [String] = []) {
        launch(scenario, extra: extra)
        openSwap()
        tap("max")
        expectEnabled("approve")
    }

    private func readySend(_ scenario: String) {
        launch(scenario)
        tap("coin-sol")
        tap("coin-send")
        type("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU\n", into: "address")
        type("2", into: "amount")
        tap("review")
        see("review-amount")
    }

    func testAWorsePriceStopsAndShowsTheNewOne() {
        readySwap("moved")
        tap("approve")
        expect("approve-trouble", says: "Your money has not moved. The price got worse")
        expectEnabled("approve-new-price")
        tap("approve-new-price")
        expect("outcome", says: "Done")
    }

    func testAWorsePriceStopsASendToo() {
        readySend("moved")
        tap("approve")
        expect("approve-trouble", says: "Your money has not moved. The price got worse")
        expectEnabled("approve")
        tap("approve")
        expect("outcome", says: "Done")
    }

    /// All of it, and the price that comes after it got worse takes too much. The page still says that nothing left.
    func testAPriceThatGotTooBadIsExplainedOnTheReview() {
        launch("eaten")
        tap("coin-sol")
        tap("coin-send")
        type("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU\n", into: "address")
        tap("max")
        tap("review")
        tap("approve")
        expect("send-trouble", says: "Your money has not moved.")
        see("receive-first")
    }

    /// Two taps as fast as a thumb can. 2 of 8.412 SOL go once.
    func testADoubleTapSendsOnce() {
        readySend("full")
        self["approve"].doubleTap()
        expect("outcome", says: "Done")
        tap("send-done")
        expect("coin-sol", says: "6.412 SOL")
    }

    func testMoneyThatNeverLeftIsNotCalledARefund() {
        readySwap("never-left")
        tap("approve")
        expect("outcome", says: "Not sent")
        expect("outcome", says: "never left your balance")
    }

    func testMoneyThatIsOwedSaysSo() {
        readySwap("held")
        tap("approve")
        expect("outcome", says: "Not there yet")
        expect("outcome", says: "The swap service has a problem with it")
        see("contact-support")
    }

    /// The swap service can also stop answering, and then it never says that something is wrong.
    func testAMoveWithoutAnEndNamesSupportAfterAnHour() {
        readySwap("checking")
        tap("approve")
        expect("outcome", says: "NEAR Intents is taking it")
        expect("steps", says: "Handing it over")
        XCTAssertFalse(self["contact-support"].waitForExistence(timeout: 3), "support is named at once")
        readySwap("checking", extra: ["-late"])
        tap("approve")
        expect("outcome", says: "Checking")
        see("contact-support")
        picture("late-support")
    }

    /// Whoever waits on the page the whole hour gets it there too, and not only when they come back.
    func testSupportComesByItselfWhenTheHourIsOver() {
        readySwap("checking", extra: ["-nearly-late"])
        tap("approve")
        expect("outcome", says: "Checking")
        XCTAssertFalse(self["contact-support"].exists, "support is named too early")
        see("contact-support", 25)
    }

    /// Nobody touches anything, and the page says by itself that it does not know.
    func testNoAnswerIsCheckingAfterTwentySeconds() {
        readySwap("checking")
        tap("approve")
        expect("outcome", says: "Approved")
        picture("no-answer-first")
        expect("outcome", says: "We're checking if your", 30)
        expect("steps", says: "Still checking")
        picture("no-answer-after")
    }

    func testASecondMoveWaitsForTheFirst() {
        readySwap("still-checking", extra: ["-fast"])
        tap("approve")
        expect("get-note", says: "has no answer yet. Wait until")
        // Nothing to tap before then, and one tap after it.
        expect("swap-retry", says: "Wait until")
        XCTAssertFalse(self["swap-retry"].isEnabled)
        expectEnabled("swap-retry", 12)
        expect("swap-retry", says: "Try again")
        tap("swap-retry")
        expectEnabled("approve")
    }

    /// A move that may have gone after all: to Activity first, from a swap, a send and a card.
    func testSeeActivityOpensActivity() {
        readySwap("may-have-gone")
        tap("approve")
        expect("get-note", says: "Look in Activity first")
        expect("swap-retry", says: "See activity")
        tap("swap-retry")
        see("activity-row")
        XCTAssertTrue(self["tab-activity"].isSelected)
        readySend("may-have-gone")
        tap("approve")
        expect("send-retry", says: "See activity")
        tap("send-retry")
        see("activity-row")
        launch("may-have-gone", extra: ["-fast", "-say", "swap"])
        expectEnabled("card-approve", 10)
        tap("card-approve")
        expect("card-renew", says: "See activity")
        tap("card-renew")
        see("activity-row")
        tap("tab-agent")
        // They looked, so now it is theirs to say.
        expect("card-renew", says: "Try again")
        tap("card-renew")
        expectEnabled("card-approve", 10)
    }

    /// Offline from the start, Activity says so instead of loading for ever.
    func testActivityWithoutANetworkSaysSo() {
        launch("offline-cold")
        tap("tab-activity")
        see("read-again", 8)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'nothing to show yet'")).firstMatch.exists)
    }

    func testFeesThatEatTheMoneyAreRefused() {
        launch("costly")
        openSwap()
        tap("max")
        expect("get-note", says: "4.1%")
        // There is no bigger amount than all of it.
        expect("get-note", says: "That's all you have")
        expect("receive-first", says: "Receive BTC")
        tap("take-50")
        expect("swap-retry", says: "Try a bigger amount")
        XCTAssertFalse(self["swap-retry"].isEnabled)
    }

    func testAMemoStandsBesideItsAddress() {
        launch("full")
        app.buttons["Receive"].tap()
        tap("choice-xlm")
        expect("deposit-memo", says: "1234567890")
        expect("memo-warning", says: "Without it the money is lost")
        tap("copy-memo")
        XCTAssertTrue(app.buttons["Copied the memo"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Copy address"].exists)
    }

    func testTooLittleSaysHowMuchMore() {
        launch("short")
        tap("coin-usdc")
        tap("coin-receive")
        tap("network-base")
        expect("deposit-life", says: "which is too little")
        XCTAssertTrue(self["deposit-address"].exists)
    }

    /// The address works once, so it goes away when money comes.
    func testAUsedAddressIsTakenAway() {
        launch("arrived")
        tap("coin-usdc")
        tap("coin-receive")
        tap("network-base")
        see("deposit-address")
        expect("outcome", says: "25 USDC is in your balance")
        XCTAssertFalse(self["deposit-address"].exists)
        tap("new-address")
        see("deposit-address")
    }

    /// Nobody should have to wonder whether their money was seen.
    func testADepositIsFollowedOnHome() {
        launch("incoming")
        expect("move", says: "Receiving 25 USDC")
        expect("move", says: "Found", 3)
        expect("move", says: "Confirmed", 15)
        expect("move", says: "Received 25 USDC", 25)
        expect("coin-usdc", says: "837.4 USDC", 8)
        tap("move")
        expect("outcome", says: "Done")
        tap("move-done")
        XCTAssertTrue(self["move"].waitForNonExistence(timeout: 5), "Seen to the end, so it leaves Home")
    }

    func testASwapThatIsLeftStaysOnHome() {
        readySwap("full")
        tap("approve")
        // At once. The pretend swap ends after three seconds, and whoever saw that on this page gets no card.
        tap("swap-done")
        expect("move", says: "Swapping")
        expect("move", says: "Swapped", 25)
    }

    func testReceiveSaysTheLeastAndThatItIsWatching() {
        launch("full")
        tap("coin-usdc")
        tap("coin-receive")
        tap("network-base")
        expect("deposit-minimum", says: "2 USDC ($2.00)")
        expect("watching", says: "Watching for your USDC")
    }

    func testNearThatArrivedShowsOnHome() {
        launch("arrived")
        expect("waiting-near", says: "4.2 NEAR arrived")
        tap("waiting-near")
        tap("approve")
        expect("bring-note", says: "in your balance", 8)
        tap("close")
        XCTAssertTrue(self["waiting-near"].waitForNonExistence(timeout: 5))
    }

    func testAWalletFromBeforeIsOpenedNotMade() {
        launch("leftover", open: false)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Your wallet is still on this phone'")).firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(self["create"].exists)
    }

    /// Two seconds here instead of five minutes.
    func testItLocksAgainAfterTimeOutOfSight() {
        launch("face-refused", extra: ["-impatient"])
        app.buttons["Settings"].tap()
        see("settings-backup")
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 3)
        app.activate()
        expect("approve-note", says: "still locked")
        XCTAssertFalse(self["total"].exists)
        XCTAssertFalse(self["settings-backup"].exists)
    }

    func testAMissingPriceIsNamed() {
        launch("unpriced")
        expect("total-label", says: "Total without USDC")
        expect("coin-usdc", says: "you own 812.4 USDC")
    }

    func testAnAddressItCannotSendToSaysWhy() {
        launch("full")
        tap("coin-usdc")
        tap("coin-send")
        type("rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa", into: "address")
        expect("address-note", says: "can't send on XRP Ledger")
        XCTAssertFalse(self["review"].isEnabled)
    }

    /// TON takes a send, with a word about the memo that an exchange may want.
    func testASendOnTonNamesTheMemo() {
        launch("full")
        tap("coin-usdc")
        tap("coin-send")
        type("UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", into: "address")
        tap("other-coin")
        tap("choice-gram")
        expect("network-chosen", says: "TON network found")
        expect("memo-note", says: "If an exchange gave you a memo")
        picture("send-ton")
    }
}
