import Foundation

/// Headlines from a handful of crypto papers, and from Google News for one coin. What they say is what somebody wrote:
/// shown with its source, and never a reason to move money by itself.
struct News: Sendable {
    /// A coin to look for, the way papers write about it.
    struct Subject: Equatable, Sendable {
        let symbol: String, name: String
    }

    var web = Web.shared
    var now: @Sendable () -> Date = { Date() }

    private struct Paper: Sendable { let name: String, feed: String, home: String }

    private static let papers = [
        Paper(name: "The Block", feed: "https://www.theblock.co/rss.xml", home: "theblock.co"), Paper(name: "Decrypt", feed: "https://decrypt.co/feed", home: "decrypt.co"),
        Paper(name: "Blockworks", feed: "https://blockworks.com/feed", home: "blockworks.com"), Paper(name: "Cointelegraph", feed: "https://cointelegraph.com/rss", home: "cointelegraph.com"),
        Paper(name: "The Defiant", feed: "https://thedefiant.io/api/feed", home: "thedefiant.io"), Paper(name: "crypto.news", feed: "https://crypto.news/feed/", home: "crypto.news"),
    ]

    /// The newest first. Throws only when nobody answered at all.
    func latest(about subject: Subject? = nil, most: Int = 5) async throws -> [NewsItem] {
        let feeds = await withTaskGroup(of: [NewsItem]?.self, returning: [[NewsItem]].self) { group in
            for paper in Self.papers {
                group.addTask { (try? await web.data(paper.feed, keep: .seconds(300), timeout: 5)).map { Self.read($0, paper.name, home: paper.home) } }
            }
            if let subject, let words = Self.search(subject).addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
                group.addTask {
                    let page = "https://news.google.com/rss/search?q=\(words)&hl=en-US&gl=US&ceid=US:en"
                    return (try? await web.data(page, keep: .seconds(300), timeout: 5)).map { Self.read($0, "Google News", home: "news.google.com") }
                }
            }
            var found: [[NewsItem]] = []
            for await feed in group { if let feed { found.append(feed) } }
            return found
        }
        guard !feeds.isEmpty else { throw HTTP.NoAnswer() }
        let oldest = now().addingTimeInterval(subject == nil ? -2 * 86_400 : -7 * 86_400), soon = now().addingTimeInterval(600)
        let fresh = feeds.joined().filter { item in
            guard item.date > oldest, item.date < soon, !item.title.contains(Self.filler) else { return false }
            return subject.map { Self.isAbout(item, $0) } ?? "\(item.title) \(item.summary ?? "")".contains(Self.context)
        }.sorted { $0.date > $1.date }
        var seen: Set<String> = [], told: [String: Int] = [:]
        // The same story runs in several papers, often under the same words. And no paper gets the whole page.
        return Array(fresh.filter { item in
            guard seen.insert(Self.gist(item.title)).inserted, told[item.source, default: 0] < 2 else { return false }
            told[item.source, default: 0] += 1
            return true
        }.prefix(most))
    }

    private static func gist(_ title: String) -> String { title.lowercased().split { !$0.isLetter && !$0.isNumber }.prefix(7).joined(separator: " ") }

    // MARK: About one coin

    /// Names that are also everyday words need more than themselves.
    private static let aliases: [String: [String]] = [
        "NEAR": ["NEAR Protocol", "Near Protocol", "NEAR Foundation", "NEAR Intents", "NEAR AI"], "GRAM": ["Toncoin", "TON Foundation", "TON blockchain", "The Open Network", "Telegram's TON"],
        "AVAX": ["Avalanche's", "Avalanche blockchain", "Avalanche network", "Avalanche Foundation"], "XLM": ["Stellar Lumens", "Stellar network", "Stellar Development Foundation", "Stellar blockchain"],
        "XRP": ["XRP", "XRP Ledger", "Ripple"], "SUI": ["Sui"], "PEPE": ["Pepe coin", "PEPE"], "LINK": ["Chainlink"], "UNI": ["Uniswap"], "AAVE": ["Aave"], "USDC": ["USDC", "USD Coin"], "USDT": ["USDT", "Tether"],
        "BNB": ["BNB", "Binance Coin"], "OP": ["Optimism network", "OP Mainnet", "Optimism Foundation"], "HYPE": ["Hyperliquid"],
    ]
    /// Tickers that mean something else in a sentence, even in capitals.
    private static let everyday: Set = ["NEAR", "OP", "TON", "SUI", "GRAM", "LINK", "UNI", "ONE", "GAS", "APT", "SAND", "TRX", "ADA", "SOL", "ARB", "HYPE", "ICP", "DOT"]
    private static var context: Regex<Substring> { /(?i)\b(?:crypto\w*|tokens?|coins?|blockchains?|defi|etfs?|stablecoins?|wallets?|on-?chain|altcoins?|staking|validators?|bitcoin|ethereum|memecoins?|mainnet|perps?)\b/ }

    /// Pages that are made to be found and have nothing to say.
    private static var filler: Regex<Substring> { /(?i)price predictions?|\bconvert \d|how to buy|sponsored|press release|casino|best crypto to buy|presale|\b1000x\b/ }

    private static func search(_ subject: Subject) -> String {
        let name = aliases[subject.symbol]?.first ?? subject.name
        return "\"\(name)\" crypto when:7d"
    }

    static func isAbout(_ item: NewsItem, _ subject: Subject) -> Bool {
        let text = item.title + " " + (item.summary ?? ""), symbol = subject.symbol.uppercased()
        func has(_ words: String) -> Bool {
            var from = text.startIndex
            // Whole words, in the capitals they are written in: "near" is not NEAR and "Suing" is not Sui.
            while let range = text.range(of: words, range: from..<text.endIndex) {
                let before = range.lowerBound == text.startIndex ? nil : text[text.index(before: range.lowerBound)], after = range.upperBound == text.endIndex ? nil : text[range.upperBound]
                if before.map({ !$0.isLetter && !$0.isNumber }) ?? true, after.map({ !$0.isLetter && !$0.isNumber }) ?? true { return true }
                from = range.upperBound
            }
            return false
        }
        if has("$" + symbol) { return true }
        if (aliases[symbol] ?? [subject.name]).contains(where: has) { return true }
        return !everyday.contains(symbol) && symbol.count > 2 && has(symbol) && text.contains(context)
    }

    // MARK: Reading a feed

    static func read(_ data: Data, _ paper: String, home: String) -> [NewsItem] {
        let reader = FeedReader()
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = reader
        parser.parse()
        return reader.rows.prefix(100).compactMap { row in
            // A page belongs to the paper that names it, or it is not offered to anybody.
            guard let link = URL(string: row.link.trimmingCharacters(in: .whitespacesAndNewlines)), link.scheme == "https", link.user == nil, let host = link.host()?.lowercased(),
                  host == home || host.hasSuffix("." + home), let date = date(row.date), var title = prose(row.title, 160) else { return nil }
            var source = paper
            if home == "news.google.com" {
                source = prose(row.source, 28) ?? paper
                if let cut = title.range(of: " - ", options: .backwards) { title = String(title[..<cut.lowerBound]) }
            }
            let summary = home == "news.google.com" ? nil : prose(row.summary, 220)
            return NewsItem(id: link.absoluteString, title: title, source: source, date: date, summary: summary == title ? nil : summary, page: link)
        }
    }

    /// Plain words without markup, links or hidden characters, cut at a word.
    static func prose(_ text: String, _ most: Int) -> String? {
        let bare = text.replacing(#/<(script|style)[\s\S]*?</(script|style)>/#.ignoresCase(), with: " ").replacing(/<[^>]{0,2000}>/, with: " ")
            .replacing("&nbsp;", with: " ").replacing("&amp;", with: "&").replacing("&quot;", with: "\"").replacing("&#8217;", with: "'").replacing("&#8216;", with: "'").replacing("&#39;", with: "'")
            .replacing("&#8220;", with: "\"").replacing("&#8221;", with: "\"").replacing("&#8230;", with: "...").replacing(/&#?\w{1,8};/, with: " ").replacing(/(?i)https?:\/\/\S+/, with: " ")
        var kept = String.UnicodeScalarView()
        for scalar in bare.unicodeScalars.prefix(4000) {
            switch scalar.properties.generalCategory {
            case .control, .lineSeparator, .paragraphSeparator, .spaceSeparator: kept.append(" ")
            case .format, .surrogate, .privateUse, .unassigned: continue
            // No em or en dashes in this app, not even somebody else's.
            case .dashPunctuation where scalar != "-": kept.append("-")
            default: kept.append("<>`{}".unicodeScalars.contains(scalar) ? " " : scalar)
            }
        }
        let words = String(kept).split(separator: " ")
        var line = ""
        for word in words {
            if line.count + word.count + 1 > most { return line.isEmpty ? nil : line + "..." }
            line += line.isEmpty ? String(word) : " " + word
        }
        return line.isEmpty ? nil : line
    }

    /// "Sat, 19 Dec 2026 18:04:00 +0000", and the same in ISO.
    private static func date(_ text: String) -> Date? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let date = Date(iso: text) { return date }
        let reader = DateFormatter()
        reader.locale = Locale(identifier: "en_US_POSIX")
        for form in ["EEE, dd MMM yyyy HH:mm:ss Z", "EEE, dd MMM yyyy HH:mm:ss zzz", "EEE, dd MMM yyyy HH:mm Z", "yyyy-MM-dd'T'HH:mm:ssZ"] {
            reader.dateFormat = form
            if let date = reader.date(from: text) { return date }
        }
        return nil
    }
}

/// RSS, and nothing more of it than a headline needs.
private final class FeedReader: NSObject, XMLParserDelegate {
    struct Row { var title = "", link = "", date = "", summary = "", source = "" }

    private(set) var rows: [Row] = []
    private var row: Row?
    private var text = ""

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
        if name == "item" || name == "entry" { row = Row() }
        if name == "link", let link = attributes["href"], row?.link.isEmpty == true { row?.link = link }
        text = ""
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { if text.count < 20_000 { text += string } }
    func parser(_ parser: XMLParser, foundCDATA block: Data) { if text.count < 20_000 { text += String(decoding: block.prefix(20_000), as: UTF8.self) } }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        guard row != nil else { return }
        switch name {
        case "title": row!.title = text
        case "link": if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { row!.link = text }
        case "pubDate", "published", "dc:date": row!.date = text
        case "updated": if row!.date.isEmpty { row!.date = text }
        case "description", "summary": row!.summary = text
        case "content": if row!.summary.isEmpty { row!.summary = text }
        case "source": row!.source = text
        case "item", "entry":
            rows.append(row!)
            row = nil
            if rows.count >= 200 { parser.abortParsing() }
        default: break
        }
    }
}
