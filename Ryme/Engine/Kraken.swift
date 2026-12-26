import Foundation

/// What a dollar coin trades at for real dollars, from Kraken's public market data. No key, no account. Hyperliquid has
/// no market for these. They are valued as before: only the chart and the day's change come from here.
struct Kraken: Sendable {
    enum Problem: Error { case refused(Int), unreadable }

    var http: HTTP = .live
    var url = URL(string: "https://api.kraken.com/0/public/OHLC")!

    /// Closing prices, oldest first.
    func chart(_ pair: String, _ span: ChartSpan, now: Date = Date()) async throws -> [PricePoint] {
        let minutes = switch span {
        case .hour: 1
        case .day: 15
        case .week: 60
        case .month: 240
        case .year: 1440
        }
        return try await HTTP.retrying { try await candles(pair, minutes, since: now.addingTimeInterval(-span.seconds), timeout: 10) }
            .map { PricePoint(time: $0.time, price: $0.close) }
    }

    /// The past 24 hours of each pair. The balance waits for this, so after `patience` it goes on with what has come. A
    /// timeout alone would not do: it starts over with every byte.
    func markets(_ pairs: [String], now: Date = Date(), patience: Duration = .seconds(2)) async -> [String: Market] {
        await withTaskGroup(of: (String, Market)?.self) { group in
            for pair in pairs {
                group.addTask {
                    let day = try? await candles(pair, 60, since: now.addingTimeInterval(-ChartSpan.day.seconds), timeout: 3)
                    // A dollar that halved or doubled in a day is a wrong answer, and it would show in the total's day.
                    guard let first = day?.first, let last = day?.last, (0.5...2).contains(first.open), (0.5...2).contains(last.close) else { return (pair, Market(price: 0, dayAgo: 0)) }
                    return (pair, Market(price: last.close, dayAgo: first.open))
                }
            }
            group.addTask {
                try? await Task.sleep(for: patience)
                return nil
            }
            var found: [String: Market] = [:], left = pairs.count
            while left > 0, let next = await group.next(), let (pair, market) = next {
                left -= 1
                if market.price > 0 { found[pair] = market }
            }
            group.cancelAll()
            return found
        }
    }

    private func candles(_ pair: String, _ minutes: Int, since: Date, timeout: TimeInterval) async throws -> [(time: Date, open: Double, close: Double)] {
        let ask = url.appending(queryItems: [
            URLQueryItem(name: "pair", value: pair), URLQueryItem(name: "interval", value: "\(minutes)"),
            URLQueryItem(name: "since", value: "\(Int(since.timeIntervalSince1970))"),
        ])
        let (data, status) = try await http.get(ask, timeout: timeout)
        guard status != 429 else { throw HTTP.NoAnswer() }
        guard status == 200 else { throw Problem.refused(status) }
        // The rows come under Kraken's own name for the pair, next to "last".
        guard let answer = try? JSON(data), case .object(let fields)? = answer["result"],
              let rows = fields.first(where: { $0.key != "last" })?.value.list, !rows.isEmpty else { throw Problem.unreadable }
        return try rows.map { row in
            guard let row = row.list, row.count > 4, let time = row[0].double, let open = row[1].double, let close = row[4].double, open > 0, close > 0 else { throw Problem.unreadable }
            return (Date(timeIntervalSince1970: time), open, close)
        }
    }
}
