import XCTest

/// What the security review of 2026-12-19 found, on the screens a person touches.
final class SecurityFlowTests: RymeUITestCase {
    private func shoot(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: 0.8)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }

    private func review(_ scenario: String, extra: [String] = []) {
        launch(scenario, extra: extra)
        tap("coin-usdc")
        tap("coin-send")
        type("0x52908400098527886E0F7030069857D2E4169EE7", into: "address")
        tap("network-base")
        type("25", into: "amount")
        tap("review")
        see("review-amount")
    }

    func testBackStopsASendThatIsNotSignedYet() {
        review("full", extra: ["-slow-face"])
        tap("approve")
        tap("back")
        see("amount")
        XCTAssertFalse(self["outcome"].waitForExistence(timeout: 12), "Back was tapped and the send went out")
        tap("review")
        see("review-amount")
        tap("approve")
        see("outcome", 15)
    }

    /// The app is put away while the price is still being asked for.
    func testMinimisingStopsASendThatIsNotSignedYet() {
        review("full", extra: ["-slow-face"])
        tap("approve")
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 1)
        app.activate()
        XCTAssertFalse(self["outcome"].waitForExistence(timeout: 12), "The app was put away and the send went out")
        expectEnabled("approve")
        tap("approve")
        see("outcome", 15)
    }

    /// The coin's activity says whether it went.
    func testCloseStopsASendThatIsNotSignedYet() {
        review("full", extra: ["-slow-face"])
        tap("approve")
        tap("back")
        tap("close")
        Thread.sleep(forTimeInterval: 10)
        XCTAssertEqual(sendsOnShow(), 0, "Close was tapped and the send went out")
        // The same list does show one that was left to finish.
        review("full")
        tap("approve")
        see("outcome", 15)
        tap("send-done")
        XCTAssertGreaterThan(sendsOnShow(), 0)
    }

    private func sendsOnShow() -> Int {
        tap("coin-usdc")
        tap("coin-usdc")
        tap("view-activity")
        Thread.sleep(forTimeInterval: 1.5)
        return app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'activity-row' AND label BEGINSWITH 'Sent'")).count
    }

    func testFaceIDComesBackOnlyInSettings() {
        launch("new-face", open: false)
        see("approve-note")
        shoot("s1-face-is-off")
        type("plain sample", into: "password")
        tap("approve-password")
        see("total", 8)
        app.buttons["Settings"].tap()
        tap("settings-face")
        shoot("s2-turn-on-face")
        type("plain sample", into: "password")
        tap("turn-on-face")
        see("face-on")
    }

    func testANewPhoneAsksForTheWords() {
        launch("key-behind")
        shoot("s3-key-behind")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'is still on your old phone'")).firstMatch.waitForExistence(timeout: 5))
    }

    func testTwoPaymentsAreNamed() {
        review("two-payments")
        expect("send-final", says: "2 payments")
        shoot("s4-two-payments")
    }

    /// The one place a new password is asked for only once.
    func testAChangedPasswordIsTypedInTheOpen() {
        launch("full")
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("long enough", into: "password")
        shoot("s5-password-in-the-open")
        XCTAssertEqual(see("password").value as? String, "long enough")
    }
}
