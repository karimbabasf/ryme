import SwiftUI

/// Candles to play with, in the chat. Full screen shows the same chart, bigger.
struct ChartCard: View {
    let chart: CandleChart
    let today: Decimal?
    @State private var showsWhy = false
    @State private var isFull = false

    var body: some View {
        CardBox(spacing: 4) {
            ChartHeader(chart: chart, today: today) {
                CircleButton(title: "Full screen", icon: .expand, fill: Theme.top, size: 36) { isFull = true }
                    .accessibilityIdentifier("card-expand")
            }
            ZStack { if !isFull { ChartView(chart: chart) } }
                .frame(height: 182)
                .padding(.trailing, -6)
            SpanPicker(chart: chart)
                .padding(.horizontal, -8)
                .padding(.bottom, chart.drawings.isEmpty ? -8 : -4)
            if !chart.drawings.isEmpty {
                CardFold(title: "Why", isOpen: $showsWhy) { DrawingReasons(drawings: chart.drawings) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chart-card")
        .fullScreenCover(isPresented: $isFull) { ChartFull(chart: chart, today: today) }
    }
}

/// The whole phone for one chart.
struct ChartFull: View {
    let chart: CandleChart
    let today: Decimal?
    @State private var showsWhy = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 8) {
            ChartHeader(chart: chart, today: today) {
                CircleButton(title: "Close", icon: .close) { dismiss() }
                    .accessibilityIdentifier("chart-close")
            }
            .frame(minHeight: Theme.barHeight)
            ChartView(chart: chart, ground: Theme.ground, isBig: true)
                .padding(.horizontal, -Theme.margin + 8)
            if !chart.drawings.isEmpty {
                Fold(title: "Why", isOpen: $showsWhy) {
                    ScrollView { DrawingReasons(drawings: chart.drawings) }
                        .scrollBounceBehavior(.basedOnSize)
                        .frame(maxHeight: 220)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            SpanPicker(chart: chart)
                .background(Theme.panel, in: .rect(cornerRadius: Theme.buttonRadius))
        }
        .padding(.horizontal, Theme.margin)
        .padding(.bottom, 8)
        .background(Theme.ground)
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
        .preferredColorScheme(.light)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chart-full")
    }
}
