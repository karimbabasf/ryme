import { hex } from "@scure/base";
import { beforeAll, describe, expect, it } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { exactText } from "../../src/amount";
import { writeTon } from "../../src/engine/addresses";
import { build } from "../../src/engine/build";
import { hours, iso, minutes, realClock } from "../../src/engine/clock";
import { type Asset, canSend, coin, coins, gramAsset, offered } from "../../src/engine/coins";
import { depositRequest, leastDeposit } from "../../src/engine/deposit";
import { realHttp } from "../../src/engine/http";
import { openKeys } from "../../src/engine/keys";
import { Ledger } from "../../src/engine/ledger";
import { makeLocks } from "../../src/engine/locks";
import { nearAsset, waitingAt } from "../../src/engine/near-deposit";
import { NearRpc } from "../../src/engine/near-rpc";
import { lossOf, mostLoss } from "../../src/engine/offer";
import { OneClick, Refused, type Token } from "../../src/engine/one-click";
import { Hyperliquid, type Span, spans } from "../../src/engine/prices";
import type { Quote, QuoteRequest } from "../../src/engine/quote";
import { showNetwork } from "../../src/engine/show";
import { tonFate } from "../../src/engine/ton";
import { addressOf, draftOrder, signOrder, type TonOrder } from "../../src/engine/ton-message";
import { Toncenter } from "../../src/engine/toncenter";
import { Nonce } from "../../src/engine/transfer";
import { PretendPhone } from "../pretend-phone";
import { goodAddresses, password, problem, says, some } from "../support";

/**
 * The real 1Click, NEAR, TON and Hyperliquid, asked only questions: dry quotes and reads, for accounts made here that hold
 * nothing. Every quote's signature is checked against the key in the app on the way in. Run: npm run test:live
 */
const clock = realClock, http = realHttp;
const oneClick = new OneClick({ http, clock }), ledger = new Ledger(new NearRpc(http, clock)), center = new Toncenter(http, clock), prices = new Hyperliquid(http, clock);
const keys = openKeys(crypto.getRandomValues(new Uint8Array(16)), wordlist), me = keys.near.hex, myTon = addressOf(keys.ton.publicKey);
const stranger = writeTon(`0:${hex.encode(crypto.getRandomValues(new Uint8Array(32)))}`);
const rest = () => clock.pause(150);
const rows: string[] = [];
const note = (line: string) => void rows.push(line);
let listed: Map<string, Token>;

beforeAll(async () => {
  listed = new Map((await oneClick.tokens()).map((token) => [token.id, token]));
  return () => process.stdout.write(`\n${rows.map((row) => `LIVE ${row}`).join("\n")}\n`);
});

/** About this many dollars of an asset, in its own units. */
const worth = (dollars: number, id: string): bigint => {
  const { price, decimals } = listed.get(id)!;
  return some((dollars / price!).toFixed(12), decimals).units;
};
const asked = (more: Partial<QuoteRequest> & Pick<QuoteRequest, "origin" | "destination" | "units">): QuoteRequest => ({
  dry: true, kind: "EXACT_INPUT", slippage: 50, from: "INTENTS", recipient: me, to: "INTENTS", refundTo: me, refund: "INTENTS", needsMemo: false, deadline: Date.now() + minutes(10), ...more,
});
async function quote(more: Parameters<typeof asked>[0]): Promise<Quote> {
  await rest();
  return oneClick.quote(asked(more));
}
const percent = (found: Quote) => `${(lossOf([found])! * 100).toFixed(2)}%`;
const toTon = { destination: gramAsset, recipient: myTon, to: "DESTINATION_CHAIN" } as const;
const fromTon = { origin: gramAsset, from: "ORIGIN_CHAIN", refundTo: myTon, refund: "ORIGIN_CHAIN" } as const;
const usdc = coin("USDC")!.receives;

describe("1Click", () => {
  it("lists every asset the way the table says", () => {
    for (const { symbol, assets } of coins) {
      for (const asset of assets) {
        const token = listed.get(asset.id);
        expect([token?.decimals, token?.blockchain], `${symbol} ${asset.id}`).toEqual([asset.decimals, asset.network]);
        expect(token!.symbol.toUpperCase()).not.toContain("DEPRECATED");
      }
    }
  });

  it("buys and sells $50 of every coin within the limit, GRAM to and from the wallet's own TON address", async () => {
    for (const { symbol, receives } of coins.filter((one) => one.symbol !== "USDC")) {
      const isGram = symbol === "GRAM";
      const bought = await quote({ origin: usdc, destination: receives, units: worth(50, usdc), ...(isGram ? toTon : {}) });
      const sold = await quote({ origin: receives, destination: usdc, units: worth(50, receives), ...(isGram ? fromTon : {}) });
      note(`${symbol} buying loses ${percent(bought)}, selling ${percent(sold)}`);
      for (const one of [bought, sold]) expect(lossOf([one]), symbol).toBeLessThanOrEqual(mostLoss);
    }
  });

  it("takes a deposit on every network", async () => {
    for (const { symbol, assets } of coins) {
      for (const asset of assets.filter((one: Asset) => !one.internal && !one.native && one.id !== nearAsset)) {
        const least = await leastDeposit(asset.decimals, async (units) => {
          await rest();
          await oneClick.quote(depositRequest(asset, units, me, Date.now() + hours(24), true));
        });
        note(`deposit ${symbol} on ${asset.network} from ${exactText({ units: least, scale: asset.decimals })}`);
      }
    }
  });

  it("pays out $50 on every network this app sends to", async () => {
    for (const entry of coins) {
      for (const asset of offered(entry).filter((one) => canSend(one) && !one.native)) {
        const isEvm = ["eth", "base", "arb", "op", "pol", "avax", "bsc"].includes(asset.network);
        const recipient = asset.network === "near" ? "root.near" : goodAddresses.find(([network]) => network === (isEvm ? "base" : asset.network))![1];
        const found = await quote({ origin: asset.id, destination: asset.id, units: worth(50, asset.id), recipient, to: "DESTINATION_CHAIN" });
        expect(lossOf([found]), `${entry.symbol} on ${asset.network}`).toBeLessThanOrEqual(mostLoss);
      }
    }
  });

  /** Finished swaps of strangers, named in Gem's public test data. */
  it("says what became of finished swaps the way this app reads it", async () => {
    const done = await oneClick.status("0x5d4A8B7d32f42C6a1aFC0a55867ad17C2278e86C", null);
    expect([done.stage, done.unitsOut, typeof done.payout]).toEqual(["done", 101_438_912n, "string"]);
    expect([done.origins.length, done.settlements.length, done.payouts.length].every((count) => count > 0)).toBe(true);
    const back = await oneClick.status("TTn2J8KGDdfjj27d8bAuKgB3Z4hvbyZbdD", null);
    expect([back.stage, back.refunded, back.deposited]).toEqual(["refunded", 42_979_289n, 43_269_289n]);
    expect((await oneClick.status("b".repeat(64), null)).stage).toBe("waiting");
  });
});

describe("GRAM", () => {
  it("moves all three ways in SIMPLE mode with no memo, at sizes from $1 to $1000", async () => {
    for (const dollars of [2, 5, 50, 1000]) {
      const into = await quote({ origin: usdc, units: worth(dollars, usdc), ...toTon }), out = await quote({ destination: usdc, units: worth(dollars, gramAsset), ...fromTon });
      const home = await quote({ origin: gramAsset, units: worth(dollars, gramAsset), slippage: 10, ...toTon });
      note(`GRAM $${dollars}: into it loses ${percent(into)}, out of it ${percent(out)}, from NEAR Intents to the own address ${percent(home)}`);
      for (const one of [into, out, home]) expect([one.memo, one.request.needsMemo, lossOf([one])! <= mostLoss]).toEqual([null, false, true]);
    }
  });

  it("is not paid out or refunded to a testnet or mistyped address", async () => {
    const bad = myTon.slice(0, -1) + (myTon.endsWith("A") ? "B" : "A");
    await expect(quote({ origin: usdc, units: worth(5, usdc), ...toTon, recipient: bad })).rejects.toThrow(Refused);
    await expect(quote({ destination: usdc, units: worth(5, gramAsset), ...fromTon, refundTo: bad })).rejects.toThrow(Refused);
  });
});

describe("TON", () => {
  it("says 0 for an address nobody used, and keeps time", async () => {
    expect(await center.state(myTon)).toEqual({ balance: 0n, isActive: false, seqno: 0 });
    expect((await center.state("EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs").catch((error: Error) => error)) instanceof Error).toBe(true);
    const behind = Date.now() / 1000 - (await center.tip());
    note(`TON's newest block is ${behind.toFixed(1)} s old`);
    expect(behind).toBeLessThan(30);
    expect(await center.transactions(myTon, Math.floor(Date.now() / 1000) - 600, Math.floor(Date.now() / 1000))).toEqual([]);
    expect(await center.arrival(btoa("\u0007".repeat(32)))).toBeNull();
    // It leaves addresses out that nobody used, which must not read as a balance of zero.
    await expect(center.pair(myTon, stranger)).rejects.toThrow("Unreadable");
  });

  const order: TonOrder = { to: stranger, units: 1_000_000_000n, comment: "memo 1234", bounce: false, seqno: 0, until: Math.floor(Date.now() / 1000) + 600, isFirst: true };
  it("puts a price on the app's own message", async () => {
    const fee = await center.fee(myTon, await draftOrder(order, keys.ton.publicKey));
    note(`a first payment out of an empty wallet is worked out at ${exactText({ units: fee, scale: 9 })} GRAM`);
    expect(fee > 0n && fee < 20_000_000n).toBe(true);
  });

  /** Signed here and never sent. The chain itself is what says that it never ran. */
  it("proves that a message which was never sent never left, and only after its end", async () => {
    const now = Math.floor(Date.now() / 1000), leg = async (until: number) => ({ address: stranger, out: { units: order.units, scale: 9 }, deadline: until * 1000, state: "checking" as const, ton: await signOrder({ ...order, until }, keys.ton) });
    expect(await tonFate(center, clock, myTon, await leg(now + 60))).toEqual({ kind: "unknown" });
    expect(await tonFate(center, clock, myTon, await leg(now - 180))).toEqual({ kind: "dead" });
  });
});

describe("NEAR", () => {
  it("answers what the proofs need", async () => {
    const salt = await ledger.salt(), block = await ledger.rpc.finalBlock();
    expect(Math.abs(block.time - Date.now())).toBeLessThan(30_000);
    expect(await ledger.accepts(salt, block.hash)).toBe(true);
    expect(await ledger.accepts(hex.decode("e110f317"), block.hash)).toBe(false);
    expect(await ledger.hasRun(Nonce.fresh(salt, Date.now() + minutes(1)), me, block.hash)).toBe(false);
    expect(await ledger.rpc.account("root.near")).not.toBeNull();
    expect(await ledger.rpc.account("no-such-account-xyz-123.near")).toBeNull();
    expect(await waitingAt(ledger.rpc, me)).toBeNull();
    expect(await ledger.assets(me)).toEqual({ ids: [], isAll: true });
  });
});

describe("Hyperliquid", () => {
  it("has a chart for every coin and every range", async () => {
    for (const entry of coins.filter((one) => one.market)) {
      expect((await prices.chart(entry, "1D")).length, entry.symbol).toBeGreaterThan(60);
      await rest();
    }
    for (const span of Object.keys(spans) as Span[]) expect((await prices.chart(coin("ETH")!, span)).length, span).toBeGreaterThanOrEqual(55);
  });
});

describe("the whole wallet, new and empty", () => {
  it("starts, shows 25 coins with prices, gives addresses, and says no to spending what is not there", async () => {
    const { service } = build({ phone: new PretendPhone(), http, clock, locks: makeLocks(navigator.locks) });
    expect(await service.open()).toEqual({ kind: "empty" });
    await service.create(password);
    const times: number[] = [];
    for (let turn = 0; turn < 12; turn += 1) {
      const start = performance.now(), { coins: shown } = await service.snapshot();
      times.push(performance.now() - start);
      expect([shown.length, shown.every((one) => one.price !== null && one.balance.units === 0n)]).toEqual([25, true]);
      await clock.pause(1200);
    }
    times.sort((a, b) => a - b);
    note(`the balance takes ${Math.round(times[6]!)} ms at the middle and ${Math.round(times[10]!)} ms at the slow end`);
    const gram = await service.deposit("GRAM", showNetwork("ton")), near = await service.deposit("NEAR", showNetwork("near"));
    expect([gram.address.startsWith("UQ"), near.address.length, near.life]).toEqual([true, 64, { kind: "permanent", waiting: some("0", 24) }]);
    for (const from of ["USDC", "GRAM"]) {
      const said = await problem(service.swapQuote({ from, to: "ETH", pay: some("5", 6), slippage: 0.005 }));
      expect(said.kind, from).toBe("notEnough");
    }
    expect((await problem(service.sendQuote({ coin: "GRAM", network: showNetwork("ton"), address: stranger, amount: some("1", 9) }))).kind).toBe("notEnough");
    expect([says(some("1", 9)), iso(0).length]).toEqual(["1", 24]);
  });
});
