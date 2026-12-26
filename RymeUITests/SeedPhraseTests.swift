import XCTest

/// The seed phrase is on the screen for as long as its owner looks at it, and nowhere after that.
final class SeedPhraseTests: RymeUITestCase {
    private static let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor"

    private func shoot(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
        Thread.sleep(forTimeInterval: 0.8)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }

    private func leaveAndComeBack() {
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 1)
        app.activate()
    }

    private func openBackup(_ extra: [String] = []) {
        // By a switch and not by the button's name, so that the pictures can be taken in every language.
        launch("full", extra: extra + ["-show", "settings"])
        tap("settings-backup")
    }

    func testTheWordsAreGoneAfterTheAppWasLeft() {
        openBackup()
        tap("show-words")
        see("words")
        leaveAndComeBack()
        see("show-words")
        XCTAssertFalse(self["words"].exists, "The words were still there after the app had been left")
    }

    /// Settings lies over Home, and the app switcher must show neither. The page has a wide yellow button at its foot, and the cover has none.
    func testTheAppSwitcherShowsNoPage() {
        openBackup()
        see("show-words")
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 1)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.999))
            .press(forDuration: 0.05, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)), withVelocity: .slow, thenHoldForDuration: 1)
        shoot("p6-app-switcher")
        XCTAssertLessThan(Self.yellow(XCUIScreen.main.screenshot().image), 0.01, "The app switcher shows the page")
        app.activate()
        see("show-words")
    }

    func testATypedPhraseIsGoneAfterTheAppWasLeft() {
        launch("new")
        tap("restore")
        see("phrase").typeText(Self.words + " ")
        expectEnabled("words-continue")
        leaveAndComeBack()
        see("phrase")
        XCTAssertFalse(see("words-continue").isEnabled, "The typed words were still there after the app had been left")
        // From the page after it, too: the password waits there, and the words behind it.
        self["phrase"].typeText(Self.words + " ")
        tap("words-continue")
        see("password")
        leaveAndComeBack()
        see("phrase")
        XCTAssertFalse(see("words-continue").isEnabled)
    }

    func testPaperIsSaidWhereTheWordsAre() {
        openBackup()
        tap("show-words")
        see("words")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Paper, not a photo'")).firstMatch.exists)
        shoot("p1-words")
    }

    func testAScreenshotHidesTheWords() {
        openBackup(["-photographed"])
        tap("show-words")
        see("photographed", 10)
        XCTAssertFalse(self["words"].exists)
        shoot("p2-photographed")
        tap("photo-deleted")
        see("words")
    }

    func testAPasswordIsHiddenWhileTheScreenIsRecorded() {
        launch("full", extra: ["-captured"])
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("long enough", into: "password")
        XCTAssertNotEqual(see("password").value as? String, "long enough")
        shoot("p3-password-recorded")
    }

    func testAnOldIOSIsUpdatedBeforeWordsAreMadeTypedOrShown() {
        launch("new", extra: ["-ios", "18.7.2"])
        tap("create")
        see("update-first")
        shoot("p4-update-start")
        tap("back")
        tap("restore")
        see("update-first")
        XCTAssertFalse(self["phrase"].exists)
        // The wallet opens and moves money all the same.
        openBackup(["-ios", "26.1"])
        see("update-first")
        XCTAssertFalse(self["show-words"].exists)
        shoot("p5-update-backup")
    }

    /// The two other places where somebody types it: a forgotten password, and a new one without the face.
    func testAnOldIOSIsUpdatedBeforeTheWordsAreTypedForAPassword() {
        launch("face-refused", open: false, extra: ["-ios", "26.1"])
        see("approve-note")
        tap("forgot-password")
        tap("locked-out-phrase")
        see("update-first")
        XCTAssertFalse(self["phrase"].exists)
        launch("face-refused", extra: ["-ios", "26.1"])
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("a brand new one", into: "password")
        tap("use-words")
        see("update-first")
        XCTAssertFalse(self["phrase"].exists)
    }

    /// Checking them takes a moment, and the answer can be a no. Whoever opens the app next must not find them typed in.
    func testWordsAreGoneWhenTheAppWasLeftWhileTheyWereChecked() {
        launch("face-refused", extra: ["-slow-words"])
        app.buttons["Settings"].tap()
        tap("settings-password")
        type("a brand new one", into: "password")
        tap("use-words")
        see("phrase").typeText(Self.words.replacingOccurrences(of: "anchor", with: "gentle") + " ")
        tap("words-continue")
        leaveAndComeBack()
        see("use-words", 10)
        XCTAssertFalse(self["phrase"].exists)
    }

    func testAFixedIOSIsAskedForNothing() {
        openBackup(["-ios", "18.7.3"])
        see("show-words")
        XCTAssertFalse(self["update-first"].exists)
    }

    /// How much of a picture is the yellow of a main button.
    private static func yellow(_ image: UIImage) -> Double {
        let (width, height) = (100, 200)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.draw(image.cgImage!, in: CGRect(x: 0, y: 0, width: width, height: height))
        let found = (0..<width * height).count { bytes[$0 * 4] > 225 && (180...235).contains(bytes[$0 * 4 + 1]) && bytes[$0 * 4 + 2] < 90 }
        return Double(found) / Double(width * height)
    }
}
