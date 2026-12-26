import Foundation
import SwiftUI
import Testing
@testable import Ryme

/// When the guide comes, what it opens, and where its card goes.
@MainActor
struct GuideTests {
    private func model(_ scenario: String = "empty") async -> WalletModel {
        let defaults = UserDefaults(suiteName: "guide-\(UUID())")!
        let model = WalletModel(service: SampleWallet(arguments: ["-sample", scenario, "-open", "-fast"]), startsOpen: true, defaults: defaults)
        await model.refresh()
        return model
    }

    @Test func aWalletFromBeforeItIsLeftAlone() async {
        let model = await model()
        await model.startGuideIfDue()
        #expect(model.guide.stop == nil)
    }

    @Test func itOpensWhatItSpeaksAboutAndCleansUp() async {
        let model = await model("full"), biggest = model.listed.first(where: \.isOffered)!.id
        model.guide.isDue = true
        await model.startGuideIfDue()
        #expect(model.guide.stop == .receive)
        var seen: [WalletModel.Stage] = [model.stage]
        for _ in 1..<GuideStop.allCases.count {
            model.guide(by: 1)
            seen.append(model.stage)
        }
        #expect(seen == [.list, .list, .coin(biggest), .swap(biggest), .list, .list])
        // The last stop waits for a button.
        model.guide(by: 1)
        #expect(model.guide.stop == .phrase)
        model.guide(by: -2)
        #expect(model.stage == .swap(biggest))
        model.endGuide()
        #expect(model.guide.stop == nil && !model.guide.isDue && model.stage == .list && model.swap == nil && model.sheet == nil)
    }

    @Test func itEndsOnTheBackup() async {
        let model = await model()
        model.guide.isDue = true
        await model.startGuideIfDue()
        model.endGuide(backsUp: true)
        #expect(model.sheet == .settings && model.settingsOpensAt == .backup && !model.guide.isDue)
    }

    @Test func aLockCutsItShortAndItIsStillOwed() async {
        let model = await model()
        model.guide.isDue = true
        await model.startGuideIfDue()
        model.guide(by: 3)
        model.lock()
        #expect(model.guide.stop == nil && model.guide.isDue && model.stage == .list)
    }

    @Test func itNeverComesOverAPageSomebodyOpened() async {
        let model = await model()
        model.guide.isDue = true
        model.sheet = .receive(nil)
        await model.startGuideIfDue()
        #expect(model.guide.stop == nil && model.guide.isDue)
    }

    @Test(arguments: [(100.0, 172.0, 200.0, 560.0), (300, 372, 240, 632), (450, 520, 240, 438), (570, 632, 240, 558), (300, 500, 400, 288), (100, 300, 400, 632)])
    func theCardKeepsOutOfTheRingsWay(top: Double, bottom: Double, height: Double, edge: Double) {
        let ring = GuideRing(box: CGRect(x: 0, y: top, width: 100, height: bottom - top), radius: 20)
        #expect(GuideRing.cardBottom(ring: ring, height: height, top: 60, bottom: 560, end: 632) == edge)
        #expect(GuideRing.cardBottom(ring: nil, height: height, top: 60, bottom: 560, end: 632) == 560)
    }

    @Test func aRoundButtonGetsACircleWithItsNameInside() {
        let ring = GuideStop.swap.ring(around: CGRect(x: 200, y: 400, width: 95, height: 82))
        #expect(ring.box.width == ring.box.height && ring.radius == ring.box.width / 2 && ring.box.midX == 247.5 && ring.box.minY == 392)
        #expect(GuideStop.send.ring(around: CGRect(x: 20, y: 300, width: 160, height: 56)).radius == Theme.buttonRadius + 8)
    }

    @Test(arguments: ["ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"])
    func everyStopIsTranslated(_ language: String) {
        for text in GuideStop.allCases.compactMap(\.text) {
            var there = text
            there.locale = Locale(identifier: language)
            #expect(String(localized: there) != String(localized: text), "\(language): \(String(localized: text).prefix(30))")
        }
    }
}
