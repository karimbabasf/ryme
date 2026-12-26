import XCTest

/// What somebody has to read or tap is in sight, on the smallest phone too. True on every phone, and worth running on one of
/// 375 x 667. `TEST_RUNNER_SHOTS` and `TEST_RUNNER_SHOTS_IN` take the pictures.
final class SmallPhoneTests: RymeUITestCase {
    private let phrase = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor"

    func testASeedPhraseIsNeverTypedBlind() {
        launch("new")
        tap("restore")
        see("phrase")
        putAwayTheKeyboardsTip()
        picture("start-words-empty")
        XCTAssertTrue(isInSight("word-1", over: "words-continue"))
        see("phrase").typeText("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river an")
        // The last row and the words it could be are over the button.
        XCTAssertTrue(isInSight("word-12", over: "words-continue"))
        XCTAssertTrue(isInSight("hint-anchor", over: "words-continue"))
        picture("start-words-typing")
        self["phrase"].typeText("kor")
        tap("words-continue")
        see("phrase-note")
        picture("start-words-wrong")
        XCTAssertTrue(isInSight("phrase-note", over: "words-continue"))
        XCTAssertTrue(isInSight("word-12", over: "words-continue"))
    }

    func testAPhraseOfAnotherAppIsNamed() {
        launch("new")
        tap("restore")
        see("phrase").typeText(String(repeating: "abandon ", count: 23) + "art")
        picture("start-words-24")
        XCTAssertFalse(self["words-continue"].isEnabled)
        XCTAssertEqual(self["word-12"].value as? String, "abandon")
        XCTAssertTrue(isInSight("phrase-note", over: "words-continue"))
    }

    func testAPhraseCanBePasted() {
        UIPasteboard.general.string = phrase.replacingOccurrences(of: "anchor", with: "ankor")
        launch("new")
        tap("restore")
        see("phrase")
        putAwayTheKeyboardsTip()
        tapPaste()
        XCTAssertTrue(self["word-12"].wait(for: \.exists, toEqual: true, timeout: 5))
        picture("start-words-pasted-wrong")
        XCTAssertTrue(isInSight("phrase-note", over: "words-continue"))
        UIPasteboard.general.string = phrase
        tapPaste()
        expectEnabled("words-continue")
        picture("start-words-pasted")
        tap("words-continue")
        see("password")
        picture("start-password")
        XCTAssertTrue(isInSight("password-note", over: "continue"))
        type("long enough", into: "password")
        self["password-again"].tap()
        self["password-again"].typeText("long enouhg")
        picture("start-password-wrong")
        XCTAssertTrue(isInSight("password-note", over: "continue"))
        XCTAssertTrue(isInSight("password-again", over: "continue"))
    }
}

/// What has to be known before money comes in or goes out.
final class SmallPhoneMoneyTests: RymeUITestCase {
    func testReceiveSaysItAllOverTheButton() {
        launch("full", extra: ["-show", "receive"])
        tap("choice-usdc")
        see("network-base")
        picture("receive-networks")
        see("network-hint")
        tap("network-base")
        see("deposit-rules")
        picture("receive-usdc")
        XCTAssertTrue(self["deposit-rules"].label.contains("2 USDC"))
        XCTAssertTrue(isInSight("deposit-rules", over: "copy"))
        XCTAssertTrue(isInSight("deposit-address", over: "copy"))
    }

    func testACoinThatStaysInSaysSoFirst() {
        launch("full", extra: ["-show", "receive"])
        see("choice-usdc")
        scroll(to: "choice-xrp")
        tap("choice-xrp")
        see("deposit-stays")
        picture("receive-xrp")
        XCTAssertTrue(isInSight("deposit-stays", over: "copy"))
    }

    func testReceiveIsNeverBlank() {
        launch("loading", extra: ["-show", "receive"])
        see("choice-btc")
        picture("receive-loading")
        launch("offline-cold", extra: ["-show", "receive"])
        see("choice-btc")
    }

    func testMoneyThatHasComeAsksForTheBackup() {
        launch("arrived", extra: ["-show", "receive", "-wordsAreChecked", "NO"])
        tap("choice-usdc")
        tap("network-base")
        see("receive-backup", 30)
        picture("receive-backup")
        scroll(to: "receive-backup", over: 150)
        tap("receive-backup")
        picture("receive-backup-open", after: 1.5)
        see("show-words")
    }

    func testReceiveInLargeLetters() {
        launch("full", extra: ["-show", "receive", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"])
        tap("choice-usdc")
        tap("network-base")
        see("deposit-rules")
        picture("receive-xl")
    }
}

/// Problems with a way out, and what goes with an amount.
final class SmallPhoneProblemTests: RymeUITestCase {
    func testAnAddressForAnotherCoinLeadsToThatCoin() {
        UIPasteboard.general.string = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
        launch("full", extra: ["-show", "send"])
        tapPaste()
        picture("send-pasted", after: 1.5)
        see("other-coin")
        picture("send-other-coin")
        tap("other-coin")
        tap("choice-sol")
        expect("network-chosen", says: "Solana")
        tap("amount")
        self["amount"].typeText("1.5")
        picture("send-typing")
        XCTAssertTrue(isInSight("amount-note", over: "review"))
    }

    func testDetailsNeverCoverTheTitle() {
        launch("full")
        openSwap()
        tap("max")
        expectEnabled("approve")
        tap("details")
        app.swipeUp()
        picture("swap-details-scrolled")
    }

    func testAllOfItAndStillTooSmall() {
        launch("costly")
        openSwap()
        tap("max")
        see("receive-first")
        picture("swap-costly-max")
    }

    func testStuckMoneyHasSomebodyToAsk() {
        launch("held")
        openSwap()
        tap("max")
        expectEnabled("approve")
        tap("approve")
        see("contact-support", 10)
        picture("held-swap", after: 1.5)
        tap("contact-support")
        picture("held-swap-copied")
    }

    func testSupportInSettings() {
        launch("full", extra: ["-show", "settings"])
        tap("settings-support")
        picture("settings-support")
    }

    func testSwapInLargeLetters() {
        launch("full", extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"])
        openSwap()
        tap("max")
        picture("swap-xl", after: 2)
    }

    func testActivityTitles() {
        launch("full")
        tap("tab-activity")
        picture("activity", after: 1.5)
    }
}

final class SmallPhoneTabTests: RymeUITestCase {
    func testPointsCanBeClaimedWithoutAScroll() {
        launch("full", extra: ["-show", "points"])
        see("claim")
        picture("points")
        XCTAssertTrue(isInSight("claim", over: "tab-wallet"))
        launch("empty", extra: ["-show", "points", "-points", "new"])
        see("nothing-to-claim")
        picture("points-new")
        XCTAssertTrue(isInSight("nothing-to-claim", over: "tab-wallet"))
    }

    func testATaskNotBegunLeadsToDoingIt() {
        launch("full", extra: ["-show", "points"])
        see("claim")
        scroll(to: "task-send", over: 200)
        tap("task-send")
        XCTAssertLessThan(see("task-sheet-go").frame.minY, see("task-sheet-check").frame.minY)
        picture("points-task")
    }

    func testTheYesIsInSight() {
        launch("full", extra: ["-show", "agent", "-ask-first"])
        see("agent-consent")
        picture("agent-consent", after: 1.2)
        XCTAssertTrue(isInSight("agent-agree", over: "tab-wallet"))
        tap("agent-agree")
        see("composer")
        picture("agent-start", after: 1)
    }

    func testCardsAreFreeToTap() {
        for (words, name) in [("receive btc", "agent-receive"), ("chart", "agent-chart"), ("swap", "agent-swap"), ("limit", "agent-limit")] {
            launch("full", extra: ["-show", "agent", "-fast", "-say", words])
            Thread.sleep(forTimeInterval: 6)
            picture(name)
        }
        XCTAssertFalse(self["retry"].exists, "Another try would bring the same line")
    }

    func testHeldCardAndMisfit() {
        launch("full", extra: ["-show", "agent", "-fast", "-say", "misfit"])
        see("card-other-coin", 12)
        picture("agent-misfit")
    }
}
