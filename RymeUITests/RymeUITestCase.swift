import XCTest

@MainActor
class RymeUITestCase: XCTestCase {
    let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func launch(_ scenario: String, open: Bool = true, extra: [String] = []) {
        app.terminate()
        app.launchArguments = ["-sample", scenario] + (open ? ["-open"] : []) + extra + Self.language
        app.launch()
    }

    /// `TEST_RUNNER_SHOTS_IN=de` photographs in German. Only for tests that find everything by its id.
    private static let language = ProcessInfo.processInfo.environment["SHOTS_IN"].map { ["-AppleLanguages", "(\($0))", "-AppleLocale", $0] } ?? []

    /// A picture, when `TEST_RUNNER_SHOTS` names a folder for them.
    func picture(_ name: String, after seconds: Double = 0.7) {
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"], !folder.isEmpty else { return }
        Thread.sleep(forTimeInterval: seconds)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }

    /// All of it over what stands at the bottom, and under the clock. The page may still be on its way there.
    func isInSight(_ id: String, over bottom: String) -> Bool {
        see(id)
        see(bottom)
        for _ in 0..<12 {
            let part = self[id].frame
            if part.minY >= 0 && part.maxY <= self[bottom].frame.minY + 1 { return true }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return false
    }

    private static var hasSeenKeyboard = false

    subscript(id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    @discardableResult
    func see(_ id: String, _ seconds: Double = 5, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let element = self[id]
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(id) never showed", file: file, line: line)
        return element
    }

    /// Until it stands well over the lower edge of the screen, and at rest.
    func scroll(to id: String, over edge: Double = 60) {
        for _ in 0..<10 where !self[id].exists || self[id].frame.maxY > app.frame.maxY - edge {
            app.swipeUp(velocity: .slow)
            Thread.sleep(forTimeInterval: 0.4)
        }
    }

    func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = see(id, file: file, line: line)
        for _ in 0..<6 where !element.isHittable { Thread.sleep(forTimeInterval: 0.25) }
        if !element.isHittable || isUnderTheBar(element, id) { app.swipeUp(velocity: .slow) }
        element.tap()
    }

    /// The tab bar floats over the list, and a tap on a row behind it goes to a tab.
    private func isUnderTheBar(_ element: XCUIElement, _ id: String) -> Bool {
        guard id.hasPrefix("coin-") else { return false }
        let bar = self["tab-wallet"]
        return bar.exists && bar.isHittable && element.frame.midY > bar.frame.minY - 8
    }

    /// Apple's own button, so it has Apple's own label, in English and in German.
    func tapPaste() {
        // It takes no touch while its page is still coming in.
        Thread.sleep(forTimeInterval: 1)
        app.buttons.matching(NSPredicate(format: "label IN {'Paste', 'Einsetzen', 'Einfügen'}")).firstMatch.tap()
    }

    /// Apple's own page about sliding over the letters lies over the keyboard the first time a new simulator shows one, and takes what is typed.
    func putAwayTheKeyboardsTip() {
        guard app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'sliding your finger'")).firstMatch.waitForExistence(timeout: 1.5) else { return }
        app.buttons.matching(NSPredicate(format: "label == 'Continue' AND identifier == ''")).firstMatch.tap()
        Thread.sleep(forTimeInterval: 0.6)
    }

    func type(_ text: String, into id: String, file: StaticString = #filePath, line: UInt = #line) {
        let element = see(id, file: file, line: line)
        element.tap()
        if !Self.hasSeenKeyboard { putAwayTheKeyboardsTip(); Self.hasSeenKeyboard = true }
        element.typeText(text)
    }

    func choosePassword(_ text: String = "long enough") {
        type(text, into: "password")
        type(text, into: "password-again")
    }

    /// A new wallet gets the guide through the app, once it has its coins. GuideTests walk it.
    func skipGuide() {
        see("guide-skip", 25)
        tap("guide-skip")
        XCTAssertTrue(self["guide-skip"].waitForNonExistence(timeout: 5))
    }

    func openSettings(_ section: String) {
        app.buttons["Settings"].tap()
        tap("settings-\(section)")
    }

    /// Answers "What is word 4?" until the check is over, from the sample wallet's words.
    func answerTheCheck() {
        let words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor".split(separator: " ").map(String.init)
        for _ in 0..<3 {
            let number = Int(see("question").label.filter(\.isNumber))!
            tap("pick-\(words[number - 1])")
            let next = NSPredicate(format: "exists == false OR label != %@", "What is word \(number)?")
            wait(for: [XCTNSPredicateExpectation(predicate: next, object: self["question"])], timeout: 5)
        }
    }

    /// From the list to a swap of Bitcoin into Ethereum.
    func openSwap() {
        tap("coin-btc")
        tap("coin-swap")
        tap("swap-into")
        tap("coin-eth")
    }

    func expect(_ id: String, says text: String, _ seconds: Double = 6, file: StaticString = #filePath, line: UInt = #line) {
        let element = see(id, seconds, file: file, line: line)
        let found = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text), object: element)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: seconds), .completed, "\(id) says \"\(element.label)\", not \"\(text)\"", file: file, line: line)
    }

    func expectEnabled(_ id: String, _ seconds: Double = 6, file: StaticString = #filePath, line: UInt = #line) {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND isEnabled == true"), object: self[id])
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: seconds), .completed, "\(id) never became ready", file: file, line: line)
    }
}
