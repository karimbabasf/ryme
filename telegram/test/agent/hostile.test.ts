import { describe, expect, test } from "vitest";
import type { Candle, ChartAsk } from "../../src/agent/contract";
import { type Chain, chains } from "../../src/agent/chains/chain";
import { foreignLine, foreignSymbol } from "../../src/agent/chains/foreign";
import { HyperliquidReader } from "../../src/agent/chains/moves";
import { findRefs } from "../../src/agent/chains/ref";
import { ChainScout, type Found, ScoutTrouble } from "../../src/agent/chains/scout";
import { Candles, joined } from "../../src/agent/market/candles";
import { prose, readFeed } from "../../src/agent/market/news";
import { exactText } from "../../src/amount";
import { Ear, replay, samples, saying } from "./chain-tape";

// Answers of services that are broken or want to break the app. Nothing here may hang, and nothing may get out of a reader but a story or a ScoutTrouble.

/** Anything longer is felt. Measured the second time, so the first reading of the code doesn't count. */
async function quickly<T>(work: () => T | Promise<T>, most = 200): Promise<T> {
  await work();
  const begun = performance.now(), found = await work();
  expect(performance.now() - begun).toBeLessThan(most);
  return found;
}
const hex = "07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e", me = `0x${"a".repeat(40)}`, you = `0x${"b".repeat(40)}`, coin = `0x${"c".repeat(40)}`, word = (value: bigint | string) => (typeof value === "string" ? value : value.toString(16)).padStart(64, "0");
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", look = async (ear: Ear, text: string, on: Chain): Promise<Found | ScoutTrouble> => {
  try {
    return await new ChainScout(ear.web).look(text, on);
  } catch (error) {
    if (error instanceof ScoutTrouble) return error;
    throw error;
  }
};
const story = (found: Found | ScoutTrouble) => { if (found instanceof ScoutTrouble || found.kind !== "transaction") throw new Error("no story"); return found.story; };

describe("a token that says what it wants", () => {
  const says = (decimals: string, units = word(1_000_000n), name = `${word(32n)}${word(4n)}${"57494621".padEnd(64, "0")}`) => new Ear(saying({
    eth_getTransactionByHash: `{"result":{"from":"${me}","to":"${coin}","input":"0xa9059cbb","value":"0x0","blockNumber":"0x10","nonce":"0x1","hash":"0x1"}}`,
    eth_getTransactionReceipt: `{"result":{"blockNumber":"0x10","gasUsed":"0x1","effectiveGasPrice":"0x1","status":"0x1","logs":[{"address":"${coin}","topics":["${transfer}","0x${word(me.slice(2))}","0x${word(you.slice(2))}"],"data":"0x${units}"}]}}`,
    eth_getBlockByNumber: '{"result":{"timestamp":"0x6940f000"}}', debug_traceTransaction: `{"result":{"from":"${me}","type":"CALL"}}`, "0x313ce567": `{"result":"0x${decimals}"}`, "0x95d89b41": `{"result":"0x${name}"}`,
  }));

  test.each([["40", word(40n)], ["255", word(255n)], ["9007199254740991", word(9_007_199_254_740_991n)], ["all there is", "f".repeat(64)], ["wide digits", "\uFF12".repeat(64)], ["too many digits", "1".repeat(4000)]])("decimals of %s: it moved, and nobody can say how much", async (_, decimals) => {
    const told = story(await quickly(() => look(says(decimals), `0x${hex}`, "eth")));
    expect([told.changes, told.unknowns]).toEqual([[], ["Something moved that has no name or size anybody could look up."]]);
  });
  test("a size of wide digits is none, and the biggest there is is written out", async () => {
    expect(story(await quickly(() => look(says(word(0n), "\uFF12".repeat(64)), `0x${hex}`, "eth"))).changes).toEqual([]);
    expect(exactText(story(await quickly(() => look(says(word(0n), "f".repeat(64)), `0x${hex}`, "eth"))).changes[0]!.amount)).toBe(`-${2n ** 256n - 1n}`);
  });
  test("a name of nonsense leaves none, and the move is still told", async () => {
    const told = story(await look(says(word(6n), word(1_000_000n), `${word(32n)}${word(200n)}${"f0".repeat(224)}`), `0x${hex}`, "eth"));
    expect(told.sentence).toMatch(/^Sent 1 .{1,12} to 0xbBbB\.\.\.BBbB\.$/i);
  });

  test("the same from a service that writes JSON", async () => {
    for (const decimals of ["255", "9007199254740991", "1e99", '"\uFF12"', "-1", "null", "{}"]) {
      const ear = new Ear(saying({ "/v2/events/": `{"timestamp":1797748201,"actions":[],"value_flow":[{"account":{"address":"0:${hex}"},"jettons":[{"jetton":{"address":"0:${hex}","symbol":"X","decimals":${decimals}},"qty":"5"}]}]}` }));
      expect(story(await quickly(() => look(ear, hex, "ton"))).changes).toEqual([]);
    }
  });
});

test("a method is a word, and nothing that every object in JavaScript knows", async () => {
  const of = (data: string) => new Ear(saying({
    gettransactionbyid: `{"txID":"1","raw_data":{"contract":[{"type":"TriggerSmartContract","parameter":{"value":{"owner_address":"41${"a".repeat(40)}","contract_address":"41${"b".repeat(40)}","data":"${data}"}}}]}}`, gettransactioninfobyid: '{"blockNumber":1}',
  }));
  expect(story(await look(of("toString00"), hex, "tron")).method).toBeNull();
  expect(story(await look(of("095ea7b300"), hex, "tron"))).toMatchObject({ method: "approve", sentence: "Called approve. No coins moved." });
});

/** Every field of every recorded answer, replaced by something it should not be. */
test("whatever stands in an answer, a reader ends with a story or says that there is none", async () => {
  const wild = ["null", "{}", "[]", "true", "-1", "1e300", "9007199254740991", '""', '"0x"', '"0x\uFF12"', '"__proto__"', '"constructor"', `"${"a-".repeat(2000)}"`, `"${"9".repeat(99)}"`];
  let turn = 0, told = 0;
  for (const [name, chain, hash] of samples.filter((_, index) => index % 2 === 0)) {
    for (let round = 0; round < 12; round += 1) {
      const says = replay(name), spoiled = new Ear(() => ["", 500]);
      // One value in five, another one each round.
      const spoil = (text: string) => text.replace(/(?<=[:,[]\s*)(?:"(?:[^"\\]|\\.)*"(?!\s*:)|-?\d[\d.eE+-]*|true|false|null)/g, (value) => ((turn += 1) % 5 === round % 5 && turn % 3 !== round % 3 ? wild[(turn * 7 + round) % wild.length]! : value));
      const http = (says.web as unknown as { http: (asked: unknown) => Promise<{ status: number; body: Uint8Array }>; look: (asked: unknown) => Promise<{ status: number; body: Uint8Array }> });
      const changed = async (answer: Promise<{ status: number; body: Uint8Array }>) => { const { status, body } = await answer; return { status, body: new TextEncoder().encode(spoil(new TextDecoder().decode(body))) }; };
      Object.assign(spoiled.web, { http: (asked: unknown) => changed(http.http(asked)), look: (asked: unknown) => changed(http.look(asked)) });
      const begun = performance.now(), found = await look(spoiled, hash, chain);
      expect(performance.now() - begun, name).toBeLessThan(200);
      if (found instanceof ScoutTrouble || found.kind !== "transaction") continue;
      told += 1;
      expect(found.story.sentence, name).toMatch(/\.$/);
      expect(/\p{Cs}|https?:|undefined|NaN|\[object|function/u.test(found.story.sentence), found.story.sentence).toBe(false);
      for (const one of found.story.changes) expect([typeof one.symbol, typeof one.amount.units, one.worth === null || Number.isFinite(one.worth)]).toEqual(["string", "bigint", true]);
    }
  }
  // Two hundred stories out of answers that are partly nonsense, so this did look at something.
  expect(told).toBeGreaterThan(100);
});

test("an address is read or not, whatever is said about it", async () => {
  const places: Partial<Record<Chain, string>> = { near: "root.near", tron: "TBFmrL1qTerJJzY6LCk1cMGzL7NoDfF5Wk", ton: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs", btc: "bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772", zec: "t1SzbuFRuPa5upV6c9ZgKb9V7fxn2b8NAKg", sui: `0x${hex}`, aptos: `0x${hex}`, sol: "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu" };
  for (const chain of chains) {
    for (const text of ["null", "[]", "{}", '{"result":null}', '{"result":{}}', '{"data":[null]}', "[null]", '{"result":{"value":null}}', '{"result":"0x"}', '{"data":{"address":null}}', "1e999", '{"__proto__":{"result":1}}']) {
      const found = await look(new Ear(() => [text, 200]), places[chain] ?? "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", chain);
      if (!(found instanceof ScoutTrouble)) expect(found.kind === "address" || chain === "sui" || chain === "aptos", `${chain} ${text}`).toBe(true);
    }
  }
});

describe("names and feeds without an end", () => {
  const dashes = "a-a-a-".repeat(4000 / 6), long = ["a-a-a-", "a.", "www.", "http://", "<", "<script", "</script", "&", "&amp;", " ", "\u0301", "\u{1F600}", "\u0130", "a.com"];
  test("4,000 letters of a name", async () => {
    expect(await quickly(() => foreignLine(dashes))).toBe(`${"a-".repeat(14)}a...`);
    expect(await quickly(() => foreignSymbol(dashes))).toBe("a-a-a-a-a-a-");
    for (const one of long) for (const front of ["", "\u{1F600} "]) await quickly(() => [foreignLine(front + one.repeat(40_000)), foreignLine(front + one.repeat(40_000), 400), foreignSymbol(front + one.repeat(40_000)), prose(front + one.repeat(40_000), 220)]);
  });
  test("a feed of 20,000 scripts that never end", async () => {
    const item = (text: string) => `<rss><channel><item><title>T</title><link>https://decrypt.co/1</link><pubDate>Sat, 19 Dec 2026 18:04:00 +0000</pubDate><description>${text}</description></item></channel></rss>`;
    expect(await quickly(() => readFeed("<script".repeat(20_000), "Decrypt", "decrypt.co"))).toEqual([]);
    for (const one of [...long, "<item>", "<item/>", "<![CDATA[", "<!--", "<title", "<a b='", "<link href='", "<script>", "<script></style"]) {
      const text = one.repeat(20_000);
      await quickly(() => [readFeed(text, "Decrypt", "decrypt.co"), readFeed(item(text), "Decrypt", "decrypt.co"), readFeed(item(`<![CDATA[${text}]]>`), "Decrypt", "decrypt.co"), readFeed(`<rss><item>${text}`, "Decrypt", "decrypt.co")]);
    }
  });
  test("a message of nothing but links and dots", async () => {
    for (const one of [...long, "https://a/", "0x", "?a=", "%", "%41", "://", "0x1 "]) await quickly(() => findRefs(one.repeat(20_000)));
  });
});

describe("candles and trades without an end", () => {
  const ask: ChartAsk = { coin: "BTC", symbol: "BTC", name: "Bitcoin", span: "1W", drawings: [] };
  test("a hundred thousand candles of one moment are one", async () => {
    const same = Array.from({ length: 100_000 }, (): Candle => ({ time: 1_789_992_000_000, open: 1, high: 2, low: 1, close: 1, volume: 1 }));
    expect((await quickly(() => joined(same, "1W"))).length).toBe(1);
  });
  test("an exchange that sends as many, with times of every kind", async () => {
    const rows = (time: (index: number) => string) => `[${Array.from({ length: 60_000 }, (_, index) => `[${time(index)},1,3,2,2,5]`).join(",")}]`;
    for (const text of [rows(() => "1797000000"), rows((index) => `1e${index}`), rows((index) => String(1_797_000_000 - index)), rows(() => `"${"9".repeat(40)}"`)]) {
      const begun = performance.now();
      await new Candles(new Ear(saying({ coinbase: text })).web).candles(ask, "1W", null, 1).catch(() => null);
      // Reading four megabytes of JSON is most of it, and that takes what it takes.
      expect(performance.now() - begun).toBeLessThan(1000);
    }
  });
  test("ten thousand trades of one order, each with sixty digits", async () => {
    const fill = `{"hash":"0x${hex}","coin":"ETH","dir":"Close Long","px":"1.${"1".repeat(60)}","sz":"1.${"1".repeat(60)}e-99","closedPnl":"0.${"1".repeat(60)}","fee":"0"}`;
    const ear = new Ear(saying({ txDetails: '{"tx":{"user":"0xaa","action":{"type":"order"},"time":1797743881000}}', userFillsByTime: `[${Array(10_000).fill(fill).join(",")}]` }));
    const begun = performance.now(), read = await new HyperliquidReader(ear.web).transaction(`0x${hex}`);
    expect(performance.now() - begun).toBeLessThan(1000);
    expect(read.sentence).toContain("with a profit of $1,111.11.");
  });
});
