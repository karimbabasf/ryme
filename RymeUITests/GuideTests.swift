import XCTest

/// The guide through the app, and the language on the first page.
final class GuideTests: RymeUITestCase {
    private func makeWallet() {
        launch("new", open: false, extra: ["-fast"])
        tap("create")
        tap("how-continue")
        choosePassword()
        tap("continue")
        tap("tick")
        tap("understand")
    }

    private func isAt(_ title: String, file: StaticString = #filePath, line: UInt = #line) {
        expect("guide-title", says: title, file: file, line: line)
    }

    func testComesWithANewWalletAndEndsOnTheBackup() {
        makeWallet()
        isAt("Receive")
        // Nothing under it can be pressed, also not the button in the ring: that tap goes on to the next stop.
        self["home-receive"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        isAt("Send")
        tap("guide-next")
        isAt("Swap")
        // It opens what it speaks about.
        see("chart")
        picture("guide-swap", after: 1)
        tap("guide-next")
        isAt("How a swap works")
        see("get")
        picture("guide-swapping", after: 1)
        tap("guide-next")
        isAt("Your other pages")
        tap("guide-next")
        isAt("Your seed phrase")
        expect("guide-text", says: "Your seed phrase is 12 words that open this wallet on any phone.")
        tap("guide-back-up")
        see("show-words")
    }

    func testSkipEndsItAndHomeIsHomeAgain() {
        launch("empty", extra: ["-fast", "-guide", "3"])
        expect("guide-title", says: "Swap", 8)
        tap("guide-skip")
        XCTAssertTrue(self["guide-title"].waitForNonExistence(timeout: 5))
        expect("total", says: "$0.00")
        tap("home-receive")
        XCTAssertTrue(app.staticTexts["Receive"].waitForExistence(timeout: 5))
    }

    func testStartsAgainFromSettings() {
        launch("full", extra: ["-fast", "-wordsAreChecked", "YES"])
        see("coin-btc")
        XCTAssertFalse(self["guide-title"].waitForExistence(timeout: 2), "A wallet from before it finds it in Settings")
        app.swipeUp()
        openSettings("guide")
        isAt("Receive")
        for title in ["Send", "Swap", "How a swap works", "Your other pages", "Your seed phrase"] {
            tap("guide-next")
            isAt(title)
        }
        XCTAssertFalse(self["guide-back-up"].exists, "This one is on paper already")
        tap("guide-done")
        see("total")
    }

    /// Before there is a wallet, and it stays after a start. English again at the end, for the tests that come after.
    func testTheLanguageIsATapAway() {
        launch("new", open: false)
        expect("language", says: "English")
        tap("language")
        scroll(to: "language-de")
        tap("language-de")
        expect("create", says: "Wallet erstellen")
        picture("language-de", after: 1)
        tap("create")
        tap("how-continue")
        expect("password-note", says: "Mindestens")
        launch("full")
        expect("home-receive", says: "Empfangen")
        self["home-settings"].tap()
        tap("settings-language")
        picture("language-list", after: 1)
        tap("language-en")
        XCTAssertTrue(app.staticTexts["Language"].waitForExistence(timeout: 5), "It stays on its page")
        tap("back")
        expect("settings-password", says: "Change password")
        launch("full")
        expect("home-receive", says: "Receive")
    }
}
