import Foundation
import Testing
@testable import Ryme

/// Plain values that this app, the Telegram app and the server each write down for themselves. `Fixtures/rules.json` holds them to one another: the value changes
/// there first, then on each side that turns red.
@Suite struct RulesTests {
    private struct Rules: Decodable {
        struct Fee: Decodable { let name: String, share: Int, asked: Int }
        struct Points: Decodable { let one, least, aSecond, fullDay, aDollar: Int64 }
        struct Task: Decodable { let id: String, units: Int64, goal: Int, measure: PointsState.Task.Measure }
        struct Limits: Decodable { let mostLoss, mostLossOfADeposit: Double, nearReserve: String, agentStartsAtDollars: Decimal }
        struct Place: Decodable, Equatable { let id, name, atExchange: String, canSend, needsMemo: Bool }
        let fee: Fee, points: Points, tasks: [Task], limits: Limits, models: [String], networks: [Place]
    }

    private let shared: Rules

    init() throws { shared = try JSONDecoder().decode(Rules.self, from: fixture("rules")) }

    @Test func theFee() {
        let fee = Ryme.Fee(account: "somebody.near")
        #expect(Ryme.Fee.name == shared.fee.name && fee.share == shared.fee.share && fee.asked == shared.fee.asked)
        // The one real swaps ask for, and not only what a new one starts with.
        #expect(Ryme.Fee.ryme?.share == shared.fee.share)
    }

    @Test func thePoints() {
        #expect(Ryme.Points.one == shared.points.one && Ryme.Points.smallest.units == shared.points.least)
        #expect(PointsState(dripped: 1).drip().units == shared.points.aSecond && PointsState(dripped: 1_000_000).drip().units == shared.points.fullDay)
        // "0.1 point for every dollar you swap", as PointsPage says it.
        #expect(Ryme.Points(units: shared.points.aDollar).decimal == Decimal(string: "0.1")!)
    }

    /// A task without words stays out of sight, and one whose goal changed would promise the old one.
    @Test func theTasksHaveTheirWords() throws {
        for task in shared.tasks {
            let words = try #require(TaskWords(.init(id: task.id, points: .init(units: task.units), goal: Decimal(task.goal), reached: 0, measure: task.measure, isDone: false)), "\(task.id)")
            var title = words.title
            title.locale = Locale(identifier: "en")
            #expect(String(localized: title).split(whereSeparator: { !$0.isNumber }).contains("\(task.goal)"), "\(task.id): \(String(localized: title))")
        }
    }

    @Test @MainActor func theLimits() {
        let limits = shared.limits
        #expect(Offer.mostLoss == limits.mostLoss && Deposit.mostLoss == limits.mostLossOfADeposit && String(NearDeposit.reserve) == limits.nearReserve)
        #expect(AgentSettings.start.mostPerMove == limits.agentStartsAtDollars)
    }

    @Test func theModels() { #expect(NearDoor.Model.all.map(\.name) == shared.models) }

    @Test func theNetworks() {
        let here = Network.allCases.map { Rules.Place(id: $0.rawValue, name: $0.name, atExchange: $0.exchangeName, canSend: $0.canSend, needsMemo: $0.depositsNeedMemo) }
        #expect(here.sorted { $0.id < $1.id } == shared.networks.sorted { $0.id < $1.id })
    }
}
