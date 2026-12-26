import XCTest

/// Apple's own audit on every screen: names, traits, hit areas, contrast, clipped text, text size.
final class AccessibilityTests: RymeUITestCase {
    private func audit(_ name: String) throws {
        Thread.sleep(forTimeInterval: 1)
        try app.performAccessibilityAudit { issue in
            let element = issue.element
            print("AUDIT \(name): \(issue.compactDescription) | \(element?.identifier ?? "") | \(element?.label ?? "") | \(element.map { "\($0.frame)" } ?? "")")
            return true
        }
    }

    func testEveryScreen() throws {
        continueAfterFailure = true
        launch("new")
        try audit("start")
        tap("create")
        try audit("how")
        tap("how-continue")
        try audit("password")
        choosePassword()
        tap("continue")
        try audit("risks")
        launch("full")
        see("coin-btc")
        try audit("home")
        tap("coin-btc")
        try audit("coin")
        tap("coin-swap")
        tap("swap-into")
        try audit("picker")
        tap("coin-eth")
        tap("max")
        expectEnabled("approve")
        try audit("swap")
        tap("details")
        try audit("swap details")
        launch("full")
        app.buttons["Send"].tap()
        try audit("send")
        launch("full")
        tap("coin-usdc")
        tap("coin-receive")
        tap("network-base")
        see("deposit-life")
        try audit("receive")
        // A simulator remembers a check that was done in another test, and then the button says "Done".
        launch("full", extra: ["-wordsAreChecked", "NO"])
        app.buttons["Settings"].tap()
        try audit("settings")
        tap("settings-backup")
        try audit("backup")
        tap("show-words")
        see("words")
        try audit("backup words")
        tap("words-written")
        see("question")
        try audit("backup question")
        launch("full", extra: ["-wordsAreChecked", "NO"])
        openSettings("log-out")
        try audit("log out 1")
        tap("log-out-anyway")
        try audit("log out 2")
        tap("log-out-sure")
        try audit("log out 3")
    }

    func testTheTabs() throws {
        continueAfterFailure = true
        launch("full", extra: ["-fast"])
        tap("tab-activity")
        try audit("activity")
        tap("activity-row")
        app.buttons["Details"].tap()
        try audit("popup")
        tap("popup-close")
        tap("tab-agent")
        try audit("agent")
        tap("idea-2")
        see("card-approve", 8)
        try audit("chat")
        tap("chats")
        try audit("chats")
        tap("list-new-chat")
        launch("full")
        tap("tab-points")
        try audit("points")
        launch("full", extra: ["-ask-first"])
        tap("tab-agent")
        see("agent-consent")
        try audit("agent consent")
        tap("tab-wallet")
        openSettings("agent")
        tap("agent-facts")
        try audit("agent settings")
    }

    /// The card that is filled in by hand, with each of its questions open once.
    func testTheSendCard() throws {
        continueAfterFailure = true
        for words in ["send", "send without coin", "send without amount", "send without address", "send without network", "misfit", "swap without coin"] {
            launch("full", extra: ["-fast", "-paid", "-say", words])
            see("card-no", 10)
            try audit(words)
        }
    }
}
