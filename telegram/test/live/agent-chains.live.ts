import { beforeAll, expect, test } from "vitest";
import { allowed, services , readsOnly } from "../../../server/supabase/functions/look/hosts";
import type { Chain } from "../../src/agent/chains/chain";
import { ChainScout } from "../../src/agent/chains/scout";
import { candleSpans } from "../../src/agent/contract";
import { Candles } from "../../src/agent/market/candles";
import { chartFacts, factsText } from "../../src/agent/market/chart-facts";
import { latestNews } from "../../src/agent/market/news";
import { type Look, Web } from "../../src/agent/web";
import { exactText } from "../../src/amount";
import { realClock } from "../../src/engine/clock";
import { NoAnswer, realHttp } from "../../src/engine/http";
import { replay, samples } from "../agent/chain-tape";

/**
 * What the assistant looks up, asked of the real services: one transaction for each family of chains, some addresses, candles and news. Ryme's server is played here by asking the service itself,
 * once its list has said yes. Nobody's key, nothing but questions about what is public. Run: npm run test:live
 */
const rows: string[] = [], hosts = new Map<string, Map<string, number>>();
const note = (line: string) => void rows.push(line);
const count = (host: string, what: string) => { const seen = hosts.get(host) ?? new Map<string, number>(); hosts.set(host, seen.set(what, (seen.get(what) ?? 0) + 1)); };

const look: Look = async ({ to, path, body, timeout }) => {
  if (!allowed(to, body === null ? "GET" : "POST", path, body === null ? 0 : new TextEncoder().encode(body).length) || !readsOnly(to, body)) {
    count(to, `NOT LET THROUGH ${path.slice(0, 80)}`);
    throw new Error(`not on the list: ${to}${path}`);
  }
  try {
    const answer = await fetch(services[to]!.origin + path, {
      method: body === null ? "GET" : "POST", body, redirect: "manual", signal: AbortSignal.timeout(timeout),
      headers: { Accept: "application/json, application/rss+xml;q=0.9, */*;q=0.5", "User-Agent": "CFNetwork", ...(body === null ? {} : { "Content-Type": "application/json" }) },
    });
    const bytes = new Uint8Array(await answer.arrayBuffer());
    count(to, String(answer.status));
    return { status: answer.status, body: bytes };
  } catch {
    count(to, "silent");
    throw new NoAnswer();
  }
};
const web = new Web(async (request) => {
  const host = new URL(request.url).host;
  return realHttp(request).then((answer) => { count(host, String(answer.status)); return answer; }, (error: unknown) => { count(host, "silent"); throw error as Error; });
}, look, realClock);
const scout = new ChainScout(web);

beforeAll(() => () => {
  for (const [host, seen] of [...hosts].sort()) note(`${host}: ${[...seen].map(([what, times]) => `${what} x${times}`).join(", ")}`);
  process.stdout.write(`\n${rows.map((row) => `LIVE ${row}`).join("\n")}\n`);
});

test.each(["eth-swap", "sol-pump", "near-intents", "btc", "ltc", "doge", "bch", "zec-open", "cardano", "tron-usdt", "xrp-payment", "ton-swap", "stellar-payment", "sui", "aptos", "hyperliquid-order"])("%s is told as it was on the day it was written down", async (name) => {
  const [, chain, hash] = samples.find(([one]) => one === name)!, begun = performance.now(), now = await scout.look(hash, chain), took = Math.round(performance.now() - begun), then = await new ChainScout(replay(name).web).look(hash, chain);
  if (now.kind !== "transaction" || then.kind !== "transaction") throw new Error("an address");
  note(`${name} ${took} ms | ${now.story.sentence} | fee ${now.story.fee ? `${exactText(now.story.fee)} ${now.story.feeSymbol}` : "?"} | ${now.story.unknowns.join(" ")}`);
  const moves = (story: typeof now.story) => story.changes.map((one) => `${one.owner} ${exactText(one.amount)} ${one.symbol}`).sort();
  expect(moves(now.story)).toEqual(moves(then.story));
  expect([now.story.sentence, now.story.date]).toEqual([then.story.sentence, then.story.date]);
});

test("a hash that could be on many chains is found on its own", async () => {
  for (const [hash, chain] of [[samples.find(([one]) => one === "base-swap")![2], "base"], [samples.find(([one]) => one === "ltc")![2], "ltc"]] as const) {
    const begun = performance.now(), found = await scout.look(hash);
    note(`${hash.slice(0, 10)} ${Math.round(performance.now() - begun)} ms | found on ${found.story.network.name}`);
    expect(found.story.network.id).toBe(chain);
  }
});

test.each<[string, Chain | null, string]>([
  ["evm", null, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"], ["near", null, "root.near"], ["tron", null, "TBFmrL1qTerJJzY6LCk1cMGzL7NoDfF5Wk"], ["btc", null, "bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772"], ["ton", null, "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"],
  ["hyperliquid", "hyperliquid", "0xdd3546c1b55359adbf0f7626b5dfa0b6733e9244"],
])("the address of %s is read", async (name, chain, address) => {
  const begun = performance.now(), found = await scout.look(address, chain);
  if (found.kind !== "address") throw new Error("a transaction");
  const { story } = found;
  note(`place ${name} ${Math.round(performance.now() - begun)} ms | ${story.network.name} ${story.name ?? "-"} | ${story.holdings.map((one) => `${exactText(one.amount).slice(0, 12)} ${one.symbol} $${one.worth ?? "?"}`).join("; ")} | also ${story.alsoOn.map((one) => one.name).join(", ")} | ${story.recent.map((one) => one.sentence).join(" ")} | ${story.warnings.join(" ")}`);
  expect(story.holdings.length + story.recent.length).toBeGreaterThan(0);
});

test("a swap is found by its one-time address", async () => {
  const found = await scout.look("https://explorer.near-intents.org/transactions/0x5d4A8B7d32f42C6a1aFC0a55867ad17C2278e86C");
  note(`deposit | ${found.kind === "transaction" ? found.story.sentence : "?"}`);
  expect(found.kind).toBe("transaction");
});

test.each([["BTC", "BTC"], ["GRAM", "GRAM"], [null, "WIF"]])("every span of %s (%s) has candles", async (coin, symbol) => {
  const candles = new Candles(web);
  for (const span of candleSpans) {
    const found = await candles.candles({ coin, symbol, name: symbol, span, drawings: [] }, span, null, 120), facts = chartFacts(found);
    note(`candles ${symbol} ${span} ${found.length} last ${found.at(-1)!.close} trend ${facts?.trend ?? "-"}`);
    expect(found.length).toBeGreaterThanOrEqual(20);
    expect(found.every((one, index) => one.high >= one.low && one.low > 0 && (index === 0 || one.time > found[index - 1]!.time))).toBe(true);
    if (symbol === "BTC" && span === "1H") note(`facts\n${factsText(facts!, symbol, span)}`);
  }
});

test("the papers answer", async () => {
  for (const subject of [null, { symbol: "ZEC", name: "Zcash" }, { symbol: "NEAR", name: "NEAR" }]) {
    const items = await latestNews(web, subject);
    for (const item of items) note(`news ${subject?.symbol ?? "all"} | ${item.source} | ${item.title.slice(0, 90)} | ${item.summary?.slice(0, 50) ?? "-"}`);
    expect(items.length).toBeGreaterThan(0);
  }
});
