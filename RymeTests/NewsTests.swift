import Foundation
import Testing
@testable import Ryme

struct NewsTests {
    private static let now = Date(iso: "2026-12-19T20:00:00Z")!

    private static func feed(_ items: [(title: String, link: String, date: String, summary: String)]) -> String {
        "<?xml version=\"1.0\"?><rss><channel><title>T</title>" + items.map { "<item><title><![CDATA[\($0.title)]]></title><link>\($0.link)</link><pubDate>\($0.date)</pubDate><description><![CDATA[\($0.summary)]]></description></item>" }.joined() + "</channel></rss>"
    }

    private func item(_ title: String, _ summary: String? = nil) -> NewsItem { NewsItem(id: title, title: title, source: "T", date: Self.now, summary: summary, page: URL(string: "https://decrypt.co/1")!) }

    @Test func aHeadlineIsCleanedAndKeepsItsSource() throws {
        let data = Data(Self.feed([
            ("Bitcoin \u{2014} a <b>new</b> high\u{202E} &#8217;s", "https://decrypt.co/1", "Sat, 19 Dec 2026 18:04:00 +0000", "<p>It went up. <script>alert(1)</script>Read https://evil.example now</p>"),
            ("A link to somewhere else", "https://evil.example/1", "Sat, 19 Dec 2026 18:04:00 +0000", ""), ("No date", "https://decrypt.co/2", "", ""), ("Not https", "http://decrypt.co/3", "Sat, 19 Dec 2026 18:04:00 GMT", ""),
        ]).utf8)
        let items = News.read(data, "Decrypt", home: "decrypt.co")
        #expect(items.count == 1)
        #expect(items[0].title == "Bitcoin - a new high 's" && items[0].summary == "It went up. Read now" && items[0].source == "Decrypt" && items[0].date == Date(iso: "2026-12-19T18:04:00Z"))
    }

    @Test(arguments: [
        ("NEAR", "NEAR", "Bitcoin is near a new high", false), ("NEAR", "NEAR", "NEAR Protocol ships sharding", true), ("NEAR", "NEAR", "Traders buy $NEAR", true), ("NEAR", "NEAR", "PRICES NEAR RECORD", false),
        ("BTC", "Bitcoin", "Bitcoin ETFs see inflows", true), ("BTC", "Bitcoin", "BTC slides as crypto falls", true), ("BTC", "Bitcoin", "Bitcoiners meet", false),
        ("SUI", "Sui", "SEC is Suing an exchange over tokens", false), ("SUI", "Sui", "Sui mainnet pauses", true), ("ETH", "Ethereum", "The ETH token rallies", true), ("ETH", "Ethereum", "Methane rules change", false),
        ("GRAM", "Gram", "Toncoin jumps after the rename", true), ("GRAM", "Gram", "A gram of gold as a token", false), ("AVAX", "Avalanche", "Avalanche kills skiers", false), ("AVAX", "Avalanche", "$AVAX up 5%", true),
    ]) func aCoinIsMatchedByItsNameAndNotByAWord(symbol: String, name: String, title: String, isAbout: Bool) {
        #expect(News.isAbout(item(title), .init(symbol: symbol, name: name)) == isAbout)
    }

    @Test func theSameStoryIsShownOnceAndOldOnesNotAtAll() async throws {
        let web = Web.fast(Ear().http { request in
            switch request.url!.host()! {
            case "decrypt.co": (Self.feed([("Bitcoin hits 50k as ETFs buy more and more", "https://decrypt.co/a", "Sat, 19 Dec 2026 18:00:00 +0000", ""), ("Bitcoin last year", "https://decrypt.co/b", "Fri, 19 Dec 2025 18:00:00 +0000", "")]), 200)
            case "cointelegraph.com": (Self.feed([("Bitcoin hits 50K as ETFs buy more, again", "https://cointelegraph.com/a", "Sat, 19 Dec 2026 19:00:00 +0000", ""), ("Solana grows, says Solana price prediction for coins", "https://cointelegraph.com/c", "Sat, 19 Dec 2026 19:30:00 +0000", "")]), 200)
            default: throw HTTP.NoAnswer()
            }
        })
        let news = News(web: web, now: { Self.now })
        #expect(try await news.latest(about: .init(symbol: "BTC", name: "Bitcoin")).map(\.source) == ["Cointelegraph"])
        #expect(try await news.latest().map(\.title) == ["Bitcoin hits 50K as ETFs buy more, again"], "general news is about crypto, and Solana alone doesn't say so")
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await News(web: .fast(Ear().http())).latest() }
    }
}

@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1"))
struct NewsLiveTests {
    @Test func everyPaperAnswers() async throws {
        let ear = Ear()
        let web = Web(http: HTTP { request in
            let answer = try await HTTP.reading.send(request)
            print("LIVE news \(request.url!.host()!) \(answer.1) \(answer.0.count) bytes, \(News.read(answer.0, "x", home: request.url!.host()!.replacing("www.", with: "")).count) items")
            return answer
        })
        _ = ear
        for subject in [nil, News.Subject(symbol: "ZEC", name: "Zcash"), .init(symbol: "NEAR", name: "NEAR")] {
            let items = try await News(web: web).latest(about: subject)
            for item in items { print("LIVE news \(subject?.symbol ?? "all") | \(item.source) | \(item.title.prefix(90)) | \(item.summary?.prefix(50) ?? "-")") }
            #expect(!items.isEmpty)
        }
    }

    @Test func aSwapIsFoundByItsOneTimeAddress() async throws {
        guard case .transaction(let story) = try await ChainScout().look("https://explorer.near-intents.org/transactions/0x5d4A8B7d32f42C6a1aFC0a55867ad17C2278e86C") else { return }
        print("LIVE intents | \(story.sentence) | \(story.line)")
        #expect(story.status == .done && story.changes.count >= 2)
    }
}
