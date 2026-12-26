import XCTest

/// The send card under a finger: each part that can be missing, filled in by hand, and what it says before anybody can approve it.
/// With `TEST_RUNNER_SHOTS` set it takes pictures on the way.
final class SendCardTests: RymeUITestCase {
    private static let home = "0x52908400098527886E0F7030069857D2E4169EE7", new = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"

    private func shoot(_ name: String, after seconds: Double = 0.6) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: seconds)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "card-\(name).png"))
    }

    private func say(_ words: String, _ extra: String..., scenario: String = "full") { launch(scenario, extra: ["-say", words, "-fast", "-paid"] + extra) }

    /// Not to be approved, and the button says what is next. What has to be typed it opens itself.
    private func waits(for title: String, file: StaticString = #filePath, line: UInt = #line) {
        let next = app.buttons.matching(NSPredicate(format: "identifier IN {'card-next', 'card-approve'} AND label CONTAINS %@", title)).firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 6), "No button says \"\(title)\"", file: file, line: line)
        XCTAssertFalse(self["card-approve"].exists && self["card-approve"].isEnabled, "It can be approved without it", file: file, line: line)
    }

    private func approve(file: StaticString = #filePath, line: UInt = #line) {
        expectEnabled("card-approve", 10, file: file, line: line)
        tap("card-approve")
        expect("move-progress", says: "Arrived at", 10, file: file, line: line)
    }

    func testTheCoinIsPicked() {
        say("send without coin")
        waits(for: "Pick a coin")
        shoot("01-no-coin")
        expect("card-address", says: Self.home)
        tap("card-coin-usdc")
        expect("amount", says: "25")
        shoot("02-coin-picked")
        XCTAssertFalse(self["card-final"].exists, "It has sent there before")
        // Another coin is another amount.
        tap("card-coin")
        waits(for: "Pick a coin")
        shoot("03-coins-open")
        tap("card-coin-eth")
        waits(for: "Enter an amount")
        type("0.1", into: "amount")
        shoot("04-typing-an-amount")
        tap("amount-done")
        approve()
        shoot("05-done")
    }

    func testTheAmountIsTyped() {
        say("send without amount")
        waits(for: "Enter an amount")
        shoot("10-no-amount")
        tap("card-next")
        XCTAssertTrue(self["amount-done"].waitForExistence(timeout: 3), "The button doesn't open the amount")
        self["amount"].typeText("5000")
        waits(for: "Not enough USDC")
        tap("amount-done")
        shoot("11-too-much")
        self["amount"].tap()
        self["amount"].typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5) + "30")
        tap("amount-done")
        approve()
    }

    /// Tapped from the ones that are known, or typed. One that this phone has never sent to says so before it can be approved.
    func testWhoGetsItIsFilledIn() {
        say("send without address")
        waits(for: "Add an address")
        expect("card-network", says: "Base")
        shoot("20-no-address")
        tap("card-offer-0x5290")
        expect("card-address", says: Self.home)
        expect("card-network", says: "Base")
        XCTAssertFalse(self["card-final"].exists)
        expectEnabled("card-approve", 10)
        shoot("21-address-tapped")

        tap("card-clear")
        waits(for: "Add an address")
        tap("card-next")
        XCTAssertTrue(self["amount-done"].waitForExistence(timeout: 3), "The button doesn't open the address")
        self["card-to"].typeText("0x5aAe")
        expect("card-address-note", says: "does not know that kind of address")
        waits(for: "Check the address")
        shoot("22-typing-an-address")
        XCTAssertFalse(self["composer"].isHittable, "Two fields for one keyboard")
        XCTAssertTrue(self["card-approve"].isHittable, "The keyboard covers the card")
        self["card-to"].typeText(String(Self.new.dropFirst(6)) + "\n")
        expect("card-address", says: Self.new)
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        expect("card-final", says: "First time sending here")
        XCTAssertTrue(self["card-final"].isHittable, "It isn't in plain sight")
        expectEnabled("card-approve", 10)
        shoot("23-a-new-address")
        approve()
    }

    /// The one that was used before is marked, and nobody picks it for them.
    func testTheNetworkIsPicked() {
        say("send without network")
        waits(for: "Pick a network")
        XCTAssertTrue(self["card-network-base"].label.contains("Used before"), self["card-network-base"].label)
        XCTAssertFalse(self["card-network-arb"].label.contains("before"))
        shoot("30-no-network")
        tap("card-network-arb")
        expect("card-network", says: "Arbitrum")
        expectEnabled("card-approve", 10)
        shoot("31-network-picked")
        tap("card-network")
        waits(for: "Pick a network")
        shoot("32-networks-open")
        tap("card-network-base")
        expect("card-network", says: "Base")
        approve()
    }

    func testNothingIsThereYet() {
        say("send without anything")
        waits(for: "Pick a coin")
        shoot("40-nothing")
        tap("card-more-coins")
        tap("card-coin-near")
        waits(for: "Enter an amount")
        // The four biggest come first each time.
        tap("card-coin")
        tap("card-more-coins")
        tap("card-coin-usdc")
        type("25", into: "amount")
        tap("amount-done")
        waits(for: "Add an address")
        shoot("41-coin-and-amount")
        tap("card-offer-0xfB69")
        waits(for: "Pick a network")
        tap("card-network-arb")
        approve()
    }

    /// Nothing to send is said, and what would help is the button.
    func testNothingToSend() {
        say("send without coin", scenario: "empty")
        expect("card-no-coins", says: "You have no coins to send yet.")
        XCTAssertFalse(self["card-approve"].exists)
        shoot("45-empty-wallet")
        tap("card-receive")
        see("choice-btc")
    }

    /// An address the coin can't go to is no dead end: the card says what is wrong, and both can be changed.
    func testACoinThatCantGoThere() {
        say("misfit")
        expect("card-address-note", says: "Bitcoin can't go to this address. It is on the Solana network, so pick another coin.")
        XCTAssertFalse(self["card-approve"].exists)
        shoot("50-cant-go-there")
        tap("card-other-coin")
        XCTAssertFalse(self["card-coin-btc"].exists, "It offers a coin that can't go there")
        tap("card-coin-sol")
        waits(for: "Enter an amount")
        expect("card-network", says: "Solana")
        type("1", into: "amount")
        tap("amount-done")
        approve()
    }

    /// One they said no to, and one a newer card closed, both before everything was filled in.
    func testClosedBeforeItWasWhole() {
        say("send without coin")
        tap("card-no")
        expect("card-declined", says: "Okay, left as it is.")
        shoot("60-declined-without-a-coin")
        say("send without anything")
        waits(for: "Pick a coin")
        type("make it 2", into: "composer")
        tap("chat-send")
        XCTAssertTrue(self["card-replaced"].waitForExistence(timeout: 8))
        see("retry", 10)
        app.swipeDown(velocity: .slow)
        shoot("61-replaced-without-a-coin", after: 1.5)
    }

    func testTwoPaymentsAndAPriceThatRanOut() {
        say("send", scenario: "two-payments")
        expectEnabled("card-approve", 10)
        expect("card-final", says: "First time sending here")
        tap("card-more")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'It goes as 2 payments'")).firstMatch.waitForExistence(timeout: 3))
        shoot("70-two-payments")
        say("send", "-short-prices")
        XCTAssertTrue(self["card-renew"].waitForExistence(timeout: 20), "It never says that its price is old")
        shoot("71-old-price")
        tap("card-renew")
        XCTAssertTrue(self["card-renew"].waitForNonExistence(timeout: 5))
    }

    /// A swap that came without the coin to get, or without its amount.
    func testASwapThatIsNotWhole() {
        say("swap without coin")
        waits(for: "Pick a coin")
        shoot("80-swap-no-coin")
        tap("card-coin-eth")
        expectEnabled("card-approve", 10)
        tap("card-coin")
        tap("card-coin-sol")
        expect("card-get", says: "SOL")
        expectEnabled("card-approve", 10)
        shoot("81-swap-coin-picked")
        tap("card-approve")
        expect("move-progress", says: "In your balance")
        say("swap without amount")
        waits(for: "Enter an amount")
        shoot("82-swap-no-amount")
        type("50", into: "amount")
        tap("amount-done")
        expectEnabled("card-approve", 10)
    }

    /// Every state once more in the largest text. Nothing is cut off, and what has to be read before approving can be.
    func testInLargeText() {
        for words in ["send", "send without coin", "send without address", "send without network", "send without anything", "swap without coin"] {
            say(words, "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL")
            see("card-no", 10)
            shoot("90-\(words.replacingOccurrences(of: " ", with: "-"))-top")
            // Also what lies under the message field counts as hittable, so this goes by where it is.
            func isClear() -> Bool { (self["card-next"].exists ? self["card-next"] : self["card-approve"]).frame.maxY < self["composer"].frame.minY }
            for _ in 0..<8 where !isClear() { app.swipeUp(velocity: .slow) }
            XCTAssertTrue(isClear(), "\(words): the button can't be reached")
            shoot("91-\(words.replacingOccurrences(of: " ", with: "-"))-end")
        }
    }
}
