import SwiftUI

/// What appears under a coin's name when it opens: the price, the chart and three things to do. Its activity trades places with them.
struct OpenCoin: View {
    let coin: WalletCoin
    let model: WalletModel
    @Bindable var chart: ChartModel
    @Binding var scrub: WalletPricePoint?
    @State private var showsActivity = false

    private var activity: [WalletActivity]? { model.activity[coin.id] }
    private var isMoving: Bool { model.moves.contains { $0.isLive && $0.touches(coin.id) } }
    private let side = Theme.inset + 4

    var body: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                if showsActivity {
                    ActivityList(coin: coin, model: model, items: activity)
                        .padding(.horizontal, side)
                        .padding(.top, 8)
                        // Its rows come up by themselves.
                        .transition(.asymmetric(insertion: .identity, removal: .quickFade))
                } else {
                    front.transition(.trade)
                }
            }
            // The button under it moves over what comes and goes. It uncovers that, and never lies on it.
            .clipped()
            if coin.balance > 0 || activity?.isEmpty == false {
                Button { withAnimation(Theme.spring) { showsActivity.toggle() } } label: {
                    HStack(spacing: 6) {
                        if isMoving, !showsActivity { Mark(size: 20, isWorking: true) }
                        Text(showsActivity ? "Show chart" : isMoving ? "On its way" : "View all activity")
                            .contentTransition(.identity)
                        Icon(.forward, size: 16)
                            .rotationEffect(.degrees(showsActivity ? -90 : 0))
                    }
                }
                .buttonStyle(.inCard)
                .accessibilityIdentifier("view-activity")
                .padding(.horizontal, side)
                .padding(.top, showsActivity ? 10 : 20)
            }
        }
        .padding(.bottom, side)
        .sensoryFeedback(.selection, trigger: showsActivity)
        // Anew when a move came or changed, and not with every price.
        .task(id: model.history) { await model.loadActivity(coin.id) }
    }

    private var front: some View {
        VStack(spacing: 0) {
            PriceLine(coin: coin, chart: chart, scrub: scrub)
                .padding(.horizontal, side)
            if coin.hasChart {
                PriceChart(coin: coin, chart: chart, scrub: $scrub) { await chart.load(coin.id, from: model.service) }
                    .frame(height: 150)
                    .padding(.top, 6)
                RangePicker(range: $chart.range)
                    .padding(.horizontal, side - 4)
                    .task(id: chart.range) { await chart.load(coin.id, from: model.service) }
            }
            actions
                .padding(.horizontal, side)
                .padding(.top, 14)
        }
    }

    private var actions: some View {
        HStack(spacing: 0) {
            if coin.isOffered {
                CircleAction(title: "Send", icon: .send, page: .send(coin.id)) { model.sheet = .send(coin.id) }
                    .accessibilityIdentifier("coin-send")
                CircleAction(title: "Receive", icon: .receive, page: .receive(coin.id), isMain: coin.balance == 0) { model.sheet = .receive(coin.id) }
                    .accessibilityIdentifier("coin-receive")
            }
            CircleAction(title: "Swap", icon: .swap, isMain: coin.balance > 0) { model.show(.swap(coin.id)) }
                .accessibilityIdentifier("coin-swap")
                .guided(.swap)
        }
    }
}

private struct PriceLine: View {
    let coin: WalletCoin
    let chart: ChartModel
    let scrub: WalletPricePoint?

    private var price: Decimal? { scrub?.price ?? coin.price }
    private var change: Decimal? { chart.change(at: scrub) ?? coin.dayChange }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(price?.dollars ?? String(localized: "No price"))
                .geist(40, .medium, isTabular: true)
                .rolling(scrub == nil ? price ?? 0 : 0)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            HStack(spacing: 6) {
                if let price, let change, change > -1 {
                    // Nobody counts in hundredths of a cent.
                    Text(coin.isDollar ? change.signedPercent : "\(moved(price, change)) (\(abs(change).formatted(.percent.precision(.fractionLength(2)))))")
                        .foregroundStyle(Theme.tint(for: change))
                }
                Text(scrub.map { chart.label(for: $0.date) } ?? chart.spoken.inAppLanguage)
                    .foregroundStyle(Theme.dim)
            }
            .geist(15, isTabular: true)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            // New words come with the new line.
            .id(chart.shown)
            .transition(.trade)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// In dollars, with enough digits to mean something for a coin that costs a fraction of a cent.
    private func moved(_ price: Decimal, _ change: Decimal) -> String {
        let gain = price - price / (1 + change)
        return gain == 0 ? gain.dollars : (gain > 0 ? "+" : "\u{2212}") + abs(gain).dollars
    }
}

private struct CircleAction: View {
    let title: LocalizedStringResource
    let icon: Icon.Name
    var page: WalletModel.Sheet?
    var isMain = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 8) {
                if let page { circle.opens(page, radius: 28) } else { circle }
                Text(title)
                    .geist(15, .medium)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle())
    }

    private var circle: some View {
        Icon(icon, size: 22)
            .frame(width: 56, height: 56)
            .background(isMain ? Theme.accent : Theme.top, in: .circle)
    }
}

struct RangePicker: View {
    @Binding var range: WalletChartRange

    var body: some View {
        Segments(options: WalletChartRange.allCases, picked: $range, spoken: \.spoken, id: { "range-\($0.rawValue)" }) { Text($0.rawValue) }
    }
}

extension WalletChartRange {
    var spoken: LocalizedStringResource {
        switch self {
        case .hour: "Past hour"
        case .day: "Past day"
        case .week: "Past week"
        case .month: "Past month"
        case .year: "Past year"
        }
    }
}
