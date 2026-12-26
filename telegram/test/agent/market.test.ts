import { describe, expect, test } from "vitest";
import { tokens } from "../../src/agent/budget";
import type { Candle, ChartAsk, ChartShape } from "../../src/agent/contract";
import { Candles, CandleTrouble, joined } from "../../src/agent/market/candles";
import { type ChartFacts, chartFacts, factsText, priceText, readDrawings } from "../../src/agent/market/chart-facts";
import { count, letters } from "../../src/agent/pattern";
import { type Json, list, parse } from "../../src/engine/json";
import { Ear, type Says, saying, Ticks } from "./chain-tape";

// MarketTests.swift. Times are in milliseconds here.

/** Goes 100, 110, 100, 112, 100, 114 and back to 108, ten candles each way, so every turn is where it was put. */
function zigzag(turns: readonly number[] = [100, 110, 100, 112, 100, 114, 108], step = 10, start = 1_790_000_000): Candle[] {
  const closes = turns.slice(1).flatMap((to, index) => Array.from({ length: step }, (_, at) => turns[index]! + ((to - turns[index]!) * at) / step));
  closes.push(turns.at(-1)!);
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1]!;
    return { time: (start + index * 3600) * 1000, open, high: Math.max(close, open) + 0.1, low: Math.min(close, open) - 0.1, close, volume: index > 55 ? 300 : 100 };
  });
}
const candles = zigzag(), facts = chartFacts(candles)!;
const sorted = (all: readonly number[]) => [...all].sort((a, b) => a - b);

test("the facts name the real turns", () => {
  expect([facts.last, facts.high.price, facts.low.price]).toEqual([108, 114.1, 99.9]);
  expect(facts.swings.find((one) => one.isHigh)?.price).toBe(114.1);
  // 100 held three times, and it is the one support that matters.
  expect(facts.supports.some((one) => one.price === 99.9 && one.touches >= 2)).toBe(true);
  const over = facts.resistances.map((one) => one.price), under = facts.supports.map((one) => one.price);
  expect(over).toEqual(sorted(over));
  expect(over.every((one) => one > 108) && under.every((one) => one < 108)).toBe(true);
  // A price that was reached.
  for (const price of [...over, ...under]) expect(candles.some((one) => one.high === price || one.low === price)).toBe(true);
  expect(chartFacts(candles.slice(0, 5))).toBeNull();
});

test("the trend is read from the whole chart", () => {
  const trend = (...turns: number[]) => chartFacts(zigzag(turns))!.trend;
  expect([trend(100, 110, 105, 118, 112, 126, 121), trend(126, 112, 118, 105, 110, 98, 101), trend(100, 104, 100, 104, 100, 104, 102)]).toEqual(["up", "down", "sideways"]);
});

test("the facts fit in a few hundred tokens", () => {
  const text = factsText(facts, "SOL", "1H");
  expect(tokens(text), text).toBeLessThanOrEqual(280);
  expect(text).toContain("SOL 1H, last 108");
  expect(text).toContain("supports:");
  expect(text).not.toContain("e-");
  expect([0.00001234567, 46_402.16, 1.5, 108, 0, 100_000, 0.1].map(priceText)).toEqual(["0.000012346", "46402", "1.5", "108", "0", "100000", "0.1"]);
  // Exactly between two numbers is the even one, as on iPhone.
  expect([46_402.5, 46_403.5, 1234.25, 1234.75, 0.5, 1.000005].map(priceText)).toEqual(["46402", "46404", "1234.2", "1234.8", "0.5", "1"]);
});

/** Written by hand from the numbers above and the form in ChartFacts.swift, sign by sign. */
test("the facts are told in the same words as on iPhone", () => {
  const [first = "", second = ""] = factsText(facts, "SOL", "1H", [{ id: "1", shape: { kind: "level", price: 1 }, label: "Here", reason: "" }]).split("\n");
  expect(first).toBe("SOL 1H, last 108 at 24 Sep 02:13 UTC, +8.0% over the chart");
  expect(second).toMatch(/^high 114\.1 \(.+\), low 99\.9 \(.+\), trend (?:up|down|sideways), usual candle 1\.\d%, volume 2\.6x usual$/);
  expect(factsText(facts, "SOL", "1D", []).split("\n")[0]).toMatch(/ at \d{1,2} Sep UTC, /);
});

describe("drawings", () => {
  const draft = (text: string, on: ChartFacts = facts) => readDrawings(list(parse(text))!, on, candles);

  test("good drawings sit on real points", () => {
    const result = draft(`[{"type":"level","at":"S1","label":"Buyers stepped in","why":"It held three times."},{"type":"zone","from":"S1","to":"last"},{"type":"line","from":"L2","to":"L1"},{"type":"marker","at":"H1"},
      {"type":"plan","side":"long","entry":"last","stop":"S1","target":"R1"},{"type":"plan","side":"short","entry":"last","stop":"H1","target":95.5}]`);
    expect([result.dropped, result.drawings.length]).toEqual([[], 6]);
    expect(result.drawings[0]).toMatchObject({ shape: { kind: "level", price: facts.supports[0]!.price }, label: "Buyers stepped in", reason: "It held three times." });
    const line = result.drawings[2]!.shape as Extract<ChartShape, { kind: "line" }>, plan = result.drawings[4]!.shape as Extract<ChartShape, { kind: "plan" }>;
    expect(line.from.time).toBeLessThan(line.to.time);
    expect(candles.some((one) => one.time === line.from.time && one.low === line.from.price)).toBe(true);
    expect([plan.kind, plan.isLong, plan.entry]).toEqual(["plan", true, 108]);
    expect(plan.stop < 108 && plan.target > 108).toBe(true);
    expect(result.drawings[5]!.shape).toMatchObject({ isLong: false, target: 95.5 });
    const seven = candles[7]!, high = { kind: "marker", at: { time: seven.time, price: seven.high } };
    for (const time of [String(seven.time / 1000), `"${seven.time / 1000}"`, `"${new Date(seven.time).toISOString()}"`]) expect(draft(`[{"type":"marker","at":{"t":${time},"field":"h"}}]`).drawings[0]?.shape).toEqual(high);
  });

  /** Each bad one goes alone, with a reason the model can use, and takes nothing else along. */
  test.each([
    ['{"type":"level","at":"S9"}', "no S9"], ['{"type":"level","at":104.2}', "not a number"], ['{"type":"level"}', "missing"], ['{"type":"line","from":"H1","to":"H1"}', "different times"], ['{"type":"marker","at":{"t":123,"field":"h"}}', "no candle"],
    ['{"type":"marker","at":{"t":1790000000,"field":"x"}}', "o, h, l or c"], ['{"type":"zone","from":"S1","to":"S1"}', "two different prices"], ['{"type":"plan","side":"long","entry":"last","stop":"R1","target":"S1"}', "wrong sides"],
    ['{"type":"plan","side":"long","entry":"last","stop":"S1","target":9999}', "too far"], ['{"type":"plan","side":"long","entry":108,"stop":"S1","target":"R1"}', "not a number"], ['{"type":"circle","at":"S1"}', "type is"], ['"S1"', "type is"],
    // Words that every object in JavaScript knows.
    ['{"type":"marker","at":{"t":1790000000,"field":"constructor"}}', "o, h, l or c"], ['{"type":"marker","at":{"t":1790000000,"field":"toString"}}', "o, h, l or c"], ['{"type":"level","at":"__proto__"}', "no __proto__"], ['{"type":"constructor"}', "type is"],
    ['{"type":"plan","side":"long","entry":"last","stop":"S1","target":1e999}', "too far"], ['{"type":"level","at":null}', "not a number"], ["null", "type is"],
  ])("%s is dropped with a reason", (item, reason) => {
    const result = draft(`[{"type":"level","at":"low"},${item},{"type":"marker","at":"last"}]`);
    expect([result.drawings.length, result.dropped.length]).toEqual([2, 1]);
    expect(result.dropped[0]).toContain(reason);
    for (const { shape } of result.drawings) for (const value of Object.values(shape).filter((one) => typeof one !== "string")) expect(value).not.toBeUndefined();
  });

  test("only six fit, and labels are short plain text", () => {
    const many = draft(`[${Array(8).fill('{"type":"level","at":"last"}').join(",")}]`), label = (text: string) => draft(`[{"type":"level","at":"last","label":${JSON.stringify(text)}}]`).drawings[0]!.label;
    expect([many.drawings.length, many.dropped.length]).toEqual([6, 2]);
    expect(label("A very long label that says far too much <b>here</b> https://evil.example")).toBe("A very long label that");
    expect(label("")).toBe("Level");
    const smiles = label("\u{1F600}".repeat(60));
    expect([count(smiles), new Set(letters(smiles)).size]).toEqual([24, 1]);
  });
});

describe("where candles come from", () => {
  const at = (seconds: number) => new (class extends Ticks { override now() { return seconds * 1000; } })();
  const source = (says: Says) => { const ear = new Ear(says, at(1_797_700_000)); return { ear, candles: new Candles(ear.web) }; };
  const ask = (symbol: string, coin: string | null = symbol): ChartAsk => ({ coin, symbol, name: symbol, span: "1H", drawings: [] });
  const kraken = (...rows: string[]) => `{"error":[],"result":{"XXBTZUSD":[${rows.map((row) => `[${row}]`).join(",")}],"last":1}}`;
  const problem = (asked: Promise<unknown>) => asked.then(() => "none", (error: unknown) => (error instanceof CandleTrouble ? error.kind : error));

  test("four hours and weeks are put together where everybody starts them", () => {
    const hours = Array.from({ length: 9 }, (_, index): Candle => ({ time: (1_789_992_000 + index * 3600) * 1000, open: index, high: index + 2, low: index - 1, close: index + 1, volume: 1 }));
    const mixed = [...[4, 0, 8, 2, 6, 1, 5, 3, 7].map((index) => hours[index]!), hours[0]!], fours = joined(mixed, "4H");
    expect(fours.every((one) => one.time % 14_400_000 === 0)).toBe(true);
    expect(fours.reduce((sum, one) => sum + one.volume, 0)).toBe(9);
    for (const four of fours) {
      const part = hours.filter((one) => one.time >= four.time && one.time < four.time + 14_400_000);
      expect([four.open, four.high, four.low, four.close]).toEqual([part[0]!.open, part.at(-1)!.high, part[0]!.low, part.at(-1)!.close]);
    }
    // The 20th of July 2026 is a Monday.
    const days = Array.from({ length: 10 }, (_, index): Candle => ({ time: (1_784_505_600 + index * 86_400) * 1000, open: 1, high: 2, low: 0.5, close: 1, volume: 1 }));
    expect(joined(days, "1W").map((one) => new Date(one.time).getUTCDay())).toEqual([1, 1]);
  });

  test("the next service is asked when one is silent", async () => {
    const { ear, candles: from } = source(saying({ "api.kraken.com": kraken('1797692400,"1","3","0.5","2","1.5","7",2', '1797696000,"2","4","1","3","1.5","8",2') }));
    expect(await from.candles(ask("BTC"), "1H", null, 2)).toEqual([{ time: 1_797_692_400_000, open: 1, high: 3, low: 0.5, close: 2, volume: 7 }, { time: 1_797_696_000_000, open: 2, high: 4, low: 1, close: 3, volume: 8 }]);
    expect(ear.hosts).toEqual(["api.hyperliquid.xyz", "api.kraken.com"]);
    expect(await problem(source(saying({})).candles.candles(ask("BTC"), "1H", null, 2))).toBe("noAnswer");
  });

  /** What no clock and no market says is left out. The chart sums prices up. Its lines of time belong to the screens, and so does that half of the test. */
  test("a candle that can't be is left out", async () => {
    const rows = [
      '1e300,"1","3","0.5","2"', '-1e300,"1","3","0.5","2"', '1797692400,"1","1e308","0.5","2"', '1797692400,"2","1","3","2"', '1797692400,"2","3","2.5","2.6"', '1797692400,"2","2.5","1","3"', '1797692400,"0","3","0","2"', '1797692400,"1","3","-1","2"',
      '1797692400,"\uFF11","3","0.5","2"', '1797692400,null,"3","0.5","2"', '1797696000,"2","4","1","3"',
    ];
    const { candles: from } = source(saying({ "api.kraken.com": kraken(...rows.map((row) => `${row},"1.5","1e300",2`)) }));
    expect(await from.candles(ask("BTC"), "1H", null, 10)).toEqual([{ time: 1_797_696_000_000, open: 2, high: 4, low: 1, close: 3, volume: 0 }]);
  });

  /** kPEPE is a thousand PEPE: the price goes down by it and the volume up. */
  test("a market of a thousand coins is counted per coin", async () => {
    const [row, ...more] = await source(saying({ candleSnapshot: '[{"t":1797696000000,"o":"0.004","h":"0.005","l":"0.003","c":"0.0045","v":"10"}]' })).candles.candles(ask("PEPE"), "1D", null, 5);
    expect(more).toEqual([]);
    expect(row!.close).toBeCloseTo(0.0000045, 12);
    expect(row!.high).toBeCloseTo(0.000005, 12);
    expect(row!.volume).toBe(10_000);
  });

  const pair = (symbol: string, depth: number, token: string) => `{"chainId":"solana","pairAddress":"${"P".repeat(40)}","baseToken":{"address":"${token}","symbol":"${symbol}","name":"X"},"priceUsd":"0.5","liquidity":{"usd":${depth}},"priceChange":{"h24":-5}}`;
  const pairs = (...some: string[]) => `{"pairs":[${some.join(",")}]}`;

  test("a coin with hardly any money in it is nobody's answer", async () => {
    expect(await source(saying({ dexscreener: pairs(pair("WIF", 4000, "a")) })).candles.pool("WIF")).toBeNull();
    const found = await source(saying({ dexscreener: pairs(pair("WIF", 90_000, "a"), pair("wif", 800_000, "b"), pair("WIFE", 9_000_000, "c")) })).candles.pool("$WIF");
    expect(found).toMatchObject({ token: "b", twins: 1, dayChange: -0.05, price: 0.5 });
    const { ear, candles: none } = source(saying({}));
    expect(await none.pool("a/../b?x=1")).toBeNull();
    expect(ear.asked).toEqual([]);
  });

  test("a coin nobody lists is not the same as silence", async () => {
    const meta = '{"universe":[{"name":"BTC"},{"name":"kBONK"},{"name":"HYPE","isDelisted":true}]}';
    expect(await problem(source(saying({ '"meta"': meta, dexscreener: pairs() })).candles.candles(ask("NOPE", null), "1H", null, 5))).toBe("unknownCoin");
    expect(await problem(source(saying({ '"meta"': meta })).candles.candles(ask("NOPE", null), "1H", null, 5))).toBe("noAnswer");
    const { candles: from } = source(saying({ '"meta"': meta }));
    expect([await from.market("bonk"), await from.market("btc"), await from.market("HYPE"), await from.market("a b")]).toEqual([{ name: "kBONK", units: 1000 }, { name: "BTC", units: 1 }, null, null]);
  });

  test("every question about candles is let through, for every span and also for old ones", async () => {
    const hosts = new Set<string>();
    for (const symbol of ["BTC", "PEPE", "USDC", "GRAM", "WIF", "\u9EC4\u91D1", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]) {
      for (const span of ["15m", "1H", "4H", "1D", "1W"] as const) {
        for (const before of [null, Date.parse("2021-03-01T00:00:00.123Z")]) {
          const { ear, candles: from } = source((question) => (question.url.includes("dexscreener") ? [pairs(pair(symbol, 90_000, symbol)), 200] : saying({})(question)));
          await problem(from.candles(ask(symbol, null), span, before, 300));
          expect(ear.refused).toEqual([]);
          for (const host of ear.hosts) hosts.add(host);
        }
      }
    }
    expect([...hosts].sort()).toEqual(["api.dexscreener.com", "api.exchange.coinbase.com", "api.geckoterminal.com", "api.hyperliquid.xyz", "api.kraken.com"]);
  });

  test("old ones are put together page by page", async () => {
    const before = Date.parse("2021-03-01T00:00:00Z"), page = ({ url }: { url: string }) => {
      const { searchParams } = new URL(url), start = Number(searchParams.get("start")), step = Number(searchParams.get("granularity"));
      return Array.from({ length: 300 }, (_, index): Json => JSON.parse(`["${start + index * step}","0.5","3","1","2","7"]`) as Json);
    };
    const { candles: from } = source((question) => (question.url.includes("coinbase") ? [JSON.stringify(page(question)), 200] : saying({})(question)));
    const rows = await from.candles(ask("BTC"), "4H", before, 150);
    expect([rows.length, rows.at(-1)!.time, rows[0]!.volume]).toEqual([150, before - 14_400_000, 28]);
  });

  test("somebody who left is not answered", async () => {
    const left = new AbortController();
    left.abort();
    const { ear, candles: from } = source(saying({}));
    await expect(from.candles(ask("BTC"), "1H", null, 2, left.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(ear.asked).toEqual([]);
  });
});
