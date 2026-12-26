import { expect, test } from "vitest";
import { isAbout, latestNews, prose, readFeed } from "../../src/agent/market/news";
import { NoAnswer } from "../../src/engine/http";
import { Ear, Ticks } from "./chain-tape";

// NewsTests.swift

const now = Date.parse("2026-12-19T20:00:00Z");
class Evening extends Ticks {
  override now(): number {
    return now;
  }
}
type Told = readonly [title: string, link: string, date: string, summary: string];
const feed = (...items: Told[]) =>
  `<?xml version="1.0"?><rss><channel><title>T</title>${items.map(([title, link, date, summary]) => `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate><description><![CDATA[${summary}]]></description></item>`).join("")}</channel></rss>`;
const six = "Sat, 19 Dec 2026 18:04:00 +0000";

test("a headline is cleaned and keeps its source", () => {
  const items = readFeed(feed(
    ["Bitcoin \u2014 a <b>new</b> high\u202E &#8217;s", "https://decrypt.co/1", six, "<p>It went up. <script>alert(1)</script>Read https://evil.example now</p>"], ["A link to somewhere else", "https://evil.example/1", six, ""], ["No date", "https://decrypt.co/2", "", ""],
    ["Not https", "http://decrypt.co/3", "Sat, 19 Dec 2026 18:04:00 GMT", ""],
  ), "Decrypt", "decrypt.co");
  expect(items.length).toBe(1);
  expect(items[0]).toMatchObject({ title: "Bitcoin - a new high 's", summary: "It went up. Read now", source: "Decrypt", date: Date.parse("2026-12-19T18:04:00Z") });
  // Not the link itself: there are no pages in Telegram. The same one gets the same id.
  expect(items[0]!.id).toMatch(/^[0-9a-f]{24}$/);
  expect(JSON.stringify(items)).not.toMatch(/https?:|decrypt\.co/);
  expect(readFeed(feed(["Again", "https://decrypt.co/1", six, ""], ["Another", "https://decrypt.co/4", six, ""]), "Decrypt", "decrypt.co").map((one) => one.id === items[0]!.id)).toEqual([true, false]);
});

test("a page belongs to the paper that names it", () => {
  const of = (link: string) => readFeed(feed(["Title", link, six, ""]), "Decrypt", "decrypt.co").length;
  expect(["https://decrypt.co/1", "https://www.decrypt.co/1", "  https://DECRYPT.co/1\n"].map(of)).toEqual([1, 1, 1]);
  for (const link of ["https://decrypt.co.evil.example/1", "https://evildecrypt.co/1", "https://decrypt.co@evil.example/1", "https://me@decrypt.co/1", "javascript:alert(1)", "//decrypt.co/1", "", "decrypt.co/1"]) expect(of(link), link).toBe(0);
});

test.each([
  ["NEAR", "NEAR", "Bitcoin is near a new high", false], ["NEAR", "NEAR", "NEAR Protocol ships sharding", true], ["NEAR", "NEAR", "Traders buy $NEAR", true], ["NEAR", "NEAR", "PRICES NEAR RECORD", false], ["BTC", "Bitcoin", "Bitcoin ETFs see inflows", true],
  ["BTC", "Bitcoin", "BTC slides as crypto falls", true], ["BTC", "Bitcoin", "Bitcoiners meet", false], ["SUI", "Sui", "SEC is Suing an exchange over tokens", false], ["SUI", "Sui", "Sui mainnet pauses", true], ["ETH", "Ethereum", "The ETH token rallies", true],
  ["ETH", "Ethereum", "Methane rules change", false], ["GRAM", "Gram", "Toncoin jumps after the rename", true], ["GRAM", "Gram", "A gram of gold as a token", false], ["AVAX", "Avalanche", "Avalanche kills skiers", false], ["AVAX", "Avalanche", "$AVAX up 5%", true], ["SUI", "Sui", "Sui\u0301 pauses", false], ["SUI", "Sui", "e\u0301Sui pauses", false],
] as const)("about %s (%s): %s", (symbol, name, title, isIt) => {
  expect(isAbout({ title, summary: null }, { symbol, name })).toBe(isIt);
});

const papers = (said: Readonly<Record<string, string>>) => new Ear(({ url }) => {
  const found = said[new URL(url).host];
  if (found === undefined) throw new NoAnswer();
  return [found, 200];
}, new Evening());

test("the same story is shown once and old ones not at all", async () => {
  const says = {
    "decrypt.co": feed(["Bitcoin hits 50k as ETFs buy more and more", "https://decrypt.co/a", "Sat, 19 Dec 2026 18:00:00 +0000", ""], ["Bitcoin last year", "https://decrypt.co/b", "Fri, 19 Dec 2025 18:00:00 +0000", ""]),
    "cointelegraph.com": feed(["Bitcoin hits 50K as ETFs buy more, again", "https://cointelegraph.com/a", "Sat, 19 Dec 2026 19:00:00 +0000", ""], ["Solana grows, says Solana price prediction for coins", "https://cointelegraph.com/c", "Sat, 19 Dec 2026 19:30:00 +0000", ""]),
  };
  const ear = papers(says);
  expect((await latestNews(ear.web, { symbol: "BTC", name: "Bitcoin" })).map((one) => one.source)).toEqual(["Cointelegraph"]);
  // General news is about crypto, and Solana alone doesn't say so.
  expect((await latestNews(ear.web)).map((one) => one.title)).toEqual(["Bitcoin hits 50K as ETFs buy more, again"]);
  expect(ear.refused).toEqual([]);
  expect(ear.hosts.length).toBe(7);
  await expect(latestNews(new Ear().web)).rejects.toBeInstanceOf(NoAnswer);
});

test("a paper gets two at most, and nothing comes from tomorrow", async () => {
  const at = (hour: number) => `Sat, 19 Dec 2026 ${hour}:00:00 +0000`, item = (name: string, hour: number): Told => [`${name} crypto story`, `https://decrypt.co/${name}`, at(hour), ""];
  const { web } = papers({ "decrypt.co": feed(item("One", 12), item("Two", 14), item("Three", 13), item("Later", 23)) });
  expect((await latestNews(web)).map((one) => one.title)).toEqual(["Two crypto story", "Three crypto story"]);
});

test("a coin of any name makes a question that is let through", async () => {
  for (const name of ["Bitcoin", "\u9EC4\u91D1 & co", "a b\"c'd(e)!*~", "x".repeat(24), "\u{1F600}".repeat(24)]) {
    const ear = papers({ "decrypt.co": feed(["Nothing", "https://decrypt.co/a", six, ""]) });
    await latestNews(ear.web, { symbol: "WIF", name });
    expect(ear.refused, name).toEqual([]);
  }
});

test("Google's headlines carry the name of the paper at their end", () => {
  const rss = `<rss><channel><item><title>Zcash - what now - CoinDesk</title><link>https://news.google.com/rss/articles/1?oc=5</link><pubDate>${six}</pubDate><description>&lt;a href="https://evil.example"&gt;x&lt;/a&gt;</description><source url="https://www.coindesk.com">CoinDesk</source></item></channel></rss>`;
  expect(readFeed(rss, "Google News", "news.google.com")).toMatchObject([{ title: "Zcash - what now", source: "CoinDesk", summary: null }]);
});

test("Atom, signs written as numbers and dates of every kind", () => {
  const atom = (date: string) => `<feed><entry><title type="html">Q&amp;amp;A &lt;b&gt;now&lt;/b&gt; &#x2014; &#8220;yes&#8221;</title><link rel="alternate" href="https://decrypt.co/1?a=1&amp;b=2"/><updated>${date}</updated><summary>One</summary></entry></feed>`;
  for (const date of ["2026-12-19T18:04:00Z", "2026-12-19T18:04:00.000+00:00", "2026-12-19T10:04:00-08:00", six, "Sat, 19 Dec 2026 18:04 +0000", "Sat, 19 Dec 2026 13:04:00 EST", "Sat, 19 Dec 2026 19:04:00 +0100"]) {
    expect(readFeed(atom(date), "Decrypt", "decrypt.co"), date).toMatchObject([{ title: "Q&A now - \u201Cyes\u201D", summary: "One", date: Date.parse("2026-12-19T18:04:00Z") }]);
  }
  for (const date of ["yesterday", "Sat, 19 Foo 2026 18:04:00 +0000", "19/12/2026"]) expect(readFeed(atom(date), "Decrypt", "decrypt.co"), date).toEqual([]);
});

test("a script is taken out whole, whatever letters stand before it", () => {
  // This letter is longer when it is made small, so places found in small letters are off by as many.
  const wide = "\u0130".repeat(30);
  expect(prose(`${wide} a <SCRIPT>steal(1)</SCRIPT> b <style>.x{}</style>c`, 200)).toBe(`${wide} a b c`);
  expect(prose("a <style>.x{}</script> b", 200)).toBe("a b");
  expect(prose("a <script> b", 200)).toBe("a b");
  // Before the other tags, or the sign in front would hide it.
  expect(prose("a <<script>steal(1)</script> b", 200)).toBe("a b");
  expect(prose("1 < 2 and 3 > 2", 200)).toBe("1 2");
});

test("half of an emoji never gets out of a feed", () => {
  for (let start = 0; start < 30; start += 1) {
    const text = "x ".repeat(start) + "\u{1F600}".repeat(3), long = `${"y".repeat(19_980 + start)}\u{1F600}`;
    for (const one of [prose(text, start + 1), prose(`<${"z".repeat(1990 + start)}${"\u{1F600}".repeat(9)}>${text}`, 160), prose(long, 30_000), prose(`\uD83D ${text} \uDE00`, 160)]) expect(one === null || !/\p{Cs}/u.test(one)).toBe(true);
  }
});
