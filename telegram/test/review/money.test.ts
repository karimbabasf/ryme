import { beforeEach, describe, expect, it, test } from "vitest";
import { exactText } from "../../src/amount";
import { type Move, stateOf } from "../../src/engine/activity";
import { readTon, writeTon } from "../../src/engine/addresses";
import { base64 } from "@scure/base";
import { hours, minutes } from "../../src/engine/clock";
import { coin, gram } from "../../src/engine/coins";
import { type Http } from "../../src/engine/http";
import { at, type JsonObject, list, num, parse, stableText, text, units } from "../../src/engine/json";
import type { Spend } from "../../src/engine/spend";
import { signOrder } from "../../src/engine/ton-message";
import { byFace, engine, type Engine, ether, go, send, swap, usdc } from "../engine";
import { eth, PretendNetwork, usdcNear } from "../pretend-network";
import { PretendPhone } from "../pretend-phone";
import { sampleKeys, some } from "../support";

/** Money, when a service is wrong, a stranger is busy, or the phone's clock is off. Red means the finding is there. */
const shop = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", other = writeTon(`0:${"5a".repeat(32)}`);
const pay = (typed: string, to = shop): Spend => ({ from: gram.symbol, amount: some(typed, 9), goal: { kind: "send", to, network: "ton", comment: "" }, slippage: 50 });

let net: PretendNetwork, app: Engine;
const own = () => net.ton.get(readTon(app.account.ton.address)!.raw)!;
/** The app closed and opened again, over the same network and phone. */
async function freshCopy() {
  const copy = net.app(app.phone);
  await copy.wallet.use(app.account);
  return copy;
}
/** `bend` changes the network before the app is built on it. */
async function withGram(bend: () => void = () => {}): Promise<void> {
  net = new PretendNetwork();
  bend();
  app = await engine(net);
  net.payTon(app.account.ton.address, 10_000_000_000n);
}
beforeEach(() => withGram());

describe("F4. Assets a stranger credits to the account do not stop the owner's money", () => {
  /**
   * intents.near credits any token of any contract to any account (near/intents, contracts/defuse/src/contract/tokens/nep245/
   * deposit.rs, no list of allowed ones). Measured on both nodes on 2026-12-19: mt_batch_balance_of answers for 5,000 ids and
   * stops at 10,000 (5,600 when they are long) with HostError(GasLimitExceeded).
   */
  const asNearDoes = (real: Http): Http => async (request) => {
    const body = request.body === null ? null : parse(request.body), args = text(at(body, "params", "args_base64"));
    if (at(body, "params", "method_name") === "mt_batch_balance_of" && list(at(parse(base64.decode(args!)), "token_ids"))!.length > 5000) {
      const result = { error: "wasm execution failed with error: HostError(GasLimitExceeded)", logs: [], block_height: num(1) };
      return { status: 200, body: new TextEncoder().encode(stableText({ jsonrpc: "2.0", id: "1", result })) };
    }
    return real(request);
  };

  it("from leaving the balance", async () => {
    net.http = asNearDoes(net.http);
    app = await engine(net);
    for (let index = 0; index < 6000; index += 1) net.holdings.set(`nep245:junk.near:${index}`, 1n);
    const sent = await go(app, send("25")).then(stateOf, (error: Error) => `refused: ${error.message}`);
    expect(sent).toBe("moving");
    expect(net.holdings.get(usdcNear)).toBe(75_000_000n);
  });

  it("from being seen", async () => {
    net.http = asNearDoes(net.http);
    app = await engine(net);
    for (let index = 0; index < 6000; index += 1) net.holdings.set(`nep245:junk.near:${index}`, 1n);
    const shown = await app.wallet.balances().then(({ rows }) => exactText(rows.find((row) => row.id === "USDC")!.amount!), (error: Error) => `refused: ${error.message}`);
    expect(shown).toBe("100");
  });
});

describe("F4. What a stranger puts there costs the owner nothing", () => {
  it("in requests, and every coin with a name is still found behind it", async () => {
    const real = new PretendNetwork();
    net = real;
    app = await engine(net);
    net.assets.set("nep141:zz-listed.near", { symbol: "ZED", chain: "near", decimals: 2, price: 3 });
    net.holdings = new Map([[usdcNear, 100_000_000n], [eth, 10n ** 18n], ["nep141:zz-listed.near", 250n], ["nep141:zz-unlisted.near", 1n]]);
    const count = async () => {
      net.requests.length = 0;
      const { rows } = await app.wallet.balances();
      return { found: ["USDC", "ETH", "nep141:zz-listed.near"].map((id) => exactText(rows.find((row) => row.id === id)!.amount!)), asked: net.requests.filter(({ url }) => url.includes("near")).length };
    };
    expect(await count()).toEqual({ found: ["100", "1", "2.5"], asked: 2 });
    // Its ids sort before all the others, so none of these is on the first pages.
    for (let index = 0; index < 20_000; index += 1) net.holdings.set(`nep141:0junk-${index}.near`, 1n);
    const behind = await count();
    expect(behind.found).toEqual(["100", "1", "2.5"]);
    expect(behind.asked).toBeLessThanOrEqual(6);
    // And a spend never asks about them at all.
    net.requests.length = 0;
    await app.wallet.estimate(send("25"));
    expect(net.requests.filter(({ url }) => url.includes("near")).length).toBe(1);
  }, 60_000);

  it("but a list of names that can't be read is a failed read, and never a smaller balance", async () => {
    for (let index = 0; index < 600; index += 1) net.holdings.set(`nep141:0junk-${index}.near`, 1n);
    net.silent.add("tokens");
    await expect((await freshCopy()).wallet.balances()).rejects.toThrow("No answer");
  });
});

describe("F5. A GRAM payment that went is never called 'never left' on one service's word", () => {
  /** toncenter's list misses the payment. Its other answer, the wallet's own number, says that a payment with ours ran. */
  it("while that same service says the payment's number is used", async () => {
    const move = await go(app, pay("2"));
    expect([net.tonPayments.length, own().seqno, stateOf(move)]).toEqual([1, 1, "moving"]);
    const real = net.http;
    net.http = async (request) => (request.url.includes("/transactions?") ? { status: 200, body: new TextEncoder().encode('{"transactions":[]}') } : real(request));
    const later = net.app(app.phone);
    await later.wallet.use(app.account);
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    const seen = stateOf((await later.wallet.refresh())[0]!);
    // The owner reads "It never left" and does it again. Nothing in the app slows them down.
    await later.wallet.estimate(pay("2")).then((offer) => later.wallet.approve(offer, byFace)).catch(() => undefined);
    expect([seen, net.tonPayments.length]).not.toEqual(["neverLeft", 2]);
    expect(seen).toBe("moving");
    // The list is whole again, also a day later.
    net.http = real;
    net.now += hours(24);
    expect(stateOf((await (await freshCopy()).wallet.refresh()).find((one) => one.id === move.id)!)).toBe("done");
  });

  /** An earlier payment is in the same list. That it ran says nothing about this one. */
  it("nor when the list shows other payments and not what used this number", async () => {
    await go(app, pay("1", other));
    net.now += 20_000;
    const move = await go(app, pay("2")), real = net.http, { body } = move.legs[0]!.ton!;
    net.http = async (request) => {
      const answer = await real(request);
      if (!request.url.includes("/transactions?")) return answer;
      const { transactions } = JSON.parse(new TextDecoder().decode(answer.body)) as { transactions: { in_msg: { message_content?: { hash: string } } }[] };
      return { ...answer, body: new TextEncoder().encode(JSON.stringify({ transactions: transactions.filter((one) => one.in_msg.message_content?.hash !== body) })) };
    };
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    const seen = (await (await freshCopy()).wallet.refresh()).find((one) => one.id === move.id)!;
    expect(stateOf(seen)).toBe("moving");
  });

  it("nor when an older copy of the chain says that the number was never reached", async () => {
    await go(app, pay("1", other));
    const move = await go(app, pay("2")), real = net.http;
    net.http = async (request) => {
      if (request.url.includes("/transactions?")) return { status: 200, body: new TextEncoder().encode('{"transactions":[]}') };
      const answer = await real(request);
      return request.url.includes("walletInformation") ? { ...answer, body: new TextEncoder().encode('{"balance":"10000000000","status":"uninit"}') } : answer;
    };
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    expect(stateOf((await (await freshCopy()).wallet.refresh()).find((one) => one.id === move.id)!)).toBe("moving");
  });

  /** The app was closed, ours ran out, and hours later the same words paid from another wallet with the same number. */
  it("while one whose number was used much later by something else is settled, and does not stay open for good", async () => {
    net.isTonStuck = true;
    const move = await go(app, pay("2"));
    (net as unknown as { pending: string[] }).pending.length = 0;
    net.isTonStuck = false;
    net.now += hours(2);
    const rival = await signOrder({ to: other, units: 1_000_000_000n, comment: "", bounce: false, seqno: 0, until: Math.floor(net.now / 1000) + 60, isFirst: true }, sampleKeys().ton);
    await net.http({ url: "https://toncenter.com/api/v3/message", method: "POST", body: JSON.stringify({ boc: rival.boc }), timeout: 1 });
    net.now += minutes(10);
    expect([net.tonPayments.length, stateOf((await (await freshCopy()).wallet.refresh()).find((one) => one.id === move.id)!)]).toEqual([1, "neverLeft"]);
  });

  it("and when it says so on both counts, the next payment waits for one more yes, also after the owner has seen it", async () => {
    const move = await go(app, pay("2")), real = net.http;
    net.http = async (request) => {
      if (request.url.includes("/transactions?")) return { status: 200, body: new TextEncoder().encode('{"transactions":[]}') };
      const answer = await real(request);
      if (!/walletInformation/.test(request.url)) return answer;
      return { ...answer, body: new TextEncoder().encode(new TextDecoder().decode(answer.body).replace('"seqno":1', '"seqno":0')) };
    };
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    const later = await freshCopy(), seen = (await later.wallet.refresh())[0]!;
    expect(stateOf(seen)).toBe("neverLeft");
    net.http = real;
    const ask = async () => later.wallet.approve(await later.wallet.estimate(pay("2")), byFace).then(() => "went", (error: Error) => error.message);
    expect([await ask(), net.tonPayments.length]).toEqual(["lastMayHaveGone", 1]);
    expect([await ask(), net.tonPayments.length]).toEqual(["went", 2]);
    expect([await ask(), net.tonPayments.length]).toEqual(["went", 3]);
  });
});

describe("F5. 'Never left' takes two who say so", () => {
  const past = async (move: Move) => {
    net.now = Math.max(...move.legs.map((leg) => leg.deadline)) + minutes(3);
    return stateOf((await (await freshCopy()).wallet.refresh()).find((one) => one.id === move.id)!);
  };

  /** The transfer never ran, and NEAR says so. What 1Click says is another matter. */
  test.each([["PENDING_DEPOSIT", "neverLeft"], ["FAILED", "neverLeft"], ["INCOMPLETE_DEPOSIT", "checking"], ["REJUVENATED", "checking"]])("NEAR and 1Click, which says %s", async (word, state) => {
    net.submit = "lost";
    const move = await go(app, send("25"));
    net.report(move.legs[0]!.address, word);
    expect(await past(move)).toBe(state);
  });

  it("toncenter and 1Click for a swap out of GRAM, so the next one needs no second yes", async () => {
    net.tonSubmit = "lost";
    expect(await past(await go(app, swap("2", gram, usdc)))).toBe("neverLeft");
    net.tonSubmit = "accepted";
    const later = await freshCopy();
    expect(stateOf(await later.wallet.approve(await later.wallet.estimate(pay("1")), byFace))).toBe("moving");
  });
});

describe("A fee that nobody signed for", () => {
  /** 1Click signs both dollar figures, and not `appFees`. Here it keeps a share of what comes out and says nothing of it. */
  const hide = (share: number) => (net.bend = (answer) => {
    const less = (name: string) => String((units(at(answer, "quote", name))! * BigInt(Math.round((1 - share) * 1e6))) / 1_000_000n);
    return { ...(answer as JsonObject), quote: { ...(at(answer, "quote") as JsonObject), amountOut: less("amountOut"), minAmountOut: less("minAmountOut") } };
  });
  const spends: [string, () => Spend][] = [
    ["a swap into a coin with a market", () => swap("25")], ["a swap out of one", () => swap("0.01", ether, usdc)], ["a swap between two", () => swap("0.01", ether, gram)],
    ["a send, where the coin itself is the price", () => send("25")], ["a swap out of GRAM", () => swap("4", gram, usdc)],
  ];
  beforeEach(() => void net.holdings.set(eth, 10n ** 18n));

  test.each(spends)("shows in %s, on the first look and at the approval", async (_, spend) => {
    net.loss = 0;
    hide(0.029);
    const seen = await app.wallet.estimate(spend());
    expect(seen.loss).toBeCloseTo(0.029, 4);
    hide(0.1);
    await expect(app.wallet.estimate(spend())).rejects.toThrow(expect.objectContaining({ trouble: { kind: "tooMuchLoss", share: expect.closeTo(0.1, 4) as number } }));
    // Honest while somebody looked, and not any more when it counts. The minimum on screen would stop it too, so this one has none.
    await expect(app.wallet.approve({ ...seen, atLeast: { ...seen.atLeast, units: 1n } }, byFace)).rejects.toThrow(expect.objectContaining({ trouble: expect.objectContaining({ kind: "tooMuchLoss" }) as object }));
    expect([net.submitted.length, net.tonPayments.length]).toEqual([0, 0]);
  });

  it("and between two dollar coins, which need no Hyperliquid for it", async () => {
    const usdt = coin("USDT")!;
    net.assets.set(usdt.receives, { symbol: "USDT", chain: "near", decimals: 6, price: 1 });
    net.silent.add("api.hyperliquid.xyz");
    net.loss = 0;
    net.requests.length = 0;
    hide(0.4);
    await expect(app.wallet.estimate(swap("25", usdc, usdt))).rejects.toThrow(expect.objectContaining({ trouble: { kind: "tooMuchLoss", share: expect.closeTo(0.4, 4) as number } }));
    expect(net.count("info")).toBe(0);
    // Away from a dollar nobody here can tell a fall from a lie, so there is no second word.
    net.assets.get(usdt.receives)!.price = 0.95;
    net.now += minutes(2);
    net.bend = (answer) => answer;
    expect((await app.wallet.estimate(swap("25", usdc, usdt))).loss).toBeLessThan(0.01);
  });

  it("and in a deposit, before its address is shown", async () => {
    hide(0.02);
    await expect(app.wallet.receive(usdc, "base")).rejects.toThrow(expect.objectContaining({ trouble: { kind: "tooMuchLoss", share: expect.closeTo(0.02, 4) as number } }));
  });

  it("while a Hyperliquid that is silent, or a dollar coin that is not a dollar any more, says nothing new", async () => {
    hide(0.1);
    net.silent.add("api.hyperliquid.xyz");
    net.requests.length = 0;
    expect((await app.wallet.estimate(swap("25"))).loss).toBeCloseTo(0.002, 4);
    // Asked once. Nobody waits for three tries of somebody who only has an opinion.
    expect(net.count("info")).toBe(1);
    net.silent.clear();
    net.bend = (answer) => answer;
    net.assets.get(usdcNear)!.price = 0.95;
    // The list of a minute ago still has it at one.
    net.now += minutes(2);
    expect(exactText((await app.wallet.estimate(swap("25"))).pays.amount)).toBe("25");
  });

  it("and the price of a thousand PEPE is not the price of one", async () => {
    const pepe = coin("PEPE")!;
    net.assets.set(pepe.receives, { symbol: "PEPE", chain: "eth", decimals: 18, price: 0.00001 });
    net.holdings.set(pepe.receives, 10n ** 25n);
    net.loss = 0;
    // Sold at a thousand times its price it would look like a loss of nearly all, and bought like a gift that hides any fee.
    expect((await app.wallet.estimate(swap("5000000", pepe, usdc))).loss).toBeCloseTo(0, 4);
    hide(0.1);
    await expect(app.wallet.estimate(swap("25", usdc, pepe))).rejects.toThrow(expect.objectContaining({ trouble: expect.objectContaining({ kind: "tooMuchLoss" }) as object }));
  });
});

describe("Low", () => {
  /** The app lets a clock be five minutes off (wallet.ts:405), and the guard for the next number looks at that clock alone. */
  it("L. two payments are never signed with one number, also on a phone whose clock is four minutes fast", async () => {
    const fast = net.app(app.phone, { clock: { ...net.clock, now: () => net.now + minutes(4) } });
    await fast.wallet.use(app.account);
    net.isTonStuck = true;
    const first = await fast.wallet.approve(await fast.wallet.estimate(pay("2")), byFace);
    expect(stateOf(first)).toBe("moving");
    await fast.wallet.estimate(pay("3", other)).then((offer) => fast.wallet.approve(offer, byFace)).catch(() => undefined);
    const numbers = (await fast.wallet.activity()).map((move) => move.legs[0]!.ton!.seqno);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  /** The notes are lost while the clock is wrong, and somebody sets it right. */
  test.each([["a year ahead", hours(24 * 365)]])("L. lost notes do not hold the money for longer than minutes: clock %s", async (_, ahead) => {
    const phone = new PretendPhone();
    net = new PretendNetwork();
    app = await engine(net, phone);
    phone.notes.items.clear();
    net.now += ahead;
    await net.app(phone).service.open();
    net.now -= ahead;
    net.now += hours(1);
    const next = net.app(phone);
    await next.service.open();
    // It may start its few minutes over once it sees the clock was wrong. Not a year.
    await next.wallet.estimate(send("25")).then((offer) => next.wallet.approve(offer, byFace)).catch(() => undefined);
    if (net.submitted.length > 0) return;
    net.now += minutes(10);
    expect(await next.wallet.estimate(send("25")).then((offer) => next.wallet.approve(offer, byFace)).then(stateOf, (error: Error) => error.message)).toBe("moving");
  });

  /** The loss was noted a moment ago, and the phone's clock jumps on. Whatever was on its way can still run. */
  it("L. nor does a clock that is set on end those minutes early", async () => {
    const phone = new PretendPhone();
    net = new PretendNetwork();
    app = await engine(net, phone);
    phone.notes.items.clear();
    const { service, wallet } = net.app(phone, { clock: { ...net.clock, now: () => net.now + ahead } });
    let ahead = 0;
    await service.open();
    ahead = minutes(4);
    const tries = async () => wallet.approve(await wallet.estimate(send("25")), byFace).then(stateOf, (error: Error) => error.message);
    expect(await tries()).toBe("unsettled");
    net.now += minutes(4);
    expect(await tries()).toBe("moving");
  });

  it("L. what is held can be sent when it is typed as a whole number", async () => {
    net.holdings = new Map([[usdcNear, 9_990_000n], ["nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near", 8_500_000n]]);
    const typed: Spend = { from: "USDC", amount: { units: 18n, scale: 0 }, goal: { kind: "send", to: "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", network: "base", comment: "" }, slippage: 50 };
    expect(await app.wallet.estimate(typed).then((offer) => exactText(offer.pays.amount), (error: Error) => error.message)).toBe("18");
  });
});

describe("Sound", () => {
  it("a wrong number, balance or state from toncenter never costs more than a payment that does not run", async () => {
    for (const lie of [{ seqno: num(7) }, { seqno: num(0), status: "uninit" }, { balance: "999999999999999" }, { status: "active", seqno: num(0) }]) {
      await withGram(() => {
        const real = net.http;
        net.http = async (request) => {
          const answer = await real(request);
          if (!request.url.includes("walletStates")) return answer;
          const said = parse(answer.body) as unknown as { wallets: object[] };
          return { ...answer, body: new TextEncoder().encode(stableText({ wallets: said.wallets.map((one) => ({ ...one, ...lie })) as never })) };
        };
      });
      await go(app, pay("2")).catch(() => undefined);
      await go(app, pay("2")).catch(() => undefined);
      // Twice asked and approved: never more than that, and never two for one number.
      expect(net.tonPayments.length, JSON.stringify(lie)).toBeLessThanOrEqual(2);
      expect(net.tonPayments.length).toBe(own().seqno);
    }
  });
});
