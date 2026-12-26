import SwiftUI

@MainActor
@Observable
final class PriceCardModel {
    let coin: WalletCoin.ID
    let chart = ChartModel()
    /// The same coin as candles, for the full screen and for the day's numbers.
    private(set) var candles: CandleChart?
    @ObservationIgnored private let source: (any CandleSource)?
    private(set) var day: (low: Double, high: Double, volume: Double)?

    init(coin: WalletCoin.ID, candles: (any CandleSource)?) {
        self.coin = coin
        source = candles
    }

    func prepare(_ coin: WalletCoin) {
        guard candles == nil, source != nil else { return }
        candles = CandleChart(ChartAsk(coin: coin.id, symbol: coin.symbol, name: coin.name, span: .hour), source: source)
    }

    func loadDay() async {
        guard day == nil, let candles, let source, let hours = try? await source.candles(candles.ask, span: .hour, before: nil, count: 24), !hours.isEmpty else { return }
        day = (hours.map(\.low).min() ?? 0, hours.map(\.high).max() ?? 0, hours.reduce(0) { $0 + $1.volume * $1.close })
    }
}

/// One price with its day. A finger reads the line, and one tap turns it into candles.
struct PriceCard: View {
    let card: PriceCardModel
    let wallet: WalletModel
    @State private var scrub: WalletPricePoint?
    @State private var showsMore = false
    @State private var isFull = false

    var body: some View {
        Group {
            if let coin = wallet.coin(card.coin) {
                CardBox(spacing: 6) {
                    HStack(spacing: 10) {
                        CoinIcon(coin: coin, size: Talk.logo)
                        VStack(alignment: .leading, spacing: 0) {
                            Text((scrub?.price ?? coin.price)?.dollars ?? String(localized: "No price"))
                                .geist(Talk.amount, .semibold, isTabular: true)
                                .accessibilityIdentifier("card-price")
                            HStack(spacing: 6) {
                                Text(coin.symbol)
                                if let scrub {
                                    Text(card.chart.label(for: scrub.date))
                                } else if wallet.isStale, let date = wallet.snapshot?.readAt {
                                    Text("from \(date.formatted(.relative(presentation: .named)))").accessibilityIdentifier("card-old")
                                } else if let change = coin.dayChange {
                                    Text(change.signedPercent).foregroundStyle(Theme.tint(for: change))
                                    Text("today")
                                }
                            }
                            .geist(Talk.caption)
                            .foregroundStyle(Theme.dim)
                        }
                        Spacer(minLength: 0)
                        if card.candles != nil {
                            CircleButton(title: "Open the chart", icon: .expand, fill: Theme.top, size: 36) { isFull = true }
                                .accessibilityIdentifier("card-expand")
                        }
                    }
                    ZStack {
                        if card.chart.phase == .loading { Bone(height: 2).padding(.horizontal, 6) }
                        PriceChart(coin: coin, chart: card.chart, scrub: $scrub) { await card.chart.load(coin.id, from: wallet.service) }
                    }
                    .frame(height: 84)
                    // Its line starts 20 in, and here it goes from edge to edge.
                    .padding(.horizontal, -PriceChart.side + 6)
                    CardFold(title: "Today's range", isOpen: $showsMore) {
                        VStack(spacing: 8) {
                            if let day = card.day {
                                CardFact(name: "Low", value: Decimal(day.low).dollars)
                                CardFact(name: "High", value: Decimal(day.high).dollars)
                                CardFact(name: "Traded", value: Decimal(day.volume).formatted(.dollars.notation(.compactName)))
                            } else if let low = card.chart.points.map(\.price).min(), let high = card.chart.points.map(\.price).max() {
                                CardFact(name: "Low", value: low.dollars)
                                CardFact(name: "High", value: high.dollars)
                            }
                        }
                    }
                }
                .task { await card.chart.load(coin.id, from: wallet.service) }
                .task {
                    card.prepare(coin)
                    await card.loadDay()
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("price-card")
            } else if wallet.snapshot == nil {
                CardBox { CoinBones() }
            } else {
                CardBox { CardNote(text: String(localized: "No price for that one."), tint: Theme.ink) }
            }
        }
        .fullScreenCover(isPresented: $isFull) { if let chart = card.candles { ChartFull(chart: chart, today: wallet.coin(card.coin)?.dayChange) } }
    }
}
