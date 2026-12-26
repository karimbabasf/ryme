import Foundation

/// Candles from whoever has them: Hyperliquid first, Kraken and Coinbase for what it lacks or has forgotten, and the
/// pools themselves for small coins.
struct Candles: CandleSource {
    enum Problem: Error, Equatable {
        /// Nobody lists this coin.
        case unknownCoin
        /// It is listed, and nobody answered.
        case noAnswer
    }

    var web = Web.shared
    var now: @Sendable () -> Date = { Date() }

    func candles(_ ask: ChartAsk, span: CandleSpan, before: Date?, count: Int) async throws -> [Candle] {
        let count = min(max(count, 1), 1000), end = before ?? now()
        let coin = ask.coin.flatMap { CoinTable.coin($0) } ?? CoinTable.coin(ask.symbol.uppercased())
        var asks: [@Sendable () async throws -> [Candle]] = []
        if let pair = coin?.dollarPair {
            asks = [{ try await kraken(pair, span, end, count) }, { try await coinbase(coin!.symbol, span, end, count) }]
        } else if let market = coin?.market {
            asks = [{ try await hyperliquid(market, coin?.marketUnits ?? 1, span, end, count) }, { try await kraken(Self.krakenPair(coin!.symbol), span, end, count) }, { try await coinbase(coin!.symbol, span, end, count) }]
        } else {
            let symbol = ask.symbol
            asks = [
                { guard let found = try await market(symbol) else { throw Problem.unknownCoin }; return try await hyperliquid(found.name, found.units, span, end, count) },
                { try await pool(symbol, span, end, count) },
            ]
        }
        var isUnknown = true
        for ask in asks {
            do {
                let rows = try await ask().filter { $0.time < end }.suffix(count)
                if !rows.isEmpty { return Array(rows) }
            } catch is CancellationError { throw CancellationError() } catch Problem.unknownCoin {} catch { isUnknown = false }
        }
        throw isUnknown ? Problem.unknownCoin : Problem.noAnswer
    }

    /// Rows that could not be a candle are left out: a high below the low would draw nonsense, and a time or a price without end would end the app.
    private static func candle(_ time: Double?, _ open: Double?, _ high: Double?, _ low: Double?, _ close: Double?, _ volume: Double?, units: Double = 1) -> Candle? {
        guard let time = time.flatMap(Date.init(said:)), let open, let high, let low, let close, low > 0, low <= min(open, close), high >= max(open, close), high < 1e15 else { return nil }
        let volume = volume.flatMap { $0 > 0 && $0 < 1e24 ? $0 : nil } ?? 0
        return Candle(time: time, open: open / units, high: high / units, low: low / units, close: close / units, volume: volume * units)
    }

    // MARK: Hyperliquid

    private static let info = "https://api.hyperliquid.xyz/info"

    /// The market for a coin that isn't one of the app's, such as HYPE, or kBONK for BONK.
    func market(_ symbol: String) async throws -> (name: String, units: Double)? {
        guard symbol.wholeMatch(of: /[A-Za-z0-9]{1,15}/) != nil else { return nil }
        guard let rows = try await web.post(Self.info, ["type": "meta"], keep: .seconds(3600))["universe"]?.list else { throw Problem.noAnswer }
        let live = rows.filter { $0["isDelisted"]?.flag != true }.compactMap { $0["name"]?.text }
        if let name = live.first(where: { $0.caseInsensitiveCompare(symbol) == .orderedSame }) { return (name, name.hasPrefix("k") ? 1000 : 1) }
        return live.first { $0.hasPrefix("k") && $0.dropFirst().caseInsensitiveCompare(symbol) == .orderedSame }.map { ($0, 1000) }
    }

    private func hyperliquid(_ market: String, _ units: Double, _ span: CandleSpan, _ end: Date, _ count: Int) async throws -> [Candle] {
        let name = span == .quarter ? "15m" : span.rawValue.lowercased()
        let ask: JSON = ["type": "candleSnapshot", "req": [
            "coin": .string(market), "interval": .string(name), "startTime": .number(String(end.addingTimeInterval(-span.seconds * Double(count + 1)).milliseconds)), "endTime": .number(String(end.milliseconds)),
        ]]
        guard let rows = try await web.post(Self.info, ask, keep: .seconds(15)).list else { throw Problem.noAnswer }
        return rows.compactMap { Self.candle($0["t"]?.double.map { $0 / 1000 }, $0["o"]?.double, $0["h"]?.double, $0["l"]?.double, $0["c"]?.double, $0["v"]?.double, units: units) }
    }

    // MARK: Kraken and Coinbase

    private static func krakenPair(_ symbol: String) -> String { ["BTC": "XBTUSD", "DOGE": "XDGUSD"][symbol] ?? symbol + "USD" }

    /// Kraken keeps the last 720 of each and nothing older.
    private func kraken(_ pair: String, _ span: CandleSpan, _ end: Date, _ count: Int) async throws -> [Candle] {
        guard now().timeIntervalSince(end) < span.seconds * Double(720 - count) else { throw Problem.unknownCoin }
        let since = Int(end.addingTimeInterval(-span.seconds * Double(count + 1)).timeIntervalSince1970)
        let answer = try await web.get("https://api.kraken.com/0/public/OHLC?pair=\(pair)&interval=\(Int(span.seconds / 60))&since=\(since)", keep: .seconds(15))
        if answer["error"]?[0]?.text?.contains("Unknown asset pair") == true { throw Problem.unknownCoin }
        guard case .object(let fields)? = answer["result"], let rows = fields.first(where: { $0.key != "last" })?.value.list else { throw Problem.noAnswer }
        return rows.compactMap { Self.candle($0[0]?.double, $0[1]?.double, $0[2]?.double, $0[3]?.double, $0[4]?.double, $0[6]?.double) }
    }

    /// Goes back to 2015. It has no candles of four hours or a week, so those are put together from smaller ones.
    private func coinbase(_ symbol: String, _ span: CandleSpan, _ end: Date, _ count: Int) async throws -> [Candle] {
        let (step, whole): (Double, Int) = switch span {
        case .quarter: (900, 1)
        case .hour: (3600, 1)
        case .fourHours: (3600, 4)
        case .day: (86_400, 1)
        case .week: (86_400, 7)
        }
        var rows: [Candle] = [], until = end
        for _ in 0..<min(8, (count * whole + 299) / 300) {
            let from = until.addingTimeInterval(-step * 300)
            let page = "https://api.exchange.coinbase.com/products/\(symbol)-USD/candles?granularity=\(Int(step))&start=\(Int(from.timeIntervalSince1970))&end=\(Int(until.timeIntervalSince1970))"
            let answer: JSON
            do { answer = try await web.get(page, keep: .seconds(15)) } catch Web.Problem.refused(404) { throw Problem.unknownCoin }
            guard let found = answer.list else { throw Problem.noAnswer }
            rows += found.compactMap { Self.candle($0[0]?.double, $0[3]?.double, $0[2]?.double, $0[1]?.double, $0[4]?.double, $0[5]?.double) }
            if found.count < 250 { break }
            until = from
        }
        return Self.joined(rows, span)
    }

    /// Smaller candles put together into bigger ones, each starting where everybody else's starts: weeks on a Monday.
    static func joined(_ rows: [Candle], _ span: CandleSpan) -> [Candle] {
        let shift: TimeInterval = span == .week ? 4 * 86_400 : 0
        let groups = Dictionary(grouping: rows) { (($0.time.timeIntervalSince1970 - shift) / span.seconds).rounded(.down) * span.seconds + shift }
        return groups.keys.sorted().compactMap { start in
            let part = groups[start]!.sorted { $0.time < $1.time }.reduce(into: [Candle]()) { if $0.last?.time != $1.time { $0.append($1) } }
            return Candle(time: Date(timeIntervalSince1970: start), open: part[0].open, high: part.map(\.high).max()!, low: part.map(\.low).min()!, close: part.last!.close, volume: part.reduce(0) { $0 + $1.volume })
        }
    }

    // MARK: Small coins

    /// Where a small coin trades most. Anybody can make a coin with any name, so one with hardly any money in it is nobody's answer.
    struct Pool: Equatable, Sendable {
        let chain: String, address: String, token: String, symbol: String, name: String
        let price: Decimal, dayChange: Double?, volume: Double?, depth: Double
        /// Pools under the same name that belong to another coin.
        let twins: Int
    }

    static let leastDepth = 50_000.0

    func pool(_ symbol: String) async throws -> Pool? {
        let wanted = symbol.trimmingCharacters(in: CharacterSet(charactersIn: "$ "))
        let isContract = wanted.count > 25
        guard wanted.wholeMatch(of: /[\p{L}\p{N}_\-.:]{1,80}/) != nil, let text = wanted.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { return nil }
        let page = isContract ? "https://api.dexscreener.com/latest/dex/tokens/\(text)" : "https://api.dexscreener.com/latest/dex/search?q=\(text)"
        let rows = (try await web.get(page, keep: .seconds(30))["pairs"]?.list ?? []).compactMap { row -> Pool? in
            guard let chain = row["chainId"]?.text, let address = row["pairAddress"]?.text, let token = row.at("baseToken.address")?.text, let ticker = Foreign.symbol(row.at("baseToken.symbol")?.text),
                  let price = row["priceUsd"]?.fraction, price > 0, let depth = row.at("liquidity.usd")?.double,
                  isContract ? token.caseInsensitiveCompare(wanted) == .orderedSame : ticker.caseInsensitiveCompare(wanted) == .orderedSame else { return nil }
            return Pool(chain: chain, address: address, token: token, symbol: ticker, name: Foreign.line(row.at("baseToken.name")?.text, most: 24) ?? ticker, price: price,
                        dayChange: row.at("priceChange.h24")?.double.map { $0 / 100 }, volume: row.at("volume.h24")?.double, depth: depth, twins: 0)
        }
        guard let best = rows.max(by: { $0.depth < $1.depth }), best.depth >= Self.leastDepth else { return nil }
        let others = Set(rows.filter { $0.token != best.token && $0.depth >= Self.leastDepth }.map(\.token)).count
        return Pool(chain: best.chain, address: best.address, token: best.token, symbol: best.symbol, name: best.name, price: best.price, dayChange: best.dayChange, volume: best.volume, depth: best.depth, twins: others)
    }

    private static let places = [
        "ethereum": "eth", "base": "base", "arbitrum": "arbitrum", "optimism": "optimism", "polygon": "polygon_pos", "bsc": "bsc", "avalanche": "avax", "solana": "solana",
        "near": "near", "ton": "ton", "sui": "sui-network", "aptos": "aptos", "tron": "tron", "hyperliquid": "hyperliquid", "cardano": "cardano",
    ]

    private func pool(_ symbol: String, _ span: CandleSpan, _ end: Date, _ count: Int) async throws -> [Candle] {
        guard let pool = try await pool(symbol), let place = Self.places[pool.chain], pool.address.wholeMatch(of: /[0-9A-Za-z_\-:]{20,90}/) != nil else { throw Problem.unknownCoin }
        let (unit, several, whole) = switch span {
        case .quarter: ("minute", 15, 1)
        case .hour: ("hour", 1, 1)
        case .fourHours: ("hour", 4, 1)
        case .day: ("day", 1, 1)
        case .week: ("day", 1, 7)
        }
        let page = "https://api.geckoterminal.com/api/v2/networks/\(place)/pools/\(pool.address)/ohlcv/\(unit)?aggregate=\(several)&limit=\(min(1000, count * whole))&before_timestamp=\(Int(end.timeIntervalSince1970))&currency=usd"
        guard let rows = try await web.get(page).at("data.attributes.ohlcv_list")?.list else { throw Problem.noAnswer }
        let candles = rows.compactMap { Self.candle($0[0]?.double, $0[1]?.double, $0[2]?.double, $0[3]?.double, $0[4]?.double, $0[5]?.double) }
        return whole == 1 ? candles.sorted { $0.time < $1.time } : Self.joined(candles, span)
    }
}
