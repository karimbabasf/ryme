import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { services } from "../../../server/supabase/functions/look/hosts";
import { type Chain, chains } from "../../src/agent/chains/chain";
import { pastPrices } from "../../src/agent/chains/prices";
import { ChainScout } from "../../src/agent/chains/scout";
import { directHosts, makeLook, throughHosts, WebTrouble } from "../../src/agent/web";
import { NoAnswer, realHttp } from "../../src/engine/http";
import { Ear, samples, Ticks } from "./chain-tape";
import { friend, solana } from "./support";

// WebTests.swift. The door every question goes out by.

/** What an answer was, or why there was none. */
const said = (asked: Promise<unknown>): Promise<unknown> => asked.then(() => "answered", (error: unknown) => (error instanceof WebTrouble ? error.message : error instanceof NoAnswer ? "no answer" : error));

/** A clock that stands still unless somebody waits. */
class HandClock extends Ticks {
  at = 0;
  override steady(): number {
    return this.at;
  }
  override pause(milliseconds: number): Promise<void> {
    this.at += milliseconds;
    return Promise.resolve();
  }
}

test.each([
  "http://mempool.space/api/tx/1", "https://mempool.space.evil.example/api", "https://evil.example/", "https://mempool.space:8443/api", "https://user@mempool.space/api", "ftp://mempool.space/x", "https://MEMPOOL.space.evil.example",
  "//mempool.space/api", "https://127.0.0.1/", "file:///etc/passwd", "https://mempool.space@evil.example/", "",
  // And what only a browser reads its own way.
  "https://mempool.space\\@evil.example/", "https://mempool.space?x=1", "https://mempool.space#/", "https:/mempool.space/api", " https://mempool.space/api", "https://mempool.space./api", "https://mempool.space%2eevil.example/", "https://constructor/",
])("%s is not asked: only the listed hosts, over https", async (address) => {
  const ear = new Ear(() => ["{}", 200]);
  expect(await said(ear.web.get(address))).toBe("notListed");
  expect(ear.asked).toEqual([]);
});

test("an answer is kept for a minute and no longer", async () => {
  const clock = new HandClock(), ear = new Ear(() => ['{"a":1}', 200], clock), ask = () => ear.web.get("https://mempool.space/api/a");
  for (let time = 0; time < 5; time += 1) await ask();
  expect(ear.asked.length).toBe(1);
  clock.at += 61_000;
  await ask();
  expect(ear.asked.length).toBe(2);
  ear.web.forget();
  await ask();
  expect(ear.asked.length).toBe(3);
});

test("no more than two hundred answers are kept, and no big one", async () => {
  const ear = new Ear(({ url }) => [url.endsWith("big") ? `"${"a".repeat(1_000_000)}"` : "1", 200]), ask = (name: string | number) => ear.web.get(`https://mempool.space/${name}`, { keep: 1e9 });
  for (let name = 0; name <= 200; name += 1) await ask(name);
  await ask(200);
  expect(ear.asked.length).toBe(201);
  await ask(0);
  expect(ear.asked.length).toBe(202);
  await ask("big");
  await ask("big");
  expect(ear.asked.length).toBe(204);
});

test("each host is asked at its own pace", async () => {
  const clock = new HandClock(), ear = new Ear(() => ["{}", 200], clock);
  // Four at once and then two a second, and two at once and then one a second.
  for (let index = 0; index < 5; index += 1) await ear.web.get(`https://horizon.stellar.org/${index}`, { keep: 0 });
  for (let index = 0; index < 6; index += 1) await ear.web.get(`https://tonapi.io/${index}`, { keep: 0 });
  expect(clock.at).toBeGreaterThanOrEqual(4000);
  expect(ear.asked.length).toBe(11);
  // Nobody waits ten seconds for a turn: the next service is asked instead.
  for (let index = 0; index < 3; index += 1) await ear.web.get(`https://api.blockchain.info/${index}`, { keep: 0 });
  expect(await said(ear.web.get("https://api.blockchain.info/4", { keep: 0 }))).toBe("busy");
  expect(ear.asked.length).toBe(14);
});

test("a service that asks for rest gets it", async () => {
  const address = "https://mempool.space/api/a", clock = new HandClock(), busy = new Ear(() => ["", 429], clock);
  expect(await said(busy.web.get(address))).toBe("busy");
  // The next one waits as well.
  await said(busy.web.get(address));
  expect(clock.at).toBe(200);
  expect(await said(new Ear(() => ["", 500]).web.get(address))).toBe("refused 500");
  expect(await said(new Ear(() => ["<html>", 200]).web.get(address))).toBe("unreadable");
  expect(await said(new Ear().web.get(address))).toBe("no answer");
});

test("an answer of any size but too big is taken", async () => {
  const of = (size: number) => said(new Ear(() => ["1".padEnd(size), 200]).web.get("https://mempool.space/api/a"));
  expect([await of(4_000_000), await of(4_000_001)]).toEqual(["answered", "unreadable"]);
});

/** The real ways out, over a server on this Mac. A page can't see where a redirect leads, so one is no answer at all, and Swift sees its 302. */
describe("the real ways out", () => {
  const seen: { path: string; headers: Record<string, unknown>; body: string }[] = [];
  let server: Server, home = "";
  beforeAll(async () => {
    server = createServer((request, answer) => {
      let body = "";
      request.on("data", (part: Buffer) => { body += part.toString(); }).on("end", () => {
        seen.push({ path: request.url ?? "", headers: request.headers, body });
        if (request.url?.includes("redirect")) answer.writeHead(302, { Location: `${home}/evil` }).end();
        else if (request.url?.includes("silent")) request.socket.destroy();
        else answer.writeHead(200, { "Set-Cookie": "a=b" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    home = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  test("no redirect is followed, and silence is no answer", async () => {
    const ask = (path: string) => realHttp({ url: `${home}/${path}`, method: "GET", body: null, timeout: 2000 });
    expect((await ask("fine")).status).toBe(200);
    expect([await said(ask("redirect")), await said(ask("silent"))]).toEqual(["no answer", "no answer"]);
    const through = (path: string) => makeLook(`${home}/${path}`, async () => ({}))({ to: "decrypt.co", path: "/feed", body: null, timeout: 2000 });
    expect((await through("fine")).status).toBe(200);
    expect([await said(through("redirect")), await said(through("silent"))]).toEqual(["no answer", "no answer"]);
    expect(seen.some(({ path }) => path.includes("evil"))).toBe(false);
  });

  test("Ryme's server gets the name of the service, the path, the body and who asks, and nothing else", async () => {
    seen.length = 0;
    const look = makeLook(home, async () => ({ Authorization: "me" }));
    await look({ to: "eth.drpc.org", path: "/", body: '{"id":1}', timeout: 2000 });
    await look({ to: "decrypt.co", path: "/feed", body: null, timeout: 2000 });
    expect(seen.map(({ path, body }) => [path, JSON.parse(body) as unknown])).toEqual([["/look", { to: "eth.drpc.org", path: "/", body: '{"id":1}' }], ["/look", { to: "decrypt.co", path: "/feed" }]]);
    for (const { headers } of seen) {
      expect(headers.authorization).toBe("me");
      for (const name of ["cookie", "referer", "origin"]) expect(headers[name]).toBeUndefined();
    }
  });
});

describe("the two lists", () => {
  test("what goes through Ryme's server is what it lets through, and the other way around", () => {
    expect([...throughHosts].sort()).toEqual(Object.keys(services).sort());
  });

  test("what the page asks by itself is what its own rules let it reach", () => {
    const rules = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as { headers: { headers: { key: string; value: string }[] }[] };
    const policy = rules.headers.flatMap((one) => one.headers).filter((one) => one.key === "Content-Security-Policy");
    expect(policy.length).toBe(1);
    const reach = policy[0]!.value.split(";").map((part) => part.trim().split(" ")).find(([name]) => name === "connect-src")!.slice(1).filter((one) => one !== "'self'" && !/^(?:https|wss):\/\/[a-z0-9]+\.supabase\.co$/.test(one));
    expect([...directHosts].sort()).toEqual(reach.map((one) => one.replace(/^https:\/\//, "")).sort());
    expect(reach.every((one) => one.startsWith("https://"))).toBe(true);
  });

  test("no service is on both", () => {
    expect(directHosts.filter((host) => throughHosts.includes(host))).toEqual([]);
  });
});

/** The recorded answers are held to the list in chains.test.ts. This is every other question a reader has, also the ones for when the first service is silent. */
test("every question of every reader is let through by Ryme's server", async () => {
  const places: Record<Chain, string> = {
    eth: friend, base: friend, arb: friend, op: friend, pol: friend, avax: friend, bsc: friend, hyperliquid: friend, sol: solana, near: "some-body_1.tg", btc: "bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772", ltc: "LcHKy7Ms6pAqAtY7RQ4FzFpEbMwFJWFAAa",
    doge: "D9V4g3kff9Tye6CPsAQkYJJyGpqVYqmtPm", bch: "qrg53qfw83llyxgjw9haavay3qrg53qfw83llyxgjw", zec: "t1SzbuFRuPa5upV6c9ZgKb9V7fxn2b8NAKg", tron: "TBFmrL1qTerJJzY6LCk1cMGzL7NoDfF5Wk", xrp: "rrrrrrrrrrrrrrrrrrrrrhoLvTp",
    ton: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs", stellar: `G${"A".repeat(55)}`, cardano: `addr1q${"a".repeat(97)}`, sui: `0x${"a".repeat(64)}`, aptos: `0x${"a".repeat(64)}`,
  };
  const long = Array.from({ length: 12 }, (_, index) => `0x${index.toString(16).padStart(64, "a")}::${"m".repeat(64)}::${"N".repeat(64)}`), asked = new Set<string>();
  const contract = `{"result":{"from":"${friend}","to":"${friend}","input":"0x12345678","hash":"0x${"a".repeat(64)}","value":"0x1","blockNumber":"0x10","nonce":"0x1","logs":[]}}`;
  for (const says of [undefined, () => [contract, 200] as const, () => ["{}", 200] as const, () => ['{"data":{"account_transactions":[{"transaction_version":"123"}]}}', 200] as const]) {
    const ear = new Ear(says), scout = new ChainScout(ear.web);
    for (const chain of chains) {
      const reader = scout.reader(chain), hash = samples.find(([, one]) => one === chain)![2], address = places[chain];
      await Promise.all([reader.transaction(hash, chain), reader.place(address, chain), reader.latest(address, chain, 3), reader.tokens?.(chain === "sui" ? long : chain === "near" ? [address, "nep141:usdt.tether-token.near"] : [address], chain), reader.tags?.([address, "x"], chain), scout.dangers(address, chain)].map((one) => Promise.resolve(one).catch(() => null)));
    }
    expect(ear.refused).toEqual([]);
    for (const host of ear.hosts) asked.add(host);
  }
  // All but the ones for candles, news and the proof of the model's machine.
  const others = ["near.drpc.org", "api.kraken.com", "api.exchange.coinbase.com", "api.geckoterminal.com", "coins.llama.fi", "api.dexscreener.com", "www.theblock.co", "decrypt.co", "blockworks.com", "cointelegraph.com", "thedefiant.io", "crypto.news", "news.google.com",
    "api.trustedservices.intel.com", "certificates.trustedservices.intel.com", "github.com"];
  expect([...directHosts, ...throughHosts].filter((host) => !asked.has(host) && !others.includes(host))).toEqual([]);
});

describe("what coins were worth", () => {
  const worth = (coins: string) => new Ear(() => [`{"coins":${coins}}`, 200]);

  test("a price that nobody is sure of is no price", async () => {
    const ear = worth('{"a:1":{"price":2,"confidence":0.49},"a:2":{"price":3,"confidence":0.5},"a:3":{"price":4},"a:4":{"price":0},"a:5":{"price":-1,"confidence":1},"a:6":{"price":1e999},"a:7":{"price":"none"}}');
    expect([...await pastPrices(ear.web, ["a:1"], null)].map(([key, one]) => [key, one.price])).toEqual([["a:2", 3], ["a:3", 4]]);
  });

  test("sixty at most, the app's own first, and a name without end takes nobody's price along", async () => {
    const ear = worth("{}"), types = Array.from({ length: 80 }, (_, index) => `sui:0x${String(index).padStart(64, "0")}::${"m".repeat(64)}::${"N".repeat(64)}`);
    await pastPrices(ear.web, [`sui:0x1::a::${"B".repeat(9000)}`, `sui:0x1::lp::LP<${"0x2::sui::SUI, ".repeat(40)}>`, "near:\u9EC4\u91D1", ...types, "coingecko:bitcoin"], null);
    expect(ear.refused).toEqual([]);
    expect(ear.asked.length).toBe(2);
    expect(ear.asked[0]!.url).toContain("/current/coingecko:bitcoin,near:%E9%BB%84%E9%87%91,");
    expect(ear.asked.map(({ url }) => url.split(",").length)).toEqual([30, 30]);
  });

  test("the time asked for is the past one only when it is ten minutes old", async () => {
    const ear = worth("{}"), now = ear.web.clock.now();
    await pastPrices(ear.web, ["coingecko:bitcoin"], now - 500_000);
    await pastPrices(ear.web, ["coingecko:bitcoin"], now - 700_000);
    expect(ear.asked.map(({ url }) => url.split("/prices/")[1]!.split("/")[0])).toEqual(["current", "historical"]);
  });
});
