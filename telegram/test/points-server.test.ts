import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import { describe, expect, test } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import type { Move } from "../src/engine/activity";
import { realClock } from "../src/engine/clock";
import { at, type Json, list, num } from "../src/engine/json";
import { Opens, openedName } from "../src/engine/opens";
import { type Countable, countable, PointsServer, stateIn, type Told } from "../src/engine/points";
import { makePass } from "../src/engine/points-key";
import { dripOf, fine, full, one, pointsText, smallest } from "../src/ui/points/units";
import type { PointsAsk } from "../src/wallet";
import { PretendStore } from "./pretend-phone";
import { good, PretendPoints, server } from "./pretend-points";
import { sampleEntropy } from "./support";

const pass = makePass(sampleEntropy(), wordlist), visit: PointsAsk = { kind: "visit" };
const moves = (count: number): Countable[] => Array.from({ length: count }, (_, at) => ({ address: `address${at}` }));
const is = (trouble: string) => expect.objectContaining({ name: "PointsError", trouble });
/** How many moves each request brought. The ones that only fetch a code are left out. */
const brought = (wire: PretendPoints) => wire.requests.flatMap(({ url }, at_) => (url.endsWith("/code") ? [] : [list(at(wire.bodies[at_]!, "moves"))?.length ?? 0]));

function phone(wire = new PretendPoints(), who: string | null = "user=1&hash=ab") {
  let now = 1_000_000;
  const clock = { now: () => now, steady: () => now, pause: async () => undefined }, kept: string[] = [];
  const book: Told = { read: async () => [...kept], write: async (told) => void kept.splice(0, kept.length, ...told) };
  const counter = new PointsServer({ url: server, http: wire.http, clock, who: () => who });
  return { wire, kept, later: (by: number) => (now += by), ask: (ask: PointsAsk = visit, some: readonly Countable[] = []) => counter.ask(ask, pass, some, book) };
}

describe("points as numbers", () => {
  test("a third of a point reads well, and nothing is rounded up", () => {
    expect([full, full - 1, one, one - 1, smallest, smallest - 1, 0, 15_984_000].map(pointsText)).toEqual(["0.33", "0.33", "1", "0.99", "0.01", "0", "0", "12.33"]);
    expect(full * 3).toBe(one);
  });

  test("the drip runs to the hundred-thousandth, cut the same way and counted in whole numbers", () => {
    expect([full, full - 1, one, one - 1, smallest, 0, 12, 13, 15_984_000, 160_000].map(fine)).toEqual(["0.33333", "0.33333", "1.00000", "0.99999", "0.01000", "0.00000", "0.00000", "0.00001", "12.33333", "0.12345"]);
    // Far past what a float holds to the unit: one unit short of a whole point stays short.
    expect(fine(one * 6_000_000_000 - 1)).toBe("5999999999.99999");
    expect(fine(one * 6_000_000_000)).toBe("6000000000.00000");
  });

  test("the drip fills for a day and then waits", () => {
    const state = (dripped: number | null) => ({ ...stateIn(good())!, dripped });
    expect(dripOf(state(0), 0)).toBe(0);
    expect(dripOf(state(0), 10)).toBe(50);
    // A unit every fifth of a second, so it can be seen running.
    expect(dripOf(state(0), 10.9)).toBe(54);
    expect(dripOf(state(0), 10.2)).toBe(51);
    expect(dripOf(state(0), 0.19)).toBe(0);
    expect(dripOf(state(3600), 0)).toBe(18_000);
    expect(dripOf(state(86_399), 5)).toBe(full);
    expect(dripOf(state(200_000), 0)).toBe(full);
    // A clock that went backwards takes nothing away.
    expect(dripOf(state(5), -100)).toBe(0);
    expect(dripOf(state(null), 1000)).toBe(0);
  });
});

describe("what the server hears", () => {
  test("addresses, signatures and who Telegram says is asking, and nothing else", async () => {
    const { wire, ask } = phone();
    await ask({ kind: "check", task: "swap" }, [{ address: "one" }, { address: "two", memo: "7" }]);
    expect(wire.paths).toEqual(["/points/code", "/points/check"]);
    const [request, body] = [wire.requests[1]!, wire.bodies[1]!] as [(typeof wire.requests)[number], Record<string, Json>];
    expect(Object.keys(body).sort()).toEqual(["code", "key", "link", "moves", "task", "wallet"]);
    expect([body.wallet, body.key, body.link, body.code, body.task]).toEqual([pass.wallet, pass.key.name, pass.link, "fresh", "swap"]);
    expect(body.moves).toEqual([{ address: "one" }, { address: "two", memo: "7" }]);
    // The server sees the path from the function's own name on.
    const text = `Ryme points request\n/points/check\n${hex.encode(sha256(new TextEncoder().encode(request.body!)))}`;
    expect(ed25519.verify(base64.decode(request.headers!["X-Ryme-Signature"]!), new TextEncoder().encode(text), hex.decode(pass.key.name))).toBe(true);
    expect(request.headers).toEqual({ "X-Ryme-Signature": expect.any(String), "X-Ryme-Telegram": "user=1&hash=ab" });
    // Who is asking stands in that one header: in no address and in no body.
    for (const { url, body: said } of wire.requests) expect(`${url} ${said}`).not.toContain("hash=ab");
    expect(wire.requests[0]!.headers).toBeUndefined();
  });

  test("without Telegram's word there is no header", async () => {
    const { wire, ask } = phone(undefined, null);
    await ask();
    expect(Object.keys(wire.requests[1]!.headers!)).toEqual(["X-Ryme-Signature"]);
  });

  test("a word of Telegram's that is too old is left out from then on, and points go on", async () => {
    const { wire, ask } = phone();
    wire.answers.push([401, { error: "device" }]);
    await ask();
    await ask();
    expect(wire.requests.filter(({ url }) => url.endsWith("visit")).map(({ headers }) => "X-Ryme-Telegram" in headers!)).toEqual([true, false, false]);
  });

  test("the next request uses the code of the last answer, for four minutes", async () => {
    const { wire, ask, later } = phone();
    await ask();
    await ask();
    expect(wire.codes()).toEqual(["fresh", "next"]);
    later(240_000);
    await ask();
    expect(wire.codes()).toEqual(["fresh", "next", "fresh"]);
  });

  test("a code that was too old is replaced, twice at the most", async () => {
    const { wire, ask } = phone();
    wire.answers.push([401, { error: "code" }]);
    await ask();
    expect(wire.paths).toEqual(["/points/code", "/points/visit", "/points/code", "/points/visit"]);
    for (let turn = 0; turn < 3; turn += 1) wire.answers.push([401, { error: "code" }]);
    await expect(ask()).rejects.toEqual(is("refused"));
    expect(wire.paths.filter((path) => path === "/points/visit")).toHaveLength(5);
  });

  test("a move the server has settled is never sent again", async () => {
    const { wire, ask, kept } = phone();
    wire.answers.push([200, good({ told: ["address0", "address2"] })]);
    await ask(visit, moves(3));
    await ask(visit, moves(3));
    expect(brought(wire)).toEqual([3, 1]);
    expect(kept).toEqual(["address0", "address2"]);
  });

  const settling = (from: number, to: number, more: Record<string, Json> = {}) => [200, good({ told: moves(to).slice(from).map(({ address }) => address), ...more })] as const;

  test("a long past goes in parts, and the claim stays a claim", async () => {
    const { wire, ask } = phone();
    wire.answers.push(settling(0, 20, { claimed: "12960" }), settling(20, 40, { balance: "7" }), settling(40, 45, { balance: "9" }));
    const state = await ask({ kind: "claim" }, moves(45));
    expect(wire.paths).toEqual(["/points/code", "/points/claim", "/points/hello", "/points/hello"]);
    expect(brought(wire)).toEqual([20, 20, 5]);
    expect([state.claimed, state.balance]).toEqual([12_960, 9]);
  });

  test("a long past stops when nothing more is settled", async () => {
    const { wire, ask } = phone();
    wire.answers.push(settling(0, 20), settling(0, 0));
    await ask(visit, moves(60));
    expect(brought(wire)).toEqual([20, 20]);
  });

  test("every other answer has its own trouble", async () => {
    const cases = [
      [400, { error: "nothing" }, "nothing"], [429, { error: "wallets" }, "tomorrow"], [429, { error: "busy" }, "offline"], [500, { error: "oops" }, "offline"],
      [401, { error: "signature" }, "refused"], [200, { balance: "1" }, "offline"], [200, good({ balance: "-5" }), "offline"], [200, good({ swaps: num(5) }), "offline"],
    ] as const;
    for (const [status, answer, trouble] of cases) {
      const { wire, ask } = phone();
      wire.answers.push([status, answer as Json]);
      await expect(ask(), JSON.stringify(answer)).rejects.toEqual(is(trouble));
    }
    const { wire, ask } = phone();
    wire.answers.push("silent");
    await expect(ask()).rejects.toEqual(is("offline"));
  });

  test("a task this app can't read is left out, and the rest stays", () => {
    const row = { id: "swap", units: "1296000", goal: "5", reached: "3.2", measure: "dollars", done: false };
    const { tasks, swapped } = stateIn(good({ swapped: "227.68", tasks: [row, { ...row, measure: "moons" }, { ...row, goal: "0" }, { ...row, units: "x" }] }))!;
    expect(tasks).toEqual([{ id: "swap", points: one, goal: 5, reached: 3.2, measure: "dollars", isDone: false }]);
    expect(swapped).toBe(227.68);
    expect(stateIn(good({ now: "90000", drip_from: "1000" }))!.dripped).toBe(89_000);
  });
});

// GRAM goes straight to somebody's own address. The server has no business with it, and 1Click does not know it.
test("only one-time addresses of parts that are over are told", () => {
  const leg = (address: string, state: string, more = {}) => ({ address, state, out: { units: 1n, scale: 0 }, deadline: 0, ...more });
  const move = (kind: string, ...legs: object[]) => ({ kind, legs }) as unknown as Move;
  const swap = move("swap", leg("address-a", "done", { receipt: "{}" }), leg("address-b", "moving"), leg("address-c", "returned", { memo: "9" }), leg("address-d", "held"), leg("address-e", "neverLeft"), leg("address-f", "checking"));
  expect(countable(swap)).toEqual([{ address: "address-a" }, { address: "address-c", memo: "9" }, { address: "address-d" }]);
  // The server refuses a whole request for one address or memo it can't read, and a record from another device can hold any.
  const odd = move("swap", leg("a b", "done"), leg("short", "done"), leg("x".repeat(201), "done"), leg("address-i", "done", { memo: "two words" }), leg("address-j", "done"));
  expect(countable(odd)).toEqual([{ address: "address-j" }]);
  expect(countable(move("nearDeposit", leg("wrap.near", "done")))).toEqual([]);
  expect(countable(move("send", leg("UQfriend", "done", { ton: {} })))).toEqual([]);
  expect(countable(move("swap", leg("UQ1click", "done", { ton: {}, receipt: "{}" })))).toEqual([{ address: "UQ1click" }]);
  expect(countable(move("deposit", leg("address-g", "waiting"), leg("address-h", "expired")))).toEqual([]);
});

describe("one opening a day", () => {
  const start = (notes = new PretendStore(), wire = new PretendPoints(), url: string | null = server) => {
    let now = Date.parse("2026-12-20T10:00:00Z");
    return { notes, wire, later: (by: number) => (now += by), opens: () => new Opens({ url, http: wire.http, clock: { ...realClock, now: () => now }, notes }) };
  };

  test("says that it was in Telegram and nothing else", async () => {
    const { wire, opens, notes } = start();
    await opens().tell();
    expect(wire.paths).toEqual(["/device/open"]);
    expect(wire.requests[0]).toEqual({ url: `${server}/device/open`, method: "POST", body: '{"place":"telegram"}', timeout: 10_000, headers: { "Accept-Language": "en" } });
    // What stays on the phone is a day, in Greenwich.
    expect([...notes.items]).toEqual([[openedName, "2026-12-20"]]);
  });

  test("two in one day are one, also after a new start and at the same moment", async () => {
    const { wire, opens, later } = start(), first = opens();
    await Promise.all([first.tell(), first.tell()]);
    await first.tell();
    await opens().tell();
    expect(wire.requests).toHaveLength(1);
    later(14 * 3_600_000);
    await first.tell();
    expect(wire.requests).toHaveLength(2);
  });

  test("with nobody to hear it the next opening of the day says it", async () => {
    const { wire, opens } = start(), first = opens();
    wire.answers.push("silent");
    await first.tell();
    await first.tell();
    expect(wire.requests).toHaveLength(2);
  });

  test("a phone that keeps no note tells nobody, or it would be told again and again", async () => {
    const { wire, opens, notes } = start();
    notes.isLocked = true;
    await opens().tell();
    notes.isLocked = false;
    notes.isSilent = true;
    await opens().tell();
    expect(wire.requests).toHaveLength(0);
  });

  test("without a server nothing is sent", async () => {
    const { wire, opens, notes } = start(undefined, undefined, null);
    await opens().tell();
    expect([wire.requests.length, notes.items.size]).toEqual([0, 0]);
  });
});
