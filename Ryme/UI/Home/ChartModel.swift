import SwiftUI

@MainActor
@Observable
final class ChartModel {
    enum Phase: Equatable {
        case loading, ready, failed
    }

    var range = WalletChartRange.day
    /// What the points on screen are of. The last range stands, with its own words, until the next one has come.
    private(set) var shown = WalletChartRange.day
    private(set) var phase = Phase.loading
    private(set) var points: [WalletPricePoint] = []

    func load(_ coin: WalletCoin.ID, from service: any WalletService) async {
        if points.isEmpty { phase = .loading }
        let asked = range
        do throws(WalletProblem) {
            let fresh = try await service.chart(coin: coin, range: asked)
            if Task.isCancelled { return }
            // The first one draws itself. The next ones bend.
            withAnimation(points.isEmpty ? nil : Theme.spring) { (points, shown) = (fresh, asked) }
            phase = fresh.count > 1 ? .ready : .failed
        } catch {
            if Task.isCancelled { return }
            (points, shown) = ([], .day)
            phase = .failed
        }
    }

    /// From the start of the range to the point under the finger, or to now.
    func change(at point: WalletPricePoint?) -> Decimal? {
        guard let first = points.first?.price, first > 0, let last = (point ?? points.last)?.price else { return nil }
        // To a hundredth of a percent, which is what shows. Less than that is not up or down.
        return (last / first - 1).rounded(4, .plain)
    }

    var spoken: LocalizedStringResource {
        switch shown {
        case .hour: "past hour"
        case .day: "today"
        case .week: "past week"
        case .month: "past month"
        case .year: "past year"
        }
    }

    func label(for date: Date) -> String {
        switch shown {
        case .hour, .day: date.formatted(date: .omitted, time: .shortened)
        case .week: date.formatted(.dateTime.weekday().hour().minute())
        case .month: date.formatted(.dateTime.day().month())
        case .year: date.formatted(.dateTime.day().month().year())
        }
    }
}
