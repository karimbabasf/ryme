import Foundation
import Testing
@testable import Ryme

/// The server behind the page, one answer at a time.
@MainActor
private final class PretendCounter: PointsService {
    var hasPoints = true
    var asked: [PointsAsk] = []
    var answer: Result<PointsState, PointsProblem> = .success(PointsState(balance: Points(units: 5 * Points.one), dripped: 3600))
    var gate: Gate?

    func points(_ ask: PointsAsk) async throws(PointsProblem) -> PointsState {
        asked.append(ask)
        await gate?.wait()
        return try answer.get()
    }
}

@MainActor
@Suite struct PointsModelTests {
    private let counter = PretendCounter(), defaults = UserDefaults(suiteName: freshSuite())!
    private var model: PointsModel { PointsModel(service: counter, defaults: defaults) }

    @Test func nothingIsAskedBeforeAYes() async {
        let model = model
        await model.sayHello()
        await model.countMoves()
        await model.visit()
        await model.check("swap")
        #expect(await model.claim() == nil)
        #expect(counter.asked.isEmpty && model.state == nil)
        model.turn(on: true)
        await model.visit()
        #expect(counter.asked == [.visit])
    }

    @Test func aNoStopsEverythingAtOnce() async {
        let model = model
        model.turn(on: true)
        await model.visit()
        #expect(model.state != nil)
        // An answer still on its way is dropped.
        let gate = Gate()
        counter.gate = gate
        let late = Task { await model.visit() }
        await gate.arrival()
        model.turn(on: false)
        await gate.open()
        await late.value
        #expect(model.state == nil && !model.isOn && !model.hasNews)
        // Also after a restart.
        #expect(self.model.state == nil && !self.model.isOn)
        await model.sayHello()
        #expect(counter.asked.count == 2)
    }

    /// The server hears of a wallet from its yes, or from what is asked next, and never from an opening.
    @Test func aHelloFollowsAYesAndNothingElse() async {
        let model = model
        model.turn(on: true)
        await model.sayHello()
        await model.sayHello()
        #expect(counter.asked == [.hello])
        // After a restart there is nothing new to say, also when nobody heard the first one.
        await self.model.sayHello()
        #expect(counter.asked == [.hello])
        model.turn(on: false)
        model.turn(on: true)
        counter.answer = .failure(.offline)
        await model.sayHello()
        await model.sayHello()
        #expect(counter.asked == [.hello, .hello])
        // A look at the page says it as well.
        model.turn(on: true)
        await model.visit()
        await model.sayHello()
        #expect(counter.asked == [.hello, .hello, .visit])
    }

    @Test func theDripRunsOnAClockNobodyCanSet() async {
        let model = model
        model.turn(on: true)
        await model.visit()
        #expect(model.drip().units == 18_000)
        #expect(model.drip(at: .now + .seconds(3600)).units >= 36_000)
        #expect(model.drip(at: .now + .seconds(900_000)).units == 432_000)
        // From an earlier start the balance is known and the drip is not.
        let next = self.model
        #expect(next.state?.balance.decimal == 5 && next.drip().units == 0 && !next.isFresh)
    }

    @Test func aClaimShowsOnlyWhenThePageSaysSo() async throws {
        let model = model
        model.turn(on: true)
        await model.visit()
        counter.answer = .success(PointsState(balance: Points(units: 6 * Points.one), dripped: 0, claimed: Points(units: Points.one)))
        let claimed = try #require(await model.claim())
        #expect(model.state?.balance.decimal == 5)
        model.show(claimed)
        #expect(model.state?.balance.decimal == 6)
    }

    /// The page asks when it opens, and a quick thumb claims before that answer is here.
    @Test func aLateAnswerNeverTakesAClaimBack() async throws {
        let model = model, gate = Gate()
        model.turn(on: true)
        await model.visit()
        counter.gate = gate
        let late = Task { await model.visit() }
        await gate.arrival()
        counter.gate = nil
        let before = counter.answer
        counter.answer = .success(PointsState(balance: Points(units: 9 * Points.one), dripped: 0))
        model.show(try #require(await model.claim()))
        counter.answer = before
        await gate.open()
        await late.value
        #expect(model.state?.balance.decimal == 9)
    }

    @Test func whatWasKnownStaysWhileNobodyAnswers() async {
        let model = model
        model.turn(on: true)
        await model.visit()
        counter.answer = .failure(.offline)
        #expect(await model.claim() == nil)
        #expect(model.trouble == .offline && model.state?.balance.decimal == 5)
        counter.answer = .failure(.refused)
        await model.visit()
        #expect(model.trouble == .refused)
        counter.answer = .success(PointsState())
        await model.visit()
        #expect(model.trouble == nil)
    }

    /// The sixth wallet somebody brings onto this phone in a day. It is told so, nothing asks again by itself, and the next look can find room.
    @Test func aWalletThatHasToWaitForItsPointsIsToldUntilWhen() async {
        let model = model
        counter.answer = .failure(.tomorrow)
        model.turn(on: true)
        await model.sayHello()
        await model.sayHello()
        #expect(model.trouble == .tomorrow && model.state == nil && model.isOn && !model.hasNews && counter.asked == [.hello])
        counter.answer = .success(PointsState(dripped: 0))
        await model.visit()
        #expect(model.trouble == nil && model.state != nil)
    }

    @Test func theDotMeansSomethingIsThere() async {
        let model = model
        model.turn(on: true)
        for (state, hasNews) in [(PointsState(dripped: 3600), false), (PointsState(dripped: 86_400), true), (PointsState(fromSwaps: .smallest, dripped: 0), true), (PointsState(), false)] {
            counter.answer = .success(state)
            await model.visit()
            #expect(model.hasNews == hasNews)
        }
    }

    /// Nobody is asked when the app starts, so the dot goes by what was known and by the phone's clock.
    @Test func theDotNeedsNoServerAfterARestart() async {
        let first = model
        first.turn(on: true)
        await first.visit()
        #expect(!model.hasNews)
        defaults.set(Date.now - 86_400, forKey: "points.cameAt")
        #expect(model.hasNews && !model.isFresh)
        counter.answer = .success(PointsState(fromSwaps: .smallest, dripped: 0))
        await first.visit()
        #expect(model.hasNews)
        #expect(counter.asked == [.visit, .visit])
    }
}
