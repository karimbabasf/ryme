import SwiftUI

/// The candles with every gesture on them, and what stands there while there are none.
struct ChartView: View {
    let chart: CandleChart
    var ground = Theme.panel
    var isBig = false

    var body: some View {
        ZStack {
            CandleCanvas(chart: chart, ground: ground, isBig: isBig)
                .opacity(chart.phase == .loading ? 0.3 : 1)
                // Over the prices and times too: one finger of a pinch often lands there.
                .overlay { if !chart.candles.isEmpty { ChartFingers(chart: chart) } }
                .accessibilityHidden(true)
                .background { ChartVoice(chart: chart) }
            switch chart.phase {
            case .loading where chart.candles.isEmpty: Mark(size: 40, isWorking: true).transition(.opacity)
            case .failed:
                Button(action: chart.retry) {
                    VStack(spacing: 4) {
                        Text("No candles right now.")
                        Text("Try again").geist(Talk.small, .medium).foregroundStyle(Theme.ink)
                    }
                    .geist(Talk.small)
                    .foregroundStyle(Theme.dim)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .accessibilityIdentifier("candles-retry")
            default: EmptyView()
            }
        }
        .animation(Theme.fade, value: chart.phase)
        .onGeometryChange(for: Double.self) { $0.size.width } action: { chart.fits($0 - chart.axis) }
        .onChange(of: chart.axis) { old, now in chart.fits(chart.width + old - now) }
        .task(id: chart.run) { await chart.keepFresh() }
    }
}

/// The chart for those who can't see it. On its own, so a held candle does not draw the rest again.
private struct ChartVoice: View {
    let chart: CandleChart

    var body: some View {
        Color.clear
            .accessibilityElement()
            .accessibilityLabel("\(chart.ask.name) candles, \(chart.span.rawValue)")
            .accessibilityValue(chart.spoken)
            .accessibilityAdjustableAction { chart.step($0 == .increment ? 1 : -1) }
            .accessibilityAction(named: "Back to now") {
                chart.release()
                chart.reset()
            }
            .accessibilityIdentifier("candles")
    }
}

/// What it is, what it costs, and how to see more of it. While a candle is held, its own numbers stand here instead.
struct ChartHeader<Trailing: View>: View {
    let chart: CandleChart
    /// The coin's day, the same number as in the list. Nil for a market that isn't in the wallet.
    let today: Decimal?
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: 10) {
            ZStack(alignment: .leading) {
                if let held = chart.held, held.candle < chart.candles.count {
                    HeldCandle(candle: chart.candles[held.candle], span: chart.shown)
                        .transition(.identity)
                } else {
                    HStack(spacing: 10) {
                        CoinIcon(id: chart.ask.coin ?? chart.ask.symbol, symbol: chart.ask.symbol, size: Talk.logo)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(price)
                                .geist(Talk.amount, .semibold, isTabular: true)
                                .accessibilityIdentifier("chart-price")
                            HStack(spacing: 6) {
                                Text(chart.ask.symbol)
                                if case .old(let date) = chart.phase {
                                    Text("from \(date.formatted(date: .omitted, time: .shortened))")
                                } else if chart.shown != .week, let today {
                                    Text(today.signedPercent).foregroundStyle(Theme.tint(for: today))
                                    Text("today")
                                } else if let change = chart.change {
                                    Text(change.signedPercent).foregroundStyle(Theme.tint(for: change))
                                    // A candle of a day ends where the next begins, so by days this is since midnight.
                                    Text(chart.shown == .week ? "this week" : chart.shown == .day ? "today" : "in 24 hours")
                                }
                            }
                            .geist(Talk.caption)
                            .foregroundStyle(Theme.dim)
                        }
                    }
                    .transition(.identity)
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            trailing
        }
        .accessibilityElement(children: .contain)
    }

    private var price: String { chart.last.map { Decimal($0.close).dollars } ?? " " }
}

private struct HeldCandle: View {
    let candle: Candle
    let span: CandleSpan

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(span.seconds < 86_400 ? candle.time.formatted(.dateTime.weekday().day().month().hour().minute()) : candle.time.formatted(.dateTime.day().month().year()))
                .geist(Talk.caption, .medium)
                .foregroundStyle(Theme.dim)
            HStack(spacing: 10) {
                number("O", candle.open)
                number("H", candle.high)
                number("L", candle.low)
                number("C", candle.close)
            }
            .foregroundStyle(candle.close >= candle.open ? Theme.up : Theme.down)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("held-candle")
    }

    private func number(_ name: String, _ value: Double) -> some View {
        HStack(spacing: 3) {
            Text(verbatim: name).foregroundStyle(Theme.dim)
            Text(value.formatted(.number.precision(.fractionLength(abs(value) >= 1000 ? 0 : PriceScale.digits(forPrice: value)))))
        }
        .geist(Talk.caption, .medium, isTabular: true)
    }
}

struct SpanPicker: View {
    @Bindable var chart: CandleChart

    var body: some View {
        Segments(
            options: CandleSpan.allCases, picked: Binding { chart.span } set: { chart.pick($0) }, inset: EdgeInsets(top: 7, leading: 5, bottom: 7, trailing: 5),
            spoken: \.spoken, id: { "span-\($0.rawValue)" }, label: { Text($0.rawValue) }
        )
    }
}

/// Every line on the chart, with the one reason it is there.
struct DrawingReasons: View {
    let drawings: [ChartDrawing]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(drawings.prefix(6).enumerated()), id: \.element.id) { index, drawing in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: "\(index + 1)")
                        .geist(11, .semibold)
                        .foregroundStyle(Theme.ground)
                        .frame(width: 18, height: 18)
                        .background(Theme.ink, in: .circle)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(drawing.label).geist(Talk.small, .medium)
                        if !drawing.reason.isEmpty {
                            Text(drawing.reason)
                                .geist(Talk.small)
                                .foregroundStyle(Theme.dim)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension CandleSpan {
    var spoken: LocalizedStringResource {
        switch self {
        case .quarter: "15 minutes"
        case .hour: "1 hour"
        case .fourHours: "4 hours"
        case .day: "1 day"
        case .week: "1 week"
        }
    }
}

extension CandleChart {
    /// Over the last 24 hours, or over the last week on a chart of weeks.
    var change: Decimal? {
        guard let last, candles.count > 1 else { return nil }
        let then = last.time.addingTimeInterval(shown == .week ? -CandleSpan.week.seconds : -86_400)
        guard let start = candles.last(where: { $0.time <= then })?.close, start > 0 else { return nil }
        return Decimal(last.close / start - 1).rounded(4, .plain)
    }

    var spoken: String {
        guard !candles.isEmpty else { return phase == .failed ? String(localized: "No candles right now.") : String(localized: "Loading") }
        let candle = held.flatMap { $0.candle < candles.count ? candles[$0.candle] : nil } ?? candles[candles.count - 1]
        func price(_ value: Double) -> String { Decimal(value).dollars }
        func day(_ date: Date) -> String { date.formatted(.dateTime.day().month().hour().minute()) }
        let place = held == nil ? seen.map { String(localized: "From \(day($0.lowerBound)) to \(day($0.upperBound)). ") } ?? "" : ""
        return place + String(localized: "\(candle.time.formatted(date: .abbreviated, time: .shortened)). Open \(price(candle.open)), high \(price(candle.high)), low \(price(candle.low)), close \(price(candle.close))")
    }
}
