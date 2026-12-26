import { decodeSignedTransaction } from "@near-js/transactions";
import { base64, hex } from "@scure/base";
import { describe, expect, it, test } from "vitest";
import { type Amount, amount, exactText, isZero } from "../src/amount";
import { isLegOpen, type Leg, type Move, type State, stateOf } from "../src/engine/activity";
import { type BalanceSheet, type Part, readSheet, rowsOf, writeSheet } from "../src/engine/balances";
import { days, fromIso, iso, minutes } from "../src/engine/clock";
import { coin, gramAsset } from "../src/engine/coins";
import { aboveFloor, checkDeposit, depositState, leastDeposit } from "../src/engine/deposit";
import { type Http, NoAnswer, Unreadable } from "../src/engine/http";
import { at, type Json, maxUnits, num, stableText, text } from "../src/engine/json";
import { Ledger } from "../src/engine/ledger";
import { makeLocks } from "../src/engine/locks";
import { leastNear, outcomeOf, stillHolds, waitingAt } from "../src/engine/near-deposit";
import { NearRefused, NearRpc } from "../src/engine/near-rpc";
import { signNearDeposit } from "../src/engine/near-transaction";
import { type NetworkId } from "../src/engine/networks";
import { Refused } from "../src/engine/one-click";
import { Hyperliquid } from "../src/engine/prices";
import { readQuote } from "../src/engine/quote";
import { refusal, split } from "../src/engine/spend";
import { MoveStore, NotSaved } from "../src/engine/store";
import { total } from "../src/engine/units";
import { spendRefused } from "./engine";
import { eth, PretendNetwork, setting, Venue } from "./pretend-network";
import { PretendPhone } from "./pretend-phone";
import { fixture, requestOf, sampleKeys, says, some } from "./support";

const random = (top: bigint): bigint => BigInt(`0x${hex.encode(crypto.getRandomValues(new Uint8Array(20)))}`) % (top + 1n);
const hold = (asset: string, units: bigint, scale = 6): Part => ({ asset, amount: amount(units, scale) });

describe("spending a coin held in several places", () => {
  it("takes one that covers it, and the preferred one first", () => {
    const parts = [hold("a", 50n), hold("b", 90n), hold("c", 70n)];
    expect(split(parts, amount(40n, 6), [])).toEqual([hold("b", 40n)]);
    expect(split(parts, amount(40n, 6), ["c", "a"])).toEqual([hold("c", 40n)]);
    expect(split(parts, amount(60n, 6), ["a"])).toEqual([hold("b", 60n)]);
  });

  it("always adds up, over 60,000 random cases: never over the amount or a holding, and none left out", () => {
    let checked = 0;
    for (let round = 0; round < 60_000; round += 1) {
      const scales = Array.from({ length: 1 + Math.floor(Math.random() * 5) }, () => [6, 8, 18][Math.floor(Math.random() * 3)]!), top = 18;
      const parts = scales.map((scale, index) => hold(String(index), random(10n ** BigInt(Math.floor(Math.random() * (scale + 7)))), scale));
      const held = total(parts.map((one) => one.amount), top)!;
      if (isZero(held)) continue;
      const wanted = amount(Math.random() < 0.3 ? held.units : 1n + random(held.units - 1n), top);
      let shares: Part[];
      try {
        shares = split(parts, wanted, ["0"]);
      } catch (error) {
        // Less than one unit of the only asset that could pay.
        expect(error).toEqual(spendRefused("nothingToSpend"));
        continue;
      }
      const sum = total(shares.map((one) => one.amount), top)!.units;
      expect(sum <= wanted.units && wanted.units - sum < 10n ** BigInt(top - Math.min(...scales)) * BigInt(parts.length)).toBe(true);
      for (const share of shares) expect(!isZero(share.amount) && share.amount.units <= parts.find((one) => one.asset === share.asset)!.amount.units).toBe(true);
      expect(new Set(shares.map((one) => one.asset)).size).toBe(shares.length);
      if (wanted.units === held.units) expect(sum).toBe(held.units);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(40_000);
  });

  it("refuses more than there is, nothing at all, and less than one unit", () => {
    const parts = [hold("a", 50n), hold("b", 49n)];
    expect(() => split(parts, amount(100n, 6), [])).toThrow(spendRefused("notEnough"));
    expect(() => split(parts, amount(0n, 6), [])).toThrow(spendRefused("nothingToSpend"));
    expect(() => split(parts, amount(1n, 18), [])).toThrow(spendRefused("nothingToSpend"));
  });

  /** 1Click's words, recorded on 2026-12-19, and what they mean here. */
  it("knows what 1Click means when it refuses", () => {
    const means = (words: string, status = 400) => refusal(new Refused(status, words), 6);
    expect(means("Amount is too low for bridge, try at least 301509")).toEqual({ kind: "tooSmall", least: amount(301_509n, 6) });
    expect(means("Failed to get quote")).toEqual({ kind: "noPrice" });
    expect(means("No liquidity available")).toEqual({ kind: "noPrice" });
    expect(means("Quoting for this pair is not available")).toEqual({ kind: "noPrice" });
    expect(means("recipient is not valid")).toEqual({ kind: "badAddress" });
    expect(means("Internal server error")).toBeNull();
    expect(means("Amount is too low for bridge, try at least 1", 500)).toBeNull();
    // A number written another way is not guessed at.
    for (const odd of ["0.5", "1,000", "1_000", "soon", "-5", "9".repeat(41)]) expect(means(`Amount is too low for bridge, try at least ${odd}`), odd).toEqual({ kind: "tooSmall", least: null });
  });
});

describe("a deposit", () => {
  const now = 1_797_665_415_000;
  const leg = (state: State): Leg => ({ address: "a", out: amount(160_000n, 6), deadline: now + days(1), closes: now + days(4), state });

  test.each([[150_000n, 6, 160_000n], [1_980_000n, 6, 2_000_000n], [2212n, 8, 2300n], [1n, 6, 1100n], [0n, 18, 1_100_000_000_000n]])("lifts a floor of %d at %i decimals to %d", (floor, scale, least) => {
    expect(aboveFloor(floor, scale)).toBe(least);
    expect((least * 99n) / 100n >= floor).toBe(true);
  });

  it("finds the floor in 1Click's own words", async () => {
    const asked: bigint[] = [], no = (words: string) => new Refused(400, words);
    const least = await leastDeposit(6, async (units) => {
      asked.push(units);
      if (units < 151_516n) throw no("Amount is too low for bridge, try at least 150000");
    });
    expect([least, asked]).toEqual([160_000n, [1n, 160_000n]]);
    await expect(leastDeposit(8, async () => Promise.reject(no("No liquidity available")))).rejects.toThrow(spendRefused("noPrice"));
    await expect(leastDeposit(8, async () => Promise.reject(new NoAnswer()))).rejects.toThrow(NoAnswer);
  });

  it("has a state for every word 1Click says", () => {
    const soon = now + minutes(1), late = now + days(1) + 1000;
    expect(depositState("waiting", leg("waiting"), soon)).toBe("waiting");
    expect(depositState("waiting", leg("waiting"), late)).toBe("expired");
    expect(depositState(null, leg("moving"), late)).toBe("moving");
    expect(depositState("seen", leg("expired"), late)).toBe("moving");
    expect(depositState("short", leg("waiting"), soon)).toBe("short");
    expect(depositState("failed", leg("moving"), soon)).toBe("held");
    expect(depositState("done", leg("moving"), soon)).toBe("done");
    // A refund goes to the balance too, so it is an arrival.
    expect(depositState("refunded", leg("short"), soon)).toBe("done");
    expect([isLegOpen(leg("expired"), late), isLegOpen(leg("expired"), now + days(5))]).toEqual([true, false]);
  });

  it("has its quote checked before the address is shown", () => {
    const answer = fixture("quote-deposit"), signed = fromIso(text(at(answer, "timestamp")))!, request = requestOf(at(answer, "quoteRequest")), venue = new Venue();
    const check = (path: string[], value: Json | undefined, network: NetworkId = "base") => () =>
      checkDeposit(readQuote(venue.sign(setting(answer, path, value)), request, signed, venue.publicKey), network, signed);
    const refused = (problem: string, field: string | null = null) => expect.objectContaining({ problem, field });
    check(["correlationId"], "x")();
    expect(check(["correlationId"], "x", "sol")).toThrow(refused("strangeAddress"));
    expect(check(["correlationId"], "x", "stellar")).toThrow(refused("strangeAddress"));
    expect(check(["quote", "depositMemo"], "1234")).toThrow(refused("strangeAddress"));
    expect(check(["quote", "deadline"], iso(signed + minutes(29)))).toThrow(refused("missing", "deadline"));
    expect(check(["quote", "deadline"], undefined)).toThrow(refused("missing", "deadline"));
    expect(check(["quote", "amountOutUsd"], "0.1")).toThrow(expect.objectContaining({ trouble: expect.objectContaining({ kind: "tooMuchLoss" }) }));
  });
});

describe("plain NEAR", () => {
  /** 0.15 NEAR stays for the gas, which is paid up front, and registering with wrap.near costs 0.00125 once. */
  it("is worth bringing in above what stays for fees", async () => {
    const net = new PretendNetwork(), me = sampleKeys().near.hex, rpc = new NearRpc(net.http, net.clock);
    const waiting = async (near: string | null) => {
      net.accounts.delete(me);
      if (near !== null) net.accounts.set(me, some(near, 24).units);
      const found = await waitingAt(rpc, me);
      return found && exactText(amount(found.plain + found.wrapped, 24));
    };
    expect(await waiting(null)).toBeNull();
    expect(await waiting("0.1599")).toBeNull();
    expect(await waiting("0.16")).toBe("0.01");
    net.isRegistered = false;
    expect(await waiting("0.16")).toBeNull();
    expect(await waiting("1")).toBe("0.84875");
    // What the receive page asks for is enough, also the first time.
    expect(await waiting(exactText(amount(leastNear, 24)))).not.toBeNull();
    net.wrapped = some("2", 24).units;
    // After an attempt that gave everything back there is still enough for the next one.
    expect(await waiting("0.149")).toBe("2");
    expect(await waiting("0.12")).toBeNull();
    net.silent = new Set(["free.rpc.fastnear.com", "near.drpc.org"]);
    await expect(waiting("1")).rejects.toThrow(NoAnswer);
  });

  it("is still here when too little gas is beside it to try again", async () => {
    const net = new PretendNetwork(), me = sampleKeys().near.hex, rpc = new NearRpc(net.http, net.clock), two = some("2", 24).units;
    net.accounts.set(me, some("0.05", 24).units);
    net.wrapped = two;
    expect([await waitingAt(rpc, me), await stillHolds(two, rpc, me)]).toEqual([null, true]);
    net.wrapped = 0n;
    expect(await stillHolds(two, rpc, me)).toBe(false);
    // Another wallet with the same words paid a fee since.
    net.accounts.set(me, some("2.149", 24).units);
    expect(await stillHolds(two, rpc, me)).toBe(true);
  });

  it("leaves enough for the gas NEAR takes up front, whatever is in the account", async () => {
    const net = new PretendNetwork(), keys = sampleKeys().near, rpc = new NearRpc(net.http, net.clock);
    // min_gas_purchase_price: 0.001 NEAR for each Tgas a transaction may use (protocol 89). Every byte and action costs a little more, under 5 Tgas.
    const perTgas = some("0.001", 24).units;
    for (const isRegistered of [true, false]) for (const [near, wrapped] of [["0.17", "0"], ["5", "0"], ["5000", "0"], ["0.126", "1"]] as const) {
      net.isRegistered = isRegistered;
      net.wrapped = some(wrapped, 24).units;
      net.accounts.set(keys.hex, some(near, 24).units);
      const waiting = (await waitingAt(rpc, keys.hex))!, { actions } = decodeSignedTransaction(base64.decode(signNearDeposit(waiting, keys.hex, 1n, new Uint8Array(32), keys).bytes)).transaction;
      const gas = actions.reduce((sum, { functionCall }) => sum + functionCall!.gas, 0n) / 1_000_000_000_000n, deposits = actions.reduce((sum, { functionCall }) => sum + functionCall!.deposit, 0n);
      expect(some(near, 24).units - deposits - (gas + 5n) * perTgas, `${near}, ${wrapped}, ${isRegistered}`).toBeGreaterThanOrEqual(0n);
    }
  });

  it("says what its transaction did", () => {
    const outcome = (status: Json) => outcomeOf({ status }, 5n), value = (said: string): Json => ({ SuccessValue: base64.encode(new TextEncoder().encode(said)) });
    expect(outcome(value('"5"'))).toBe("done");
    // intents.near took none, or only some, and the rest went back to the NEAR address.
    expect(outcome(value('"0"'))).toBe("returned");
    expect(outcome(value('"4"'))).toBe("returned");
    expect(outcome({ Failure: { ActionError: { index: num(0) } } })).toBe("returned");
    expect([outcome("Started"), outcome(value("")), outcomeOf({}, 5n)]).toEqual([null, null, null]);
  });
});

describe("what intents.near says", () => {
  const answering = (result: Json) => {
    const http: Http = async () => ({ status: 200, body: new TextEncoder().encode(stableText({ jsonrpc: "2.0", id: "1", result })) });
    return new Ledger(new NearRpc(http, new PretendNetwork().clock));
  };
  const bytes = (value: Json): Json => ({ result: [...new TextEncoder().encode(stableText(value))].map((byte) => num(byte)) });

  it("is read page by page, and an empty account is an answer", async () => {
    const net = new PretendNetwork(), ledger = new Ledger(new NearRpc(net.http, net.clock));
    expect([await ledger.assets("a"), (await ledger.balances("a", [])).size]).toEqual([{ ids: [], isAll: true }, 0]);
    for (let index = 0; index < 420; index += 1) net.holdings.set(`nep141:token-${index}.near`, BigInt(index + 1));
    net.requests.length = 0;
    const { ids, isAll } = await ledger.assets("a"), held = await ledger.balances("a", ids);
    expect([ids.length, isAll, held.size, held.get("nep141:token-419.near"), net.requests.length]).toEqual([420, true, 420, 420n, 4]);
    // And not for ever: anybody can put things there.
    for (let index = 420; index < 2000; index += 1) net.holdings.set(`nep141:token-${index}.near`, 1n);
    net.requests.length = 0;
    expect([await ledger.assets("a").then((some) => [some.ids.length, some.isAll]), net.requests.length]).toEqual([[500, false], 2]);
  });

  /** Anything that is not a whole, readable answer throws. None of these may look like an empty balance. */
  it("is never an empty balance when it is broken", async () => {
    const broken: Json[] = [{}, { result: "x" }, { error: "wasm execution failed", result: [] }, bytes(null), bytes({ x: num(1) }), bytes([{ token: "a" }]), { result: [num(300)] }, { result: [num(123)] }];
    for (const answer of broken) {
      await expect(answering(answer).assets("a"), stableText(answer)).rejects.toThrow();
      await expect(answering(answer).balances("a", ["x"]), stableText(answer)).rejects.toThrow();
    }
    for (const held of [["5"], ["5", "-1"]]) await expect(answering(bytes(held)).balances("a", ["x", "y"])).rejects.toThrow(Unreadable);
    await expect(answering(bytes("25281")).salt()).rejects.toThrow(Unreadable);
    await expect(answering(bytes("false")).accepts(Uint8Array.of(1, 2, 3, 4), "x")).rejects.toThrow(Unreadable);
  });

  it("is asked for again when the service is busy, at the other node too, and not after an error", async () => {
    const asked: string[] = [], { clock } = new PretendNetwork(), reply = (status: number, body: string) => ({ status, body: new TextEncoder().encode(body) });
    const patient = new NearRpc(async ({ url }) => {
      asked.push(new URL(url).host);
      return asked.length < 3 ? reply(429, "") : reply(200, `{"result":{"amount":"7"}}`);
    }, clock);
    expect(await patient.account("a")).toBe(7n);
    expect(asked).toEqual(["free.rpc.fastnear.com", "near.drpc.org", "free.rpc.fastnear.com"]);
    // dRPC's own words when a question takes it longer than two seconds. Not NEAR's, so not an answer.
    let turn = 0;
    const gateway = new NearRpc(async () => (turn++ === 1 ? reply(408, `{"error":{"message":"Request timeout on the free plan, please upgrade to paid plan","code":30}}`) : turn < 3 ? reply(502, "<html>") : reply(200, `{"result":{"amount":"7"}}`)), clock);
    expect([await gateway.account("a"), turn]).toEqual([7n, 3]);
    let count = 0;
    const refused = new NearRpc(async () => (count++, reply(200, `{"error":{"cause":{"name":"NO_CONTRACT_CODE"}}}`)), clock);
    await expect(refused.view("a", "b")).rejects.toThrow(NearRefused);
    expect(count).toBe(1);
  });
});

describe("the list of balances", () => {
  const markets = new Map([["ETH", { price: 2000, dayAgo: 1600 }], ["kPEPE", { price: 0.01, dayAgo: 0.02 }], ["GRAM", { price: 2, dayAgo: 2 }]]);
  const token = (id: string, symbol: string, decimals: number, price: number | null, blockchain = "near") => ({ id, symbol, decimals, blockchain, contract: null, price });

  it("has one row per coin, and strangers under their own name", () => {
    const rows = rowsOf(
      new Map([
        [eth, 10n ** 18n], ["nep141:base.omft.near", 5n * 10n ** 17n], ["nep141:usdt.tether-token.near", 7_000_000n], ["nep141:fake-usdc.near", 9_000_000_000n], ["nep141:unheard-of.near", 5n],
        ["nep141:eth-0x6982508145454ce325ddbe47a25d4ec3d2311933.omft.near", 10n ** 21n],
      ]), 0n, [token("nep141:usdt.tether-token.near", "USDT", 6, 1), token("nep141:fake-usdc.near", "USDC", 6, 1)], markets);
    expect(rows.slice(0, 5).map((row) => row.id)).toEqual(["nep141:fake-usdc.near", "ETH", "USDT", "PEPE", "nep141:unheard-of.near"]);
    expect([rows[0]!.coin, rows[0]!.name]).toEqual([null, "USDC on NEAR"]);
    expect([says(rows[1]!.amount), rows[1]!.parts.length, rows[1]!.change]).toEqual(["1.5", 2, 0.25]);
    expect([rows[3]!.price, rows[3]!.change]).toEqual([0.00001, -0.5]);
    expect([rows[4]!.amount, rows[4]!.price]).toEqual([null, null]);
    expect(rows).toHaveLength(5 + 22);
    expect(rows.slice(5).every((row) => isZero(row.amount!) && row.parts.length === 0)).toBe(true);
  });

  /** The iPhone app keeps its GRAM inside NEAR Intents. Nothing of it may be lost from sight, and a native transfer cannot spend it. */
  it("keeps GRAM at the own address apart from GRAM inside NEAR Intents, and shows both", () => {
    const rows = rowsOf(new Map([[gramAsset, 3_000_000_000n]]), 5_000_000_000n, [token(gramAsset, "GRAM", 9, 2, "ton")], markets);
    expect(rows.slice(0, 2).map((row) => [row.id, row.name, says(row.amount), row.coin?.symbol])).toEqual([["GRAM", "Gram", "5", "GRAM"], [gramAsset, "Gram in NEAR Intents", "3", undefined]]);
    expect(says(rowsOf(new Map(), 0n, [], markets).find((row) => row.id === "GRAM")!.amount)).toBe("0");
  });

  it("survives the trip to the phone's notes", () => {
    const sheet: BalanceSheet = { account: "a", rows: rowsOf(new Map([[eth, maxUnits], ["nep141:x.near", 5n]]), 7n, [], markets), read: 5, readTon: 4, hasList: true, hasMarkets: true };
    expect(readSheet(writeSheet(sheet), "a")).toEqual(sheet);
    expect(writeSheet(sheet).length).toBeLessThan(10_000);
    for (const bad of [null, "", "{", "[]", writeSheet(sheet).replace(`"${maxUnits}"`, '"1.5"')]) expect(readSheet(bad, "a")).toBeNull();
    expect(readSheet(writeSheet(sheet), "b")).toBeNull();
  });
});

describe("prices", () => {
  it("come as markets and charts, per coin and without the delisted", async () => {
    const net = new PretendNetwork(), prices = new Hyperliquid(net.http, net.clock), markets = await prices.markets();
    expect([markets.get("ETH"), markets.get("TON")]).toEqual([{ price: 2000, dayAgo: 1600 }, undefined]);
    expect((await prices.chart(coin("PEPE")!, "1D")).map((point) => point.price)).toEqual([1.9995, 2]);
    expect(await prices.chart(coin("USDC")!, "1D")).toEqual([]);
  });

  test.each([["null", 500], ["null", 200], ['[{"t":1}]', 200], ['[{"t":1,"c":"0"}]', 200], ["{", 200]])("are not a flat chart when the answer is %s, %i", async (body, status) => {
    await expect(new Hyperliquid(async () => ({ status, body: new TextEncoder().encode(body) }), new PretendNetwork().clock).chart(coin("ETH")!, "1D")).rejects.toThrow();
  });
});

describe("the book of moves", () => {
  const money: { symbol: string; amount: Amount } = { symbol: "USDC", amount: amount(maxUnits, 6) };
  const entry = (account = "a", state: State = "checking", more: Partial<Move> = {}): Move => ({
    id: crypto.randomUUID(), account, kind: "swap", date: 1, out: money, into: money, legs: [{ address: "x", out: money.amount, deadline: 2, state }], ...more,
  });
  const book = (phone: PretendPhone) => new MoveStore(phone.notes, makeLocks(navigator.locks), new PretendNetwork().clock);

  it("is newest first per account, and still there after a restart", async () => {
    const phone = new PretendPhone(), store = book(phone), [first, second, other] = [entry(), entry(), entry("b")];
    for (const one of [first, second, other]) await store.add(one);
    expect(await store.all("a")).toEqual([second, first]);
    expect(await book(phone).all("a")).toEqual([second, first]);
    expect(await store.change("nobody", () => expect.fail())).toBeNull();
  });

  it("does not let a comment that looks like something else become it", async () => {
    const phone = new PretendPhone(), tricky = entry("a", "done", { comment: '{"units":"5"}', recipient: "units" });
    await book(phone).add(tricky);
    expect(await book(phone).all("a")).toEqual([tricky]);
  });

  /** Two answers to the same question, the slow one last. What was learned meanwhile is not undone. */
  it("is changed as it is now, also by many at once", async () => {
    const phone = new PretendPhone(), entries = Array.from({ length: 12 }, () => entry());
    await Promise.all(entries.map((one) => book(phone).add(one)));
    expect(await book(phone).all("a")).toHaveLength(12);
    await Promise.all(entries.map((one) => book(phone).change(one.id, (move) => void (move.legs[0]!.state = "done"))));
    expect((await book(phone).all("a")).map(stateOf)).toEqual(Array(12).fill("done"));
  });

  it("says so when it could not write, also when the phone only fell silent after it did", async () => {
    const phone = new PretendPhone(), store = book(phone);
    for (const break_ of ["failWrite", "isSlowToSay", "isForgetful"] as const) {
      if (break_ === "failWrite") phone.notes.failWrite = 0;
      else phone.notes[break_] = true;
      await expect(store.add(entry()), break_).rejects.toThrow(NotSaved);
      [phone.notes.failWrite, phone.notes.isSlowToSay, phone.notes.isForgetful] = [null, false, false];
      // Nothing was sent, so nothing may look as if it had been.
      expect(await store.all("a")).toEqual([]);
    }
  });

  /** It may name addresses that still take money, so a damaged one is kept. */
  it("is set aside and not written over when it is damaged, and knows that it lost something", async () => {
    const phone = new PretendPhone(), store = book(phone);
    for (const bad of ["[{", "null", '{"v":1,"moves":[{"id":1}]}', '{"v":1,"moves":[{"id":"x","legs":[{"out":{"units":5}}]}]}']) {
      phone.notes.items.clear();
      phone.notes.items.set("ryme.moves", bad);
      expect(await store.all("a")).toEqual([]);
      expect(await store.lostAt()).not.toBeNull();
      await store.add(entry());
      expect(phone.notes.items.get("ryme.moves.damaged")).toBe(bad);
    }
  });

  it("stays small and never drops what is still open", async () => {
    const phone = new PretendPhone(), store = book(phone), old = entry("a", "held");
    await store.add(old);
    phone.notes.items.set("ryme.moves", phone.notes.items.get("ryme.moves")!.replace('"moves":[', `"moves":[${Array.from({ length: 400 }, () => JSON.stringify(entry("a", "done"), (key, value: unknown) => (key === "units" ? String(value) : value))).join()},`));
    await store.add(entry());
    const kept = await store.all("a");
    expect(kept).toHaveLength(301);
    expect(kept.at(-1)).toEqual(old);
  });

  it("lets the least finished leg speak for all of them", () => {
    for (const [state, says] of [["held", "held"], ["checking", "checking"], ["returned", "returned"], ["done", "done"]] as const) {
      expect(stateOf({ ...entry(), legs: [entry("a", "done").legs[0]!, entry("a", state).legs[0]!] })).toBe(says);
    }
  });
});
