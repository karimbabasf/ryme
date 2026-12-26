import XCTest

final class WalletFlowTests: RymeUITestCase {
    private func shoot(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "flow-\(name).png"))
    }

    func testCreateWallet() {
        launch("new")
        tap("create")
        tap("how-continue")
        XCTAssertFalse(see("continue").isEnabled)
        choosePassword()
        tap("continue")
        XCTAssertFalse(see("understand").isEnabled)
        tap("tick")
        tap("understand")
        skipGuide()
        expect("total", says: "$0.00")
        see("coin-btc")
    }

    func testRestoreSaysWhichWordIsWrong() {
        launch("new")
        tap("restore")
        type("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river ankor", into: "phrase")
        tap("words-continue")
        // On this page, before a password is asked for, and with the field on the word.
        expect("phrase-note", says: "ankor")
        XCTAssertFalse(self["password"].exists)
        XCTAssertFalse(self["words-continue"].isEnabled)
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5) + "anchor")
        tap("words-continue")
        choosePassword()
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        expect("total", says: "$13,319")
    }

    func testFaceIDRefusedThenPasswordOpensTheWallet() {
        launch("face-refused", open: false)
        expect("approve-note", says: "still locked")
        type("wrong one", into: "password")
        tap("approve-password")
        expect("approve-note", says: "not right")
        type("plain sample", into: "password")
        tap("approve-password")
        see("total")
    }

    func testTheUsualCoinsAreAlwaysThere() {
        launch("empty")
        for coin in ["btc", "eth", "sol", "usdc", "usdt", "near"] { see("coin-\(coin)") }
        XCTAssertFalse(self["coin-doge"].exists)
        launch("full")
        XCTAssertTrue(see("coin-usdt").exists, "Held by nobody here, and still in the list")
    }

    /// Nothing in the wallet, and still no closed doors.
    func testSendAndReceiveOpenWithNothingInThem() {
        launch("empty")
        see("first-run")
        app.buttons["Send"].tap()
        expect("amount-note", says: "You have no BTC yet")
        XCTAssertFalse(self["max"].isEnabled)
        type("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU\n", into: "address")
        tap("choice-chosen")
        tap("choice-sol")
        expect("network-chosen", says: "Solana")
        type("2", into: "amount")
        XCTAssertFalse(self["review"].exists, "There is nothing to send")
        tap("receive-first")
        see("deposit-life")
        expect("choice-chosen", says: "SOL")
        tap("close")
        tap("coin-eth")
        see("coin-receive")
        tap("coin-send")
        expect("amount-note", says: "You have no ETH yet")
        tap("close")
        see("coin-receive")
        // A wallet with money, and a coin that is not in it.
        launch("full")
        tap("coin-usdt")
        tap("coin-send")
        expect("amount-note", says: "You have no USDT yet")
        tap("choice-chosen")
        see("choice-btc")
    }

    /// Three buttons on every coin. With none of it, Swap is the way to get it.
    func testSwapOpensForACoinNobodyHolds() {
        launch("empty")
        tap("coin-usdc")
        XCTAssertTrue(see("coin-send").exists && self["coin-receive"].exists && self["coin-swap"].exists)
        tap("coin-swap")
        expect("pay-note", says: "You have 0 USDC")
        XCTAssertFalse(self["max"].isEnabled)
        tap("receive-first")
        see("choice-chosen")
        tap("close")
        see("receive-first")
        tap("close")
        see("coin-usdc")
        launch("full")
        tap("coin-usdt")
        tap("coin-swap")
        expect("swap-into", says: "Tether")
        expect("pay-note", says: "BTC")
        tap("max")
        expectEnabled("approve")
        tap("approve")
        expect("outcome", says: "Done")
        tap("swap-done")
        expect("coin-usdt", says: "you own")
    }

    /// Whatever coin is open, Swap is about that one.
    func testSwapIsAboutTheCoinThatIsOpen() {
        for coin in ["btc", "eth", "sol", "usdc", "usdt", "near"] {
            launch("empty")
            tap("coin-\(coin)")
            tap("coin-swap")
            expect("pay-note", says: "You have 0 \(coin.uppercased())", 3)
        }
    }

    func testOpenACoinAndReadTheChart() {
        launch("full")
        tap("coin-eth")
        let chart = see("chart")
        XCTAssertTrue(see("coin-send").exists && self["coin-receive"].exists && self["coin-swap"].exists)
        tap("range-1W")
        chart.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: chart.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)))
        tap("coin-eth")
        XCTAssertTrue(self["chart"].waitForNonExistence(timeout: 3))
    }

    func testActivityTradesPlacesWithTheChart() {
        launch("full")
        tap("coin-btc")
        see("chart")
        tap("view-activity")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'USDC to BTC'")).firstMatch.waitForExistence(timeout: 3))
        XCTAssertFalse(self["chart"].exists)
        // The same row as in the Activity tab, so it opens the same popup.
        tap("activity-row")
        expect("popup-amount", says: "BTC")
        tap("popup-close")
        tap("view-activity")
        see("chart")
    }

    func testFindACoinToSwapInto() {
        launch("full")
        tap("coin-btc")
        tap("coin-swap")
        tap("swap-into")
        type("doge", into: "search")
        XCTAssertFalse(self["coin-eth"].exists)
        tap("coin-doge")
        tap("max")
        expectEnabled("approve")
        tap("details")
        expect("minimum", says: "DOGE")
    }

    func testPasswordsHaveToMatch() {
        launch("new")
        tap("create")
        tap("how-continue")
        type("long enough", into: "password")
        type("long enougj", into: "password-again")
        expect("password-note", says: "not the same")
        XCTAssertFalse(self["continue"].isEnabled)
    }

    func testAnEasyPasswordIsRefused() {
        launch("new")
        tap("create")
        tap("how-continue")
        type("Password123!", into: "password")
        expect("password-note", says: "too easy to guess")
        type("Password123!", into: "password-again")
        XCTAssertFalse(self["continue"].isEnabled)
    }

    func testBackupWithFaceIDAndTheCheck() {
        // Logging out takes the mark of an earlier test away.
        launch("empty", extra: ["-wordsAreChecked", "YES"])
        app.buttons["Settings"].tap()
        tap("settings-log-out")
        tap("log-out")
        see("create")
        launch("full")
        openSettings("backup")
        tap("show-words")
        see("words")
        tap("words-written")
        let number = Int(see("question").label.filter(\.isNumber))!
        let right = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor".split(separator: " ")[number - 1]
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pick-' AND identifier != %@", "pick-\(right)")).firstMatch.tap()
        expect("backup-wrong", says: "not word \(number)")
        tap("words-again")
        tap("words-written")
        answerTheCheck()
        see("backup-done")
        tap("backup-leave")
        expect("settings-backup", says: "on paper")
        // From now on one question is enough.
        tap("settings-log-out")
        expect("log-out-title", says: "Log out?")
        tap("log-out")
        see("create")
        launch("full")
        app.buttons["Settings"].tap()
        expect("settings-backup", says: "Not backed up yet")
    }

    func testLoggingOutWithoutABackupAsksThreeTimes() {
        launch("full", extra: ["-wordsAreChecked", "NO"])
        app.buttons["Settings"].tap()
        tap("settings-log-out")
        expect("log-out-title", says: "Back up your seed phrase first")
        tap("log-out-anyway")
        expect("log-out-title", says: "You'd lose $13,319")
        tap("log-out-sure")
        expect("log-out-title", says: "Last chance")
        self["log-out-hold"].tap()
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(self["log-out-hold"].exists, "A tap is not enough")
        self["log-out-hold"].press(forDuration: 2.6)
        // Face ID asks by itself now, and then it is done.
        see("create")
        XCTAssertFalse(self["total"].exists)
        // And the app is as good as new.
        tap("restore")
        type("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor", into: "phrase")
        tap("words-continue")
        choosePassword()
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        expect("total", says: "$13,319")
    }

    func testTheWayOutLeadsToTheBackup() {
        launch("full", extra: ["-wordsAreChecked", "NO"])
        app.buttons["Settings"].tap()
        tap("settings-log-out")
        tap("log-out-save")
        see("show-words")
        tap("back")
        tap("settings-log-out")
        tap("log-out-anyway")
        tap("log-out-stay")
        see("settings-backup")
        tap("close")
        expect("total", says: "$13,319")
    }

    /// Without its seed phrase nobody gets in. They can take the wallet off the phone and start with another one, after a hold.
    func testLockedOutStartsOver() {
        launch("face-refused", open: false, extra: ["-wordsAreChecked", "NO"])
        see("approve-note")
        tap("forgot-password")
        tap("locked-out-phrase")
        // Good words, of some other wallet.
        see("phrase").typeText(String(repeating: "abandon ", count: 11) + "about ")
        tap("words-continue")
        expect("phrase-note", says: "for another wallet")
        XCTAssertFalse(self["words-continue"].isEnabled)
        tap("back")
        tap("locked-out")
        tap("locked-out-other")
        expect("locked-out-text", says: "never saved")
        tap("locked-out-keep")
        tap("locked-out")
        tap("locked-out-other")
        self["locked-out-hold"].press(forDuration: 3)
        see("create")
    }

    /// No face, no password: the words and a new password, with the wallet still there.
    func testLockedOutComesBackWithTheWords() {
        launch("face-refused", open: false, extra: ["-wordsAreChecked", "NO"])
        see("approve-note")
        tap("forgot-password")
        tap("locked-out-phrase")
        see("phrase").typeText("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor ")
        tap("words-continue")
        choosePassword("a brand new one")
        tap("continue")
        expect("total", says: "$13,319")
    }

    func testLogOutAsksForTheFaceOrThePassword() {
        launch("face-refused", extra: ["-wordsAreChecked", "YES"])
        app.buttons["Settings"].tap()
        tap("settings-log-out")
        tap("log-out")
        expect("approve-note", says: "still logged in")
        type("wrong one", into: "password")
        tap("approve-password")
        expect("approve-note", says: "not right")
        type("plain sample", into: "password")
        tap("approve-password")
        see("create")
    }

    /// It stays locked in front of the same face, until somebody taps.
    func testLockNow() {
        launch("full")
        app.buttons["Settings"].tap()
        scroll(to: "settings-lock", over: 140)
        tap("settings-lock")
        see("locked-out")
        Thread.sleep(forTimeInterval: 2)
        XCTAssertFalse(self["total"].exists)
        tap("approve")
        expect("total", says: "$13,319")
    }

    /// The button between the cards puts the coin that comes in on the paying side.
    func testTheCoinsTradePlaces() {
        launch("full")
        openSwap()
        shoot("swap-before-flip")
        tap("swap-flip")
        Thread.sleep(forTimeInterval: 0.8)
        shoot("swap-after-flip")
        tap("swap-flip")
        expectEnabled("swap-flip")
    }

    func testSwap() {
        launch("full")
        openSwap()
        tap("max")
        expectEnabled("approve")
        tap("details")
        expect("minimum", says: "ETH")
        tap("approve")
        expect("outcome", says: "Done")
        tap("swap-done")
        XCTAssertTrue(see("coin-btc").waitForExistence(timeout: 5))
        XCTAssertFalse(self["coin-btc"].label.contains("you own"), "All the Bitcoin was swapped. Its row stays, with nothing in it")
    }

    func testSwapNeverSaysFailed() {
        launch("checking", extra: ["-late"])
        startSwap()
        tap("approve")
        expect("outcome", says: "Checking")
        launch("refunded")
        startSwap()
        tap("approve")
        expect("outcome", says: "Refunded")
    }

    func testSwapLimits() {
        launch("full")
        openSwap()
        type("9", into: "amount")
        expect("pay-note", says: "You only have")
        XCTAssertFalse(self["approve"].isEnabled)
        self["amount"].typeText(XCUIKeyboardKey.delete.rawValue + "0.00001")
        expect("pay-note", says: "Smallest is")
        XCTAssertFalse(self["approve"].isEnabled)
    }

    func testExpiredPriceAsksForANewOne() {
        launch("expired")
        startSwap()
        tap("approve")
        expect("get-note", says: "Your money has not moved")
        tap("swap-retry")
        expectEnabled("approve")
        tap("approve")
        expect("outcome", says: "Done")
    }

    func testSend() {
        launch("full")
        tap("coin-sol")
        tap("coin-send")
        type("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU\n", into: "address")
        expect("network-chosen", says: "Solana")
        type("2", into: "amount")
        tap("review")
        expect("review-amount", says: "2 SOL")
        tap("approve")
        expect("outcome", says: "Done")
        tap("send-done")
        expect("coin-sol", says: "6.412 SOL")
    }

    func testSendNarrowsTheNetworkAndRefusesTheWrongOne() {
        launch("full")
        tap("coin-btc")
        tap("coin-send")
        type("0x52908400098527886E0F7030069857D2E4169EE7", into: "address")
        expect("address-note", says: "Bitcoin can't go to this address")
        see("other-coin")
        XCTAssertFalse(self["review"].exists)
        tap("choice-chosen")
        tap("choice-usdc")
        tap("network-base")
        expect("network-chosen", says: "Base")
        XCTAssertFalse(self["network-sol"].exists)
    }

    func testPasteReadsTheAddressOutOfAPaymentLink() {
        UIPasteboard.general.string = "solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU?amount=1"
        launch("full")
        tap("coin-sol")
        tap("coin-send")
        app.buttons["Paste"].tap()
        expect("network-chosen", says: "Solana")
        expect("address", says: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")
    }

    func testReceive() {
        launch("full")
        tap("coin-usdc")
        tap("coin-receive")
        tap("network-base")
        expect("deposit-life", says: "Works once, until ")
        tap("copy")
    }

    func testReceiveNearAndBringItIn() {
        launch("full")
        tap("coin-near")
        tap("coin-receive")
        expect("deposit-life", says: "Your own address")
        tap("approve")
        expect("bring-note", says: "in your balance", 8)
        tap("close")
        expect("coin-near", says: "124.7 NEAR")
    }

    /// The password alone is not enough to see the words.
    func testBackupNeedsTheFace() {
        launch("face-refused")
        app.buttons["Settings"].tap()
        tap("settings-backup")
        tap("show-words")
        expect("approve-trouble", says: "still hidden")
        XCTAssertFalse(self["password"].exists)
        XCTAssertFalse(self["words"].exists)
    }

    func testTheWordsChangeThePasswordWhenTheFaceSaysNo() {
        launch("face-refused")
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("a brand new one", into: "password")
        tap("approve")
        expect("approve-trouble", says: "old password still works")
        XCTAssertFalse(self["approve-password"].exists)
        tap("use-words")
        let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor"
        see("phrase").typeText(words.replacingOccurrences(of: "anchor", with: "gentle") + " ")
        tap("words-continue")
        expect("phrase-note", says: "wrong or out of order")
        tap("word-12")
        self["phrase"].typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6) + "anchor")
        tap("words-continue")
        see("password-changed")
    }

    func testWordsAreCoveredWhileTheScreenIsRecorded() {
        launch("full", extra: ["-captured"])
        app.buttons["Settings"].tap()
        tap("settings-backup")
        tap("show-words")
        see("covered")
        XCTAssertFalse(self["words"].exists)
    }

    func testChangePassword() {
        launch("full")
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("a brand new one", into: "password")
        tap("approve")
        see("password-changed")
    }

    private func startSwap() {
        openSwap()
        tap("max")
        expectEnabled("approve")
    }
}
