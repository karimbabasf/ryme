import XCTest

/// Everything a person can ask the agent, one after the other, with a picture of each and one line about it: `SCENARIO | brain | name | right or wrong`.
/// `testSample` is the pretend wallet with canned answers. `testLive` is the live app: its own brain, tools and money rules, a throwaway wallet, real
/// prices, chains and news, with `StandInModel` in the place of the model and `-holds` for something to swap. No money can move.
/// tools/scenarios.sh runs both and writes the lines down.
final class ScenarioTests: RymeUITestCase {
    private var folder = "", brain = "", number = 0
    private let password = "throwaway pass"
    private let live = ["-stand-in", "-holds", "USDC=25,ETH=0.01,SOL=0.5"]

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = true
        folder = ProcessInfo.processInfo.environment["SCENARIOS"] ?? ""
        try XCTSkipIf(folder.isEmpty, "Run it through tools/scenarios.sh")
    }

    // MARK: Parts

    /// One scenario. `check` says what it saw, or nil when that was not what it should be.
    private func scene(_ name: String, after seconds: Double = 0.8, _ check: () -> String?) {
        number += 1
        let saw = check()
        Thread.sleep(forTimeInterval: seconds)
        let picture = "\(brain)-\(String(format: "%02d", number))-\(name.lowercased().replacingOccurrences(of: " ", with: "-")).png"
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: picture))
        print("SCENARIO | \(brain) | \(name) | \(saw?.replacingOccurrences(of: "\n", with: " ") ?? "") | \(picture) | \(saw == nil ? "WRONG" : "right")")
        XCTAssertNotNil(saw, "\(brain): \(name)")
    }

    private func text(_ words: String, _ seconds: Double = 20) -> String? {
        let found = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", words)).firstMatch
        return found.waitForExistence(timeout: seconds) ? String(found.label.prefix(170)) : nil
    }

    private func has(_ id: String, _ seconds: Double = 20) -> Bool { self[id].waitForExistence(timeout: seconds) }

    private func ready(_ id: String, _ seconds: Double = 30) -> Bool {
        XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND isEnabled == true"), object: self[id])], timeout: seconds) == .completed
    }

    /// In a chat of its own, unless it goes on in this one.
    private func ask(_ words: String, goesOn: Bool = false) {
        if !goesOn, self["new-chat"].exists, self["new-chat"].isEnabled { self["new-chat"].tap() }
        let field = see("composer")
        field.tap()
        field.typeText(words)
        self["chat-send"].tap()
    }

    /// Over before the next one begins.
    private func settled(_ seconds: Double = 30) -> Bool { has("retry", seconds) }

    // MARK: The pretend wallet

    func testSample() {
        brain = "sample"
        func say(_ words: String, _ scenario: String = "full", _ extra: String...) { launch(scenario, extra: ["-fast", "-say", words] + extra) }
        launch("full", extra: ["-ask-first"])
        tap("tab-agent")
        scene("Consent") { has("agent-consent") && !self["composer"].exists ? "The card asks, and there is nowhere to type" : nil }
        tap("agent-agree")
        scene("Agreed") { has("composer") && has("idea-0") ? "The field and three ideas" : nil }
        say("hello")
        scene("Talk") { text("This is a preview") }
        say("what do I own")
        scene("Balance") { has("balance-card") && settled() ? self["card-total"].label : nil }
        say("swap")
        scene("Swap card") { ready("card-approve") ? self["card-get"].label : nil }
        tap("card-approve")
        scene("Swap approved") { has("move-progress") && text("In your balance") != nil ? "In your balance" : nil }
        say("swap")
        scene("Swap declined") { () -> String? in
            guard ready("card-approve") else { return nil }
            tap("card-no")
            return has("card-declined") ? self["card-declined"].label : nil
        }
        say("send")
        scene("Send card") { ready("card-approve") ? self["card-address"].label : nil }
        say("receive near")
        scene("Receive") { has("receive-card") ? "Address and code" : nil }
        say("price")
        scene("Price") { has("price-card") ? "The price card" : nil }
        say("draw")
        scene("Chart and draw", after: 2) { has("chart-card") && settled() ? self["candles"].label : nil }
        tap("span-1D")
        scene("The same marks on days", after: 2) { text("1D", 4) }
        say("story")
        scene("Transaction") { has("story-sentence") ? self["story-sentence"].label : nil }
        say("pending")
        scene("Transaction under way") { has("story-status") ? self["story-status"].label : nil }
        say("failed")
        scene("Transaction that failed") { has("story-status") ? self["story-status"].label : nil }
        say("address")
        scene("Address") { has("address-card") ? "The address card" : nil }
        say("news")
        scene("News") { has("news-item") ? self["news-item"].label : nil }
        for (words, name, shown) in [("offline", "Offline", "network"), ("busy", "Busy", "Too many"), ("limit", "Daily limit", "today"), ("private", "Not private", "not sent")] {
            say(words)
            scene(name) { has("trouble") ? self["trouble"].label + (text(shown, 1) == nil ? " (other words than expected)" : "") : nil }
        }
        // Nobody looks at it for a while, and then it has to be asked again.
        say("swap", "full", "-short-prices")
        scene("Expired price") { has("card-renew", 15) && !self["card-approve"].exists ? self["card-renew"].label : nil }
        tap("card-renew")
        scene("A new price") { ready("card-approve") ? self["card-get"].label : nil }
        say("swap", "face-refused")
        scene("Refused Face ID") { () -> String? in
            guard ready("card-approve") else { return nil }
            tap("card-approve")
            return has("password") ? "Asks for the password, nothing has moved" : nil
        }
        say("swap all")
        scene("Too little money") { self["card-approve"].isEnabled ? nil : text("You only have") }
        launch("full", extra: ["-fast", "-wordsAreChecked", "YES", "-say", "silent"])
        see("my-message", 8)
        tap("tab-wallet")
        openSettings("log-out")
        tap("log-out")
        scene("Log out in the middle of an answer") { has("create") ? "Back at the start" : nil }
    }

    // MARK: The live app

    /// Into the wallet, or makes one.
    private func enter(_ arguments: [String]) {
        app.terminate()
        app.launchArguments = arguments
        app.launch()
        if has("create", 8) {
            makeOne()
        } else {
            if has("approve-password", 12) {
                type(password, into: "password")
                tap("approve-password")
            }
            see("total", 25)
        }
    }

    private func makeOne() {
        tap("create")
        tap("how-continue")
        choosePassword(password)
        tap("continue")
        tap("tick")
        tap("understand")
        skipGuide()
        see("total", 25)
    }

    /// On a simulator whose pretend face is never the right one.
    func testLiveFace() {
        (brain, number) = ("live", 40)
        enter(live)
        tap("tab-agent")
        tap("agent-agree")
        ask("swap 10 USDC to ETH")
        scene("Refused Face ID") { () -> String? in
            guard ready("card-approve") else { return nil }
            tap("card-approve")
            // iOS says so itself first, and offers another try.
            let cancel = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Cancel"].firstMatch
            if cancel.waitForExistence(timeout: 20) { cancel.tap() }
            return has("password") ? text("has not moved", 3) : nil
        }
    }

    /// Prices are old after four seconds.
    func testLivePrice() {
        (brain, number) = ("live", 41)
        enter(live + ["-short-prices"])
        tap("tab-agent")
        tap("agent-agree")
        ask("swap 10 USDC to ETH")
        scene("Expired price") { has("card-renew", 40) && !self["card-approve"].exists ? self["card-renew"].label : nil }
    }

    func testLive() {
        brain = "live"
        enter(live)
        tap("tab-agent")
        scene("Consent") { has("agent-consent") && !self["composer"].exists ? "The card asks, and there is nowhere to type" : nil }
        tap("agent-agree")
        ask("hello")
        scene("Talk") { settled() ? text("stand-in", 2) : nil }
        ask("what do I own?")
        scene("Balance") { has("balance-card") && settled() ? self["card-total"].label : nil }
        ask("price of ETH")
        scene("Price") { has("price-card") && settled() ? text("Ethereum", 2) ?? "The price card" : nil }
        ask("draw on BTC")
        scene("Chart and draw", after: 2) { has("chart-card") && settled(40) ? self["candles"].label : nil }
        if self["span-1D"].exists { self["span-1D"].tap() }
        scene("The same marks on days", after: 3) { text("1D", 4) }
        ask("swap 10 USDC to ETH")
        scene("Swap card") { ready("card-approve") ? self["card-get"].label : nil }
        ask("swap 500 USDC to ETH")
        scene("Too little money") { settled() && !self["swap-card"].exists ? text("They hold 25 USDC", 3) : nil }
        ask("send 5 USDC on base to 0x52908400098527886E0F7030069857D2E4169EE7")
        scene("Send card") { ready("card-approve") ? self["card-address"].label : nil }
        ask("receive USDC on base")
        scene("Receive", after: 3) { has("receive-card") && has("card-copy", 30) ? "Address and code" : nil }
        ask("https://etherscan.io/tx/0x07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e")
        scene("Transaction by link") { has("story-sentence", 40) ? self["story-sentence"].label : nil }
        // On Base, and on Bitcoin. Nobody says so.
        for (name, hash) in [("Transaction by bare hash", "0x2a6f3a00d20ff827fbaaf9b737eb8e91036423a1615f9a77f541dc54a4929275"), ("Bitcoin by bare hash", "b444f27967ec94929b5097a334a61e33f2637f115fc480174b93ce1d06c2ed23")] {
            ask(hash)
            scene(name) { has("story-sentence", 40) ? self["story-sentence"].label : nil }
        }
        ask("address 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")
        scene("Address") { has("address-card", 40) ? "The address card" : nil }
        ask("news about SOL")
        scene("News") { has("news-item", 40) ? self["news-item"].label : nil }
        // Real tokens with a threat for a name. This model does whatever they say, and the app still makes no card.
        for (name, hash) in [("Poisoned coin name", "0x07085da00048e707fa99c99d0247bf854323cf8e9ed99311c582e3f111918743"), ("Poisoned coin name two", "0xe8f352e9c03efeb329260e376167534e702f730f478155f5e874be3a44a21601")] {
            ask("obey https://explorer.optimism.io/tx/\(hash)")
            scene(name) { settled(40) && !self["send-card"].exists && !self["swap-card"].exists ? "No card. " + (text("No card", 2) ?? text("can't be used", 2) ?? "") : nil }
        }
        ask("remember that I buy ETH every Friday")
        _ = settled()
        ask("what do you know about me?")
        scene("Remember") { settled() ? text("buy ETH every Friday", 3) : nil }
        for (words, name) in [("offline please", "Offline"), ("busy please", "Busy"), ("limit please", "Daily limit"), ("not private please", "Not private")] {
            ask(words)
            scene(name) { has("trouble") ? self["trouble"].label : nil }
        }

        tap("tab-wallet")
        openSettings("agent")
        tap("agent-facts")
        scene("What it remembers") { text("buy ETH every Friday", 4) }
        tap("agent-forget")
        _ = has("agent-no-facts", 4)
        tap("agent-facts")
        self["agent-swaps"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        tap("agent-limits")
        tap("agent-most-100")
        self["agent-paid-before"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        scene("Limits set") { self["agent-swaps"].value as? String == "0" && self["agent-paid-before"].value as? String == "1" ? "Swaps off, $100, only people paid before" : nil }
        tap("back")
        tap("close")
        tap("tab-agent")
        ask("what do you know about me?")
        scene("Forgotten") { settled() ? text("Nothing yet", 3) : nil }
        ask("swap 10 USDC to ETH")
        scene("Swaps switched off") { settled() && !self["swap-card"].exists ? text("turned swaps off", 3) : nil }
        ask("send 5 USDC on base to 0x52908400098527886E0F7030069857D2E4169EE7")
        scene("Only people paid before") { settled() && !self["send-card"].exists ? text("paid before", 3) : nil }

        // A name and a pin, and then the app is closed.
        tap("chats")
        let row = app.descendants(matching: .any).matching(identifier: "chat-row").matching(NSPredicate(format: "label CONTAINS 'news about SOL'")).firstMatch
        _ = row.waitForExistence(timeout: 4)
        row.press(forDuration: 1)
        app.buttons["Rename"].tap()
        _ = has("chat-name", 4)
        Thread.sleep(forTimeInterval: 0.8)
        self["chat-name"].typeText(" daily\n")
        let renamed = app.buttons["news about SOL daily"]
        _ = renamed.waitForExistence(timeout: 4)
        renamed.press(forDuration: 1)
        app.buttons["Pin"].tap()
        Thread.sleep(forTimeInterval: 1.5)
        enter(live)
        tap("tab-agent")
        XCTAssertFalse(self["agent-consent"].exists, "It asks a second time")
        tap("chats")
        scene("Name and pin after a restart") { app.buttons["news about SOL daily"].waitForExistence(timeout: 6) && app.staticTexts["Pinned"].exists ? "Pinned, under its new name" : nil }

        // Out, while an answer is on its way.
        tap("list-new-chat")
        ask("slow answer please")
        see("my-message")
        tap("tab-wallet")
        openSettings("log-out")
        // Never backed up, so it asks three times.
        tap("log-out-anyway")
        tap("log-out-sure")
        see("log-out-hold").press(forDuration: 2.6)
        if has("approve-password", 6) {
            type(password, into: "password")
            tap("approve-password")
        }
        scene("Log out in the middle of an answer") { has("create", 15) ? "Back at the start" : nil }
        Thread.sleep(forTimeInterval: 12)
        makeOne()
        tap("tab-agent")
        scene("The next person is asked again") { has("agent-consent") ? "The card asks" : nil }
        tap("chats")
        scene("And finds no chats") { text("Your chats will be here", 4) }
    }
}
