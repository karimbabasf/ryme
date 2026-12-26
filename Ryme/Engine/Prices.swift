import Foundation

/// A Hyperliquid market right now. No key, no account.
struct Market: Equatable, Sendable {
    let price: Double
    let dayAgo: Double

    var change: Double? { dayAgo > 0 ? price / dayAgo - 1 : nil }
}

struct PricePoint: Equatable, Sendable {
    let time: Date
    let price: Double
}

enum ChartSpan: String, CaseIterable, Sendable {
    case hour = "1H", day = "1D", week = "1W", month = "1M", year = "1Y"

    var seconds: TimeInterval {
        switch self {
        case .hour: 3600
        case .day: 86_400
        case .week: 7 * 86_400
        case .month: 30 * 86_400
        case .year: 365 * 86_400
        }
    }

    /// The candle that gives a phone-width chart 60 to 365 points.
    var candle: String {
        switch self {
        case .hour: "1m"
        case .day: "15m"
        case .week: "1h"
        case .month: "4h"
        case .year: "1d"
        }
    }
}

struct Hyperliquid: Sendable {
    enum Problem: Error { case refused(Int), unreadable }

    var http: HTTP = .live
    var url = URL(string: "https://api.hyperliquid.xyz/info")!

    /// Every live market by name. Delisted ones keep a stale price, so they are left out.
    func markets() async throws -> [String: Market] {
        try Self.read(try await ask(["type": "metaAndAssetCtxs"]))
    }

    /// The same, asked once and for three seconds: whoever only has an opinion about a price holds nobody up. Nil without an answer.
    func now() async -> [String: Market]? {
        guard let (data, status) = try? await http.post(url, ["type": "metaAndAssetCtxs"], timeout: 3), status == 200 else { return nil }
        return (try? JSON(data)).flatMap { try? Self.read($0) }
    }

    private static func read(_ answer: JSON) throws -> [String: Market] {
        guard let pair = answer.list, pair.count == 2,
              let names = pair[0]["universe"]?.list, let figures = pair[1].list, names.count == figures.count else { throw Problem.unreadable }
        return zip(names, figures).reduce(into: [:]) { markets, row in
            guard row.0["isDelisted"]?.flag != true, let name = row.0["name"]?.text, let price = row.1["markPx"]?.double, price > 0 else { return }
            markets[name] = Market(price: price, dayAgo: row.1["prevDayPx"]?.double ?? 0)
        }
    }

    /// Closing prices, oldest first, in dollars per coin.
    func chart(_ coin: Coin, _ span: ChartSpan, now: Date = Date()) async throws -> [PricePoint] {
        guard let market = coin.market else { return [] }
        let candles = try await ask([
            "type": "candleSnapshot",
            "req": [
                "coin": .string(market), "interval": .string(span.candle),
                "startTime": .number(String(now.addingTimeInterval(-span.seconds).milliseconds)), "endTime": .number(String(now.milliseconds)),
            ],
        ])
        guard let rows = candles.list else { throw Problem.unreadable }
        return try rows.map { row in
            guard let start = row["t"]?.double, let close = row["c"]?.double, close > 0 else { throw Problem.unreadable }
            return PricePoint(time: Date(timeIntervalSince1970: start / 1000), price: close / (coin.marketUnits ?? 1))
        }
    }

    private func ask(_ body: JSON) async throws -> JSON {
        try await HTTP.retrying {
            let (data, status) = try await http.post(url, body)
            guard status != 429 else { throw HTTP.NoAnswer() }
            guard status == 200 else { throw Problem.refused(status) }
            do { return try JSON(data) } catch { throw Problem.unreadable }
        }
    }
}
