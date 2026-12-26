import { beforeEach, describe, expect, it, test } from "vitest";
import { exactText } from "../src/amount";
import { stateOf } from "../src/engine/activity";
import { minutes, seconds } from "../src/engine/clock";
import { at, list, stableText, units } from "../src/engine/json";
import { deadlineMargin } from "../src/engine/transfer";
import { type Engine, byFace, engine, ether, go, isUnsettled, live, newest, send, spendRefused, states, swap, usdc } from "./engine";
import { eth, PretendNetwork, usdcBase, usdcNear } from "./pretend-network";
import { Gate, tick } from "./pretend-phone";
import { byPassword, firstLook, freshAddresses, friend, sampleKeys, some } from "./support";

let app: Engine, net: PretendNetwork;
beforeEach(async () => {
  app = await engine();
  net = app.net;
});
const submits = () => net.count("submit-intent");
const went = (tries: PromiseSettledResult<unknown>[]) => tries.filter((one) => one.status === "fulfilled").length;

describe("the minimum", () => {
  /** The price slips a little between the screen and the signature. What is signed still promises the minimum shown. */
  test.each([0.002, 0.0021, 0.003, 0.0045, 0.0069])("that is signed is never under the one on screen, at a loss of %d", async (loss) => {
    const seen = await app.wallet.estimate(swap());
    net.loss = loss;
    const offer = await app.wallet.prepare(seen);
    expect(offer.isLive && offer.atLeast.units >= seen.atLeast.units).toBe(true);
    const move = await app.wallet.approve(seen, byFace);
    expect(units(at(net.quotes.get(move.legs[0]!.address), "quote", "minAmountOut"))).toBeGreaterThanOrEqual(seen.atLeast.units);
    expect(move.atLeast!.units).toBeGreaterThanOrEqual(seen.atLeast.units);
  });

  it("takes one more ask at most, and stops before a Face ID when the price fell past it", async () => {
    const seen = await app.wallet.estimate(swap());
    for (const [loss, asks] of [[0.001, 1], [0.002, 1], [0.0029, 1], [0.004, 2], [0.0065, 2]] as const) {
      net.loss = loss;
      const before = net.count("quote"), offer = await app.wallet.prepare(seen);
      expect(offer.atLeast.units).toBeGreaterThanOrEqual(seen.atLeast.units);
      expect(offer.pays).toEqual(seen.pays);
      expect(net.count("quote") - before, `${loss}`).toBe(asks);
    }
    net.loss = 0.0071;
    await expect(app.wallet.approve(seen, byPassword("wrong horse"))).rejects.toThrow(spendRefused("priceMoved"));
    expect(submits()).toBe(0);
    expect(await app.wallet.activity()).toEqual([]);
  });

  it("is not chased down by a price that keeps falling", async () => {
    const seen = await app.wallet.estimate(swap()), before = net.count("quote");
    net.loss = 0.0045;
    net.bend = (answer) => ((net.loss += 0.0012), answer);
    await expect(app.wallet.approve(seen, byFace)).rejects.toThrow(spendRefused("priceMoved"));
    expect(net.count("quote") - before).toBeLessThanOrEqual(2);
    expect(submits()).toBe(0);
  });
});

describe("once", () => {
  it("is how often one offer on screen is sent, however often it is tapped", async () => {
    const seen = await app.wallet.estimate(swap());
    const tries = await Promise.allSettled(Array.from({ length: 6 }, () => app.wallet.approve(seen, byFace)));
    expect([went(tries), submits(), net.submitted.length]).toEqual([1, 1, 1]);
    await expect(app.wallet.approve(seen, byFace)).rejects.toThrow(spendRefused("alreadySent"));
    expect(submits()).toBe(1);
  });

  it("starts over after an approval that signed nothing", async () => {
    const seen = await app.wallet.estimate(swap());
    await expect(app.wallet.approve(seen, byPassword("wrong horse"))).rejects.toThrow();
    expect(submits()).toBe(0);
    expect(stateOf(await app.wallet.approve(seen, byPassword()))).toBe("moving");
    expect(submits()).toBe(1);
  });

  /** The answer got lost. Until somebody knows whether the first one ran, asking again must not be a second one. */
  it("holds a coin back while its last move could still run", async () => {
    net.holdings.set(eth, 10n ** 18n);
    net.submit = "lost";
    const first = await go(app, swap());
    expect(stateOf(first)).toBe("checking");
    net.submit = "accepted";
    const again = await app.wallet.estimate(swap()), ends = first.legs[0]!.deadline + deadlineMargin;
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(spendRefused("unsettled", { until: ends }));
    net.now = ends;
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(spendRefused("unsettled", { until: ends }));
    expect(net.submitted).toEqual([]);
    // Another coin is not the same money.
    expect(stateOf(await go(app, swap("0.1", ether, usdc)))).toBe("moving");
    // Past the deadline no block takes the first one any more, so the second is the only one.
    net.now += 1;
    expect(stateOf(await go(app, swap()))).toBe("moving");
    expect(net.submitted).toHaveLength(2);
    expect(net.holdings.get(usdcNear)).toBe(90_000_000n);
  });

  /** It ran and only the answer was lost. The next move says so once. After that it is a new decision. */
  it("tells about a lost answer that was found out, one time", async () => {
    net.submit = "acceptedButSilent";
    await go(app, swap());
    net.submit = "accepted";
    net.silent.add("status");
    const next = await app.wallet.estimate(swap());
    await expect(app.wallet.approve(next, byFace)).rejects.toThrow(isUnsettled);
    expect(net.submitted).toHaveLength(1);
    net.silent.clear();
    await expect(app.wallet.approve(next, byFace)).rejects.toThrow(spendRefused("lastMayHaveGone"));
    expect(net.submitted).toHaveLength(1);
    expect(stateOf(await app.wallet.approve(next, byFace))).toBe("moving");
    expect(net.submitted).toHaveLength(2);
    // That yes is on record: the app starts again, and nobody is asked about the same move a second time.
    const again = net.app(app.phone);
    await again.wallet.use(app.account);
    expect(stateOf(await again.wallet.approve(await again.wallet.estimate(swap()), byFace))).toBe("moving");
    expect(net.submitted).toHaveLength(3);
  });

  /** The screen shows nothing for an approval that was called off, so nobody has read it. */
  it("and keeps it for the next time when the one who asked has left, however far it had got", async () => {
    for (let wait = 0; wait <= 24; wait += 1) {
      net = new PretendNetwork();
      app = await engine(net);
      net.submit = "acceptedButSilent";
      await go(app, swap());
      net.submit = "accepted";
      await app.wallet.refresh();
      const stop = new AbortController(), next = await app.wallet.estimate(swap()), asked = app.wallet.approve(next, byFace, stop.signal);
      let isSaid = false;
      void asked.catch((error: { trouble?: { kind: string } }) => (isSaid = error.trouble?.kind === "lastMayHaveGone"));
      for (let turn = 0; turn < wait; turn += 1) await tick();
      // Said in time, or not at all.
      const wasSaid = isSaid;
      stop.abort();
      await asked.catch(() => undefined);
      expect(isSaid).toBe(wasSaid);
      if (wasSaid) break;
      await expect(app.wallet.approve(next, byFace)).rejects.toThrow(spendRefused("lastMayHaveGone"));
      expect(net.submitted).toHaveLength(1);
      expect(wait).toBeLessThan(24);
    }
  });

  it("tells that a move is written down before anybody is asked to carry it out", async () => {
    const answer = new Gate(), seen: string[] = [];
    net.slow.set("submit-intent", answer);
    const sent = app.wallet.approve(await app.wallet.estimate(swap()), byFace, undefined, () => seen.push(`gone, ${net.submitted.length} handed over`));
    await answer.arrival;
    expect([seen, states(await app.wallet.activity())]).toEqual([["gone, 0 handed over"], ["checking"]]);
    answer.open();
    await sent;
    net.accounts.set(app.account.id, some("3.15", 24).units);
    await app.wallet.bringInNear(byFace, undefined, () => seen.push(`gone, ${net.broadcasts.length} broadcast`));
    expect(seen).toEqual(["gone, 0 handed over", "gone, 0 broadcast"]);
    // Nothing is told of one that was never signed.
    const stop = AbortSignal.abort();
    await app.wallet.approve(await app.wallet.estimate(swap("1")), byFace, stop, () => seen.push("wrong")).catch(() => undefined);
    expect(seen).toHaveLength(2);
  });

  it("keeps two different offers of one coin from going at the same moment", async () => {
    const one = await app.wallet.estimate(swap()), other = await app.wallet.estimate(swap("11")), gate = new Gate();
    net.slow.set("submit-intent", gate);
    const first = app.wallet.approve(one, byFace);
    await gate.arrival;
    await expect(app.wallet.approve(other, byFace)).rejects.toThrow(isUnsettled);
    gate.open();
    expect(stateOf(await first)).toBe("moving");
    expect(net.submitted).toHaveLength(1);
  });

  it("brings NEAR in, however often it is asked", async () => {
    net.accounts.set(app.account.id, some("3.15", 24).units);
    const tries = await Promise.allSettled(Array.from({ length: 4 }, () => app.wallet.bringInNear(byFace)));
    expect([went(tries), new Set(net.broadcasts).size, (await app.wallet.activity()).length]).toEqual([1, 1, 1]);
  });
});

describe("a move", () => {
  it("takes exactly what the screen said", async () => {
    const estimate = await app.wallet.estimate(swap());
    expect([estimate.isLive, exactText(estimate.pays.amount), exactText(estimate.gets.amount)]).toEqual([false, "10", "0.00499"]);
    expect(estimate.loss).toBeCloseTo(0.002, 9);
    const move = await app.wallet.approve(estimate, byFace);
    expect([stateOf(move), move.kind, net.submitted.length]).toEqual(["moving", "swap", 1]);
    expect(stableText(at(list(at(net.submitted[0], "intents"))![0], "tokens")!)).toBe(`{"${usdcNear}":"10000000"}`);
    net.settle();
    const done = await newest(app);
    expect([stateOf(done), exactText(done.into.amount), typeof done.legs[0]!.receipt]).toEqual(["done", "0.00499", "string"]);
    expect([net.holdings.get(usdcNear), net.holdings.get(eth)]).toEqual([90_000_000n, 4_990_000_000_000_000n]);
  });

  /** USDC held on two chains, one approval, two transfers that add up to exactly what was typed. */
  it("of a coin held in two places takes one approval", async () => {
    net.holdings = new Map([[usdcNear, 7_000_000n], [usdcBase, 5_000_000n]]);
    const move = await go(app, swap("11.999999"));
    expect([stateOf(move), move.legs.length, net.submitted.length, net.usedNonces.size]).toEqual(["moving", 2, 2, 2]);
    expect([...net.holdings.values()].reduce((a, b) => a + b)).toBe(1n);
    expect(app.phone.face.reasons).toEqual([firstLook, "Test"]);
    net.settle();
    expect(stateOf(await newest(app))).toBe("done");
  });

  it("of everything leaves nothing, and money that landed since is not swept along", async () => {
    net.holdings = new Map([[usdcNear, 7_123_457n], [usdcBase, 5_000_001n]]);
    await go(app, swap(null));
    expect([...net.holdings.values()].every((held) => held === 0n)).toBe(true);
    net.settle();
    net.holdings = new Map([[usdcNear, 100_000_000n]]);
    const seen = await app.wallet.estimate(swap(null));
    net.holdings.set(usdcNear, 600_000_000n);
    await app.wallet.approve(seen, byFace);
    expect(net.holdings.get(usdcNear)).toBe(500_000_000n);
  });

  /** Max is sent as the exact number on screen. A scrap nobody quotes stays behind instead of stopping the rest. */
  it("of everything by its exact amount is still everything", async () => {
    net.holdings = new Map([[usdcNear, 7_123_457n], [usdcBase, 9n]]);
    net.leastSwap = 10n;
    expect(exactText((await app.wallet.estimate(swap("7.123466"))).pays.amount)).toBe("7.123457");
    net.holdings = new Map([[usdcNear, 7_123_457n], [usdcBase, 5_000_001n]]);
    await go(app, swap("12.123458"));
    expect([...net.holdings.values()].every((held) => held === 0n)).toBe(true);
  });

  it("is refused over a loss of three percent, and when nobody can put a price on it", async () => {
    net.loss = 0.0299;
    await live(app, swap());
    net.loss = 0.0301;
    await expect(live(app, swap())).rejects.toThrow(expect.objectContaining({ trouble: { kind: "tooMuchLoss", share: expect.closeTo(0.0301, 6) } }));
    net.loss = 0.002;
    net.assets.set(eth, { symbol: "ETH", chain: "eth", decimals: 18, price: null });
    await expect(live(app, swap())).rejects.toThrow(spendRefused("noPrice"));
    expect(net.submitted).toEqual([]);
  });

  /** USDC has 6 decimals on most chains and 18 on one, so the coin has 18. What arrives is counted in the asset's own. */
  it("counts what arrived in the asset it arrived as", async () => {
    net.holdings.set(eth, 10n ** 18n);
    expect(exactText((await go(app, swap("0.01", ether, usdc))).into.amount)).toBe("19.96");
    net.settle();
    const done = await newest(app);
    expect([stateOf(done), exactText(done.into.amount), exactText(done.legs[0]!.received!)]).toEqual(["done", "19.96", "19.96"]);
    await go(app, send("25.5"));
    net.settle();
    expect(exactText((await newest(app)).into.amount)).toBe("25.449");
  });

  it("needs a live offer that is still fresh", async () => {
    const seen = await app.wallet.estimate(swap()), gate = (app.phone.face.gate = new Gate());
    const doomed = app.wallet.approve(seen, byFace);
    await gate.arrival;
    // The phone slept with the Face ID prompt on screen.
    net.now += minutes(3);
    gate.open();
    await expect(doomed).rejects.toThrow(spendRefused("stale"));
    expect([submits(), (await app.wallet.activity()).length]).toEqual([0, 0]);
  });

  /** 1Click's clock decides when three minutes are up, whatever the phone's says. */
  it("signs for three minutes of 1Click's time", async () => {
    const gate = (app.phone.face.gate = new Gate()), start = net.now, going = go(app, swap());
    await gate.arrival;
    net.now += seconds(100);
    gate.open();
    expect((await going).legs[0]!.deadline).toBe(Math.floor((start + seconds(280)) / 1000) * 1000);
  });

  it("is not called failed when nobody answered, and then the truth is found", async () => {
    net.submit = "acceptedButSilent";
    const move = await go(app, swap());
    expect(stateOf(move)).toBe("checking");
    net.report(move.legs[0]!.address, "PENDING_DEPOSIT");
    expect(stateOf(await newest(app))).toBe("moving");
    net.report(move.legs[0]!.address, "PROCESSING");
    net.settle();
    expect(stateOf(await newest(app))).toBe("done");
  });

  /** Nothing ever arrived. Only once no block can run it any more may the app say the money never left. */
  it("is only called dead with proof", async () => {
    net.submit = "lost";
    await go(app, swap());
    const now = async () => stateOf(await newest(app));
    net.now += seconds(200);
    expect(await now()).toBe("checking");
    net.now += seconds(15);
    net.silent = new Set(["free.rpc.fastnear.com", "near.drpc.org"]);
    expect(await now()).toBe("checking");
    net.silent.clear();
    net.validSalts = new Set();
    expect(await now()).toBe("checking");
    net.validSalts = new Set(["252812b3"]);
    expect(await now()).toBe("neverLeft");
    expect(net.holdings.get(usdcNear)).toBe(100_000_000n);
  });

  /** intents.near forgets a nonce after its own date, and from then on "unused" proves nothing. */
  it("proves nothing with an unused nonce after the nonce's own date", async () => {
    net.submit = "lost";
    await go(app, swap());
    net.now += minutes(31 * 24 * 60);
    expect(stateOf(await newest(app))).toBe("checking");
  });

  it("that was refused is checked too, and a failure before the money left waits for NEAR to say so", async () => {
    net.submit = "refused";
    const move = await go(app, swap());
    expect(stateOf(move)).toBe("checking");
    net.report(move.legs[0]!.address, "FAILED");
    expect(stateOf(await newest(app))).toBe("checking");
    net.now += seconds(211);
    expect(stateOf(await newest(app))).toBe("neverLeft");
  });

  it("is not undone by an older answer that was slow to come", async () => {
    await go(app, swap());
    const gate = new Gate();
    net.slow.set("status", gate);
    const slow = app.wallet.refresh();
    await gate.arrival;
    net.settle();
    expect(stateOf(await newest(app))).toBe("done");
    gate.open();
    expect(stateOf((await slow)[0]!)).toBe("done");
  });

  it("says what a refund brought back, and a word nobody knows decides nothing", async () => {
    const move = await go(app, swap()), { address } = move.legs[0]!;
    net.report(address, "REJUVENATED");
    expect(stateOf(await newest(app))).toBe("moving");
    net.report(address, "FAILED");
    expect(stateOf(await newest(app))).toBe("held");
    net.report(address, "REFUNDED", { refundedAmount: "9999000" });
    const back = await newest(app);
    expect([stateOf(back), exactText(back.legs[0]!.refunded!), back.legs[0]!.received]).toEqual(["returned", "9.999", undefined]);
    expect(back.into).toEqual(move.into);
  });

  it("is followed to its end", async () => {
    const seen: string[] = [], move = await go(app, swap());
    await new Promise<void>((resolve) => {
      app.wallet.follow(move, (next) => {
        seen.push(stateOf(next));
        net.settle();
        if (stateOf(next) === "done") resolve();
      });
    });
    expect(seen).toEqual(["moving", "done"]);
  });
});

describe("a send", () => {
  it("is done when the payment is there and not before", async () => {
    const move = await go(app, send());
    expect([move.kind, move.network, move.recipient, exactText(move.into.amount)]).toEqual(["send", "base", friend, "9.98"]);
    net.settle(null);
    expect(stateOf(await newest(app))).toBe("moving");
    net.report(move.legs[0]!.address, "SUCCESS", { amountOut: "9980000", destinationChainTxHashes: [{ hash: "0x99e026548446c044", explorerUrl: "" }] });
    expect(stateOf(await newest(app))).toBe("done");
  });

  it("is refused where the money would be lost, before anything is asked", async () => {
    const refused = (kind: string, spend = send()) => expect(live(app, spend), kind).rejects.toThrow(spendRefused(kind));
    await refused("badAddress", send("10", friend.replace("b", "B")));
    await refused("tokenContract", send("10", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"));
    await refused("badAddress", send("10", "nobody-has-this.near", "near"));
    await refused("networkNotSupported", send("1", "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa", "xrp"));
    net.depositAddresses = [...freshAddresses];
    const own = await app.wallet.receive(usdc, "base");
    await refused("ownAddress", send("10", own.address.toLowerCase()));
    await refused("ownAddress", send("10", sampleKeys().near.hex, "near"));
    // A comment nobody can carry must not vanish on the way.
    await refused("networkNotSupported", send("10", friend, "base", "memo 1234"));
    expect(submits()).toBe(0);
    await live(app, send("10", "root.near", "near"));
  });

  it("of what is not there is refused", async () => {
    const estimate = (spend = swap()) => app.wallet.estimate(spend);
    await expect(estimate(swap("100.000001"))).rejects.toThrow(spendRefused("notEnough"));
    await expect(estimate(swap("0"))).rejects.toThrow(spendRefused("nothingToSpend"));
    await expect(estimate(swap("1", usdc, usdc))).rejects.toThrow(spendRefused("sameCoin"));
    await expect(estimate(swap(null, ether, usdc))).rejects.toThrow(spendRefused("nothingToSpend"));
    await expect(estimate({ ...swap(null), from: "nep141:unheard-of.near" })).rejects.toThrow(spendRefused("nothingToSpend"));
  });

  it("goes on record with the address that was signed, not the letters that were typed", async () => {
    expect((await go(app, send("5", `  ${friend}\n`))).recipient).toBe(friend);
  });
});

/** Every quote says it comes from Ryme, and nothing else does. Nothing at all says who is asking. */
it("names the app in quotes only, and never the person", async () => {
  await go(app, send());
  await app.wallet.balances();
  const hosts = new Set(["1click.chaindefuser.com", "free.rpc.fastnear.com", "near.drpc.org", "api.hyperliquid.xyz", "api.kraken.com", "toncenter.com"]);
  for (const { url, body } of net.requests) {
    expect(hosts).toContain(new URL(url).host);
    for (const word of ["telegram", "authorization", "api-key", "apikey"]) expect((url + body).toLowerCase()).not.toContain(word);
    expect(`${url}${body}`.includes('"referral":"ryme"'), url).toBe(url.endsWith("/quote"));
  }
});
