import { createHash } from "node:crypto";
import { Address, beginCell, Cell, comment, internal, loadMessage, loadMessageRelaxed, SendMode, storeMessageRelaxed } from "@ton/core";
import { initWasm, TW, type WalletCore } from "@trustwallet/wallet-core";
import { beforeAll, beforeEach, describe, expect, it, test } from "vitest";
import { exactText } from "../src/amount";
import { stateOf } from "../src/engine/activity";
import { readTon, writeTon } from "../src/engine/addresses";
import { hours, minutes, seconds } from "../src/engine/clock";
import { gramAsset } from "../src/engine/coins";
import { at, units } from "../src/engine/json";
import { cleanComment, type Spend } from "../src/engine/spend";
import { addressOf, checkOrder, draftOrder, signOrder, type TonOrder } from "../src/engine/ton-message";
import { type Engine, byFace, engine, ether, go, gram, isUnsettled, newest, spendRefused, swap, usdc } from "./engine";
import { type PretendNetwork, usdcNear } from "./pretend-network";
import { Gate } from "./pretend-phone";
import { byPassword, sampleKeys, some, tonOrders } from "./support";

/** Somebody's address on TON, made up here. */
const person = writeTon(`0:${"5a".repeat(32)}`), other = writeTon(`0:${"6b".repeat(32)}`);
const bounceable = (friendly: string) => Address.parse(friendly).toString({ bounceable: true, urlSafe: true });

let app: Engine, net: PretendNetwork, me: string;
const own = () => net.ton.get(readTon(me)!.raw)!;
beforeEach(async () => {
  app = await engine();
  net = app.net;
  me = app.account.ton.address;
  net.payTon(me, 10_000_000_000n);
});
const pay = (typed: string | null = "2", to = person, words = ""): Spend => ({ from: "GRAM", amount: typed === null ? null : some(typed, 9), goal: { kind: "send", to, network: "ton", comment: words }, slippage: 50 });

describe("a message for TON", () => {
  let core: WalletCore;
  beforeAll(async () => {
    core = await initWasm();
  });
  const order = (change: Partial<TonOrder> = {}): TonOrder => ({ to: person, units: 2_000_000_000n, comment: "memo 1234", bounce: false, seqno: 7, until: 1_797_665_505, isFirst: false, ...change });

  /** What the contract reads, in its order. The two libraries lay the same message out differently: one puts the comment in a cell of its own. */
  const readBody = (body: Cell) => {
    const read = body.beginParse(), signature = read.loadBuffer(64), says = read.asCell().beginParse();
    const head = [says.loadUint(32), says.loadUint(32), says.loadUint(32), says.loadUint(8), says.loadUint(8)], { info, init, body: words } = loadMessageRelaxed(says.loadRef().beginParse());
    if (info.type !== "internal") throw new Error("Not a payment");
    expect(says.remainingBits + says.remainingRefs).toBe(0);
    return { signature: signature.length, head, to: info.dest.toString(), value: info.value.coins, bounce: info.bounce, bounced: info.bounced, init, words: words.hash().toString("hex") };
  };

  /** wallet-core signs the same payment with the same key. */
  test.each<Partial<TonOrder>>([{}, { comment: "" }, { seqno: 0, isFirst: true }, { to: bounceable(person), bounce: true }, { units: 1n }, { units: 123_456_789_012_345n, comment: "é😀" }])(
    "is the one wallet-core signs: %o", async (change) => {
      const one = order(change), { ton } = sampleKeys(), proof = await signOrder(one, ton);
      const input = TW.TheOpenNetwork.Proto.SigningInput.create({
        privateKey: (ton as unknown as { secret: Uint8Array }).secret,
        messages: [TW.TheOpenNetwork.Proto.Transfer.create({
          dest: one.to, amount: Uint8Array.from(Buffer.from(one.units.toString(16).padStart(32, "0"), "hex")), mode: 3, bounceable: one.bounce, comment: one.comment,
        })],
        sequenceNumber: one.seqno, expireAt: one.until, walletVersion: TW.TheOpenNetwork.Proto.WalletVersion.WALLET_V4_R2,
      });
      const signed = core.AnySigner.sign(TW.TheOpenNetwork.Proto.SigningInput.encode(input).finish(), core.CoinType.ton);
      const theirs = TW.TheOpenNetwork.Proto.SigningOutput.decode(signed), mine = loadMessage(Cell.fromBase64(proof.boc).beginParse());
      expect(theirs.errorMessage).toBe("");
      const reference = loadMessage(Cell.fromBase64(theirs.encoded).beginParse());
      const expected = readBody(reference.body);
      // It lets the very first message live for ever. Ours ends like every other, or nobody could prove that it never left.
      if (one.isFirst) expect(expected.head.splice(1, 1, one.until)).toEqual([0xffffffff]);
      expect(readBody(mine.body)).toEqual(expected);
      expect(readBody(mine.body)).toMatchObject({ head: [698983191, one.until, one.seqno, 0, 3], value: one.units, bounce: one.bounce });
      expect(proof.body).toBe(mine.body.hash().toString("base64"));
      expect(mine.init?.code?.hash().toString("hex")).toBe(reference.init?.code?.hash().toString("hex"));
      expect(mine.init?.data?.hash().toString("hex")).toBe(reference.init?.data?.hash().toString("hex"));
      expect([one.isFirst, mine.init !== undefined && mine.init !== null]).toEqual([one.isFirst, one.isFirst]);
    });

  it("is the same bytes every time, the ones test/buffer.test.ts expects on a phone", async () => {
    for (const { order: one, boc, body } of tonOrders) {
      const proof = await signOrder(one, sampleKeys().ton);
      expect([createHash("sha256").update(proof.boc).digest("hex"), proof.body]).toEqual([boc, body]);
    }
  });

  it("is not signed when it says anything else", () => {
    const build = (more: { mode?: number; wallet?: number; until?: number; seqno?: number; op?: number; twice?: boolean; to?: string; value?: bigint; bounce?: boolean; words?: Cell | null; init?: boolean } = {}) => {
      const message = internal({
        to: Address.parse(more.to ?? person), value: more.value ?? 2_000_000_000n, bounce: more.bounce ?? false, body: more.words === null ? undefined : (more.words ?? comment("memo 1234")),
        init: more.init ? { code: beginCell().endCell(), data: beginCell().endCell() } : undefined,
      });
      const cell = beginCell().storeUint(more.wallet ?? 698983191, 32).storeUint(more.until ?? 1_797_665_505, 32).storeUint(more.seqno ?? 7, 32).storeUint(more.op ?? 0, 8);
      for (let count = 0; count < (more.twice ? 2 : 1); count += 1) cell.storeUint(more.mode ?? 3, 8).storeRef(beginCell().store(storeMessageRelaxed(message)));
      return cell.endCell();
    };
    const check = (cell: Cell) => () => checkOrder(cell, order());
    check(build())();
    for (const [what, change] of Object.entries({
      wallet: { wallet: 1 }, deadline: { until: 1_797_665_506 }, seqno: { seqno: 8 }, action: { op: 1 }, mode: { mode: SendMode.CARRY_ALL_REMAINING_BALANCE }, "one payment": { twice: true }, kind: { init: true },
      receiver: { to: other }, amount: { value: 2_000_000_001n }, bounce: { bounce: true }, comment: { words: comment("memo 1235") },
    })) expect(check(build(change)), what).toThrow(`Not the payment that was approved: ${what}`);
    expect(check(build({ words: null }))).toThrow();
    expect(check(build({ words: beginCell().storeUint(0x0f8a7ea5, 32).endCell() }))).toThrow();
  });

  it("without a signature costs the same to look at, and opens nothing", async () => {
    const { ton } = sampleKeys(), draft = await draftOrder(order({ isFirst: true, seqno: 0 }), ton.publicKey), body = Cell.fromBase64(draft.body).beginParse();
    expect(body.loadBuffer(64).every((byte) => byte === 0)).toBe(true);
    expect(draft.code !== null && draft.data !== null).toBe(true);
    expect(addressOf(ton.publicKey)).toBe(me);
  });
});

describe("GRAM", () => {
  it("is what sits at the wallet's own address, and 1Click never holds it", async () => {
    net.holdings.set(gramAsset, 3_000_000_000n);
    const { rows } = await app.wallet.balances(), [mine, inside] = [rows.find((row) => row.id === "GRAM")!, rows.find((row) => row.id === gramAsset)!];
    expect([exactText(mine.amount!), exactText(inside.amount!), inside.name]).toEqual(["10", "3", "Gram in NEAR Intents"]);
    const place = await app.wallet.receive(gram, "ton");
    expect(place).toEqual({ address: me, memo: null, minimum: null, came: null, expires: null });
    expect(net.count("quote")).toBe(0);
  });

  it("goes to somebody with a comment, in one message, with its fee on top", async () => {
    const seen = await app.wallet.estimate(pay("2", person, "memo 1234"));
    expect([exactText(seen.pays.amount), exactText(seen.gets.amount), exactText(seen.payment!.fee)]).toEqual(["2", "2", "0.0005"]);
    const move = await app.wallet.approve(seen, byFace);
    expect([stateOf(move), move.kind, move.network, move.recipient, move.comment]).toEqual(["moving", "send", "ton", person, "memo 1234"]);
    expect(net.tonPayments).toEqual([{ to: readTon(person)!.raw, units: 2_000_000_000n, bounce: false, comment: "memo 1234" }]);
    expect(own().balance).toBe(7_999_500_000n);
    expect(stateOf(await newest(app))).toBe("done");
    expect(net.count("quote")).toBe(0);
    // The second one carries no contract with it and has the next number.
    await go(app, pay("1", other));
    expect(net.tonPayments).toHaveLength(2);
    expect(own().seqno).toBe(2);
  });

  it("is written down, message and all, before it is sent", async () => {
    const seen = await app.wallet.estimate(pay()), gate = new Gate();
    net.slow.set("message", gate);
    let isGone = false;
    const going = app.wallet.approve(seen, byFace, undefined, () => (isGone = true));
    await gate.arrival;
    expect(isGone).toBe(true);
    const [kept] = await app.wallet.activity();
    expect([stateOf(kept!), kept!.isUntold, kept!.legs[0]!.ton!.seqno]).toEqual(["checking", true, 0]);
    expect(net.tonMessages).toEqual([kept!.legs[0]!.ton!.boc]);
    gate.open();
    await going;
    app.phone.notes.failWrite = 0;
    await expect(go(app, pay("1", other))).rejects.toThrow("Not saved");
    expect(net.tonMessages).toHaveLength(1);
  });

  it("leaves enough behind for the fee", async () => {
    const refused = (kind: string, spend: Spend, more = {}) => expect(app.wallet.estimate(spend), kind).rejects.toThrow(spendRefused(kind, more));
    const keep = some("0.02", 9);
    await refused("needsFee", pay("9.99"), { keep });
    await refused("needsFee", swap("9.99", gram, usdc), { keep });
    await refused("notEnough", pay("10.000000001"));
    await refused("nothingToSpend", pay("0"));
    await go(app, pay("9.98"));
    expect(own().balance).toBe(19_500_000n);
    net.now += minutes(1);
    await refused("needsFee", pay(null), { keep });
    expect(net.tonPayments).toHaveLength(1);
  });

  it("is refused at the wallet's own address, a token's contract, a testnet address and a mistyped one", async () => {
    const refused = (kind: string, to: string) => expect(app.wallet.estimate(pay("1", to)), to).rejects.toThrow(spendRefused(kind));
    const jetton = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
    for (const spelled of [me, bounceable(me)]) await refused("ownAddress", spelled);
    for (const spelled of [jetton, Address.parse(jetton).toString({ bounceable: false })]) await refused("tokenContract", spelled);
    await refused("badAddress", Address.parse(person).toString({ testOnly: true, bounceable: false }));
    await refused("badAddress", `${person.slice(0, -1)}${person.endsWith("A") ? "B" : "A"}`);
    await refused("badAddress", readTon(person)!.raw);
    expect(net.tonMessages).toEqual([]);
  });

  it("asks for its money back only from a contract that is there", async () => {
    // Nobody ever used this one, so a payment that may bounce would come straight back.
    await go(app, pay("1", bounceable(person)));
    net.ton.set(readTon(other)!.raw, { balance: 5n, seqno: 3, key: null });
    await go(app, pay("1", bounceable(other)));
    await go(app, pay("1", other));
    expect(net.tonPayments.map((one) => one.bounce)).toEqual([false, true, false]);
  });

  it("that a contract sends back is back, less the fee", async () => {
    net.ton.set(readTon(other)!.raw, { balance: 5n, seqno: 1, key: null, refuses: true });
    await go(app, pay("3", bounceable(other)));
    const back = await newest(app);
    expect([stateOf(back), exactText(back.legs[0]!.refunded!)]).toEqual(["returned", "2.999"]);
  });

  it("carries a comment letter by letter, without the letters nobody can see", async () => {
    expect(cleanComment("  memo\u202e 12\u200e34\n")).toBe("memo 1234");
    expect(cleanComment("two\nlines")).toBe("two\nlines");
    expect(cleanComment(undefined)).toBe("");
    await expect(app.wallet.estimate(pay("1", person, "é".repeat(251)))).rejects.toThrow(spendRefused("networkNotSupported"));
    await go(app, pay("1", person, "Ünïcødé 😀"));
    expect(net.tonPayments[0]!.comment).toBe("Ünïcødé 😀");
  });
});

describe("a swap", () => {
  it("into GRAM pays out to the own TON address, and is done when it is there", async () => {
    net.assets.get(gramAsset)!.price = 2;
    const move = await go(app, swap("20", usdc, gram)), { address } = move.legs[0]!, asked = at(net.quotes.get(address), "quoteRequest");
    expect([at(asked, "recipient"), at(asked, "recipientType"), at(asked, "refundTo"), at(asked, "refundType"), at(asked, "depositMode")]).toEqual([me, "DESTINATION_CHAIN", app.account.id, "INTENTS", "SIMPLE"]);
    expect([stateOf(move), move.into.symbol, net.holdings.get(usdcNear)]).toEqual(["moving", "GRAM", 80_000_000n]);
    net.settle(null);
    // 1Click says it worked and names no payment yet.
    expect(stateOf(await newest(app))).toBe("moving");
    net.report(address, "SUCCESS", { amountOut: "9980000000", destinationChainTxHashes: [{ hash: "a".repeat(64), explorerUrl: "" }] });
    const done = await newest(app);
    expect([stateOf(done), exactText(done.into.amount), own().balance]).toEqual(["done", "9.98", 19_980_000_000n]);
  });

  it("from GRAM is one payment to 1Click's address, with refunds to the own address", async () => {
    const move = await go(app, swap("4", gram, usdc)), leg = move.legs[0]!, asked = at(net.quotes.get(leg.address), "quoteRequest");
    expect([at(asked, "depositType"), at(asked, "refundTo"), at(asked, "refundType"), at(asked, "recipient"), at(asked, "recipientType"), at(asked, "depositMode"), at(asked, "dry")])
      .toEqual(["ORIGIN_CHAIN", me, "ORIGIN_CHAIN", app.account.id, "INTENTS", "SIMPLE", false]);
    expect(net.tonPayments).toEqual([{ to: readTon(leg.address)!.raw, units: 4_000_000_000n, bounce: false, comment: "" }]);
    expect([net.count("submit-intent"), stateOf(move)]).toEqual([0, "moving"]);
    net.settle();
    expect(stateOf(await newest(app))).toBe("done");
    expect(net.holdings.get(usdcNear)).toBe(107_984_000n);
  });

  it("from GRAM keeps the minimum on screen, and a refund comes back on TON", async () => {
    const seen = await app.wallet.estimate(swap("4", gram, ether));
    net.loss = 0.0045;
    const move = await app.wallet.approve(seen, byFace), { address } = move.legs[0]!;
    expect(units(at(net.quotes.get(address), "quote", "minAmountOut"))).toBeGreaterThanOrEqual(seen.atLeast.units);
    net.report(address, "REFUNDED", { refundedAmount: "3960000000" });
    const back = await newest(app);
    expect([stateOf(back), exactText(back.legs[0]!.refunded!)]).toEqual(["returned", "3.96"]);
    net.loss = 0.02;
    await expect(app.wallet.approve(seen, byFace)).rejects.toThrow(spendRefused("alreadySent"));
  });

  it("of GRAM inside NEAR Intents into GRAM brings it to the own address", async () => {
    net.holdings.set(gramAsset, 3_000_000_000n);
    const spend: Spend = { from: gramAsset, amount: null, goal: { kind: "swap", into: gram }, slippage: 50 };
    const move = await go(app, spend), asked = at(net.quotes.get(move.legs[0]!.address), "quoteRequest");
    expect([at(asked, "originAsset"), at(asked, "destinationAsset"), at(asked, "recipient"), at(asked, "slippageTolerance")]).toMatchObject([gramAsset, gramAsset, me, { text: "10" }]);
    net.settle();
    expect([stateOf(await newest(app)), net.holdings.get(gramAsset), own().balance]).toEqual(["done", 0n, 12_994_000_000n]);
  });

  /** A live answer with a memo, an address of another chain, or one that had its money: nothing is paid. */
  it("from GRAM is refused when 1Click's address is not one to pay", async () => {
    net.memoIsForced = true;
    await expect(go(app, swap("1", gram, usdc))).rejects.toThrow(expect.objectContaining({ problem: "strangeAddress" }));
    net.memoIsForced = false;
    for (const bad of ["t1QtW2PV1Upo17LX4bJYqJbXEWzrFqAWTmH", Address.parse(person).toString({ testOnly: true })]) {
      net.depositAddresses = [bad];
      await expect(go(app, swap("1", gram, usdc)), bad).rejects.toThrow(expect.objectContaining({ problem: "strangeAddress" }));
    }
    net.depositAddresses = [other, bounceable(other)];
    await go(app, swap("1", gram, usdc));
    await expect(go(app, swap("1", gram, usdc))).rejects.toThrow(expect.objectContaining({ problem: "strangeAddress" }));
    expect(net.tonPayments).toHaveLength(1);
  });
});

describe("one message per approval", () => {
  const isChecking = (move: { legs: { state: string }[] }) => expect(move.legs[0]!.state).toBe("checking");

  it("is how often it pays, however often it is tapped", async () => {
    const seen = await app.wallet.estimate(pay());
    const tries = await Promise.allSettled(Array.from({ length: 6 }, () => app.wallet.approve(seen, byFace)));
    expect([tries.filter((one) => one.status === "fulfilled").length, net.tonMessages.length, net.tonPayments.length]).toEqual([1, 1, 1]);
  });

  it("goes out again as the same bytes when the service is busy, and pays once", async () => {
    net.tonSubmit = "busy";
    isChecking(await go(app, pay()));
    expect(net.count("message")).toBe(4);
    net.tonSubmit = "accepted";
    // The app was closed and opened again. The message is still good, and it is the one that was approved.
    const later = net.app(app.phone);
    await later.wallet.use(app.account);
    await later.wallet.refresh();
    expect(stateOf((await later.wallet.refresh())[0]!)).toBe("done");
    expect(new Set(net.requests.filter(({ url }) => url.endsWith("/message")).map(({ body }) => body)).size).toBe(1);
    expect(net.tonPayments).toHaveLength(1);
  });

  it("with a lost answer is looked up on the chain, and holds the next one back until then", async () => {
    net.tonSubmit = "acceptedButSilent";
    const move = await go(app, pay());
    isChecking(move);
    net.silent.add("transactions");
    const again = await app.wallet.estimate(pay("2", person));
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(isUnsettled);
    net.silent.clear();
    net.tonSubmit = "accepted";
    // It went. Whoever asks again hears that first, and only then decides.
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(spendRefused("lastMayHaveGone"));
    expect(net.tonPayments).toHaveLength(1);
    await app.wallet.approve(again, byFace);
    expect(net.tonPayments).toHaveLength(2);
  });

  it("that never reached the chain is only called dead when the chain itself is past its end", async () => {
    net.tonSubmit = "lost";
    const move = await go(app, pay()), { until } = move.legs[0]!.ton!;
    isChecking(move);
    expect(until * 1000 - net.now).toBeLessThanOrEqual(seconds(90));
    const over = until * 1000 + minutes(2);
    net.now = over;
    isChecking(await newest(app));
    const again = await app.wallet.estimate(pay());
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(spendRefused("unsettled", { until: over }));
    net.now += 1000;
    net.silent.add("masterchainInfo");
    isChecking(await newest(app));
    net.silent.clear();
    net.silent.add("transactions");
    isChecking(await newest(app));
    net.silent.clear();
    expect(stateOf(await newest(app))).toBe("neverLeft");
    net.tonSubmit = "accepted";
    // One service says so, and it could be wrong. Whoever pays again hears that once.
    await expect(app.wallet.approve(again, byFace)).rejects.toThrow(spendRefused("lastMayHaveGone"));
    await app.wallet.approve(again, byFace);
    expect([net.tonPayments.length, own().balance]).toEqual([1, 7_999_500_000n]);
  });

  /** The same words in another wallet used the number first. Ours can never run, and only the list of transactions says so. */
  it("whose number somebody else used never left, and a used number alone is no proof that it paid", async () => {
    net.isTonStuck = true;
    const move = await go(app, pay()), elsewhere = sampleKeys().ton;
    net.isTonStuck = false;
    const rival = await signOrder({ to: other, units: 1_000_000_000n, comment: "", bounce: false, seqno: 0, until: Math.floor(net.now / 1000) + 60, isFirst: true }, elsewhere);
    await net.http({ url: "https://toncenter.com/api/v3/message", method: "POST", body: JSON.stringify({ boc: rival.boc }), timeout: 1 });
    net.mine();
    expect(net.tonPayments.map((one) => one.to)).toEqual([readTon(other)!.raw]);
    expect(stateOf(await newest(app))).toBe("moving");
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    expect(stateOf(await newest(app))).toBe("neverLeft");
  });

  /** Accepted and not in a block yet: the next number is still the same, so the next message would push this one out. */
  it("waits for its turn in the chain before the next one is signed", async () => {
    net.isTonStuck = true;
    const first = await go(app, pay("2", person));
    expect(stateOf(first)).toBe("moving");
    const next = await app.wallet.estimate(pay("3", other));
    await expect(app.wallet.approve(next, byFace)).rejects.toThrow(spendRefused("unsettled", { until: first.legs[0]!.deadline + minutes(2) }));
    net.mine();
    net.isTonStuck = false;
    await app.wallet.approve(next, byFace);
    expect(net.tonPayments.map((one) => one.units)).toEqual([2_000_000_000n, 3_000_000_000n]);
  });

  it("that ran without the money for it paid nothing, and says so once its time is over", async () => {
    net.isTonStuck = true;
    const move = await go(app, pay("9"));
    own().balance = 1_000_000_000n;
    net.mine();
    expect([net.tonPayments.length, own().seqno]).toEqual([0, 1]);
    expect(stateOf(await newest(app))).toBe("moving");
    net.now = move.legs[0]!.deadline + minutes(2) + 1000;
    expect(stateOf(await newest(app))).toBe("neverLeft");
  });

  it("is in the chain's time, and a phone whose clock is far off signs nothing", async () => {
    const seen = await app.wallet.estimate(pay());
    const phoneAhead = net.app(app.phone, { clock: { ...net.clock, now: () => net.now + hours(1) } });
    await phoneAhead.wallet.use(app.account);
    const there = await phoneAhead.wallet.estimate(pay());
    await expect(phoneAhead.wallet.approve(there, byFace)).rejects.toThrow(expect.objectContaining({ problem: "notFresh" }));
    expect(net.tonMessages).toEqual([]);
    expect(stateOf(await app.wallet.approve(seen, byFace))).toBe("moving");
  });

  it("is not signed after a Face ID that took too long, with a wrong password, or for a wallet that is not this one", async () => {
    const gate = (app.phone.face.gate = new Gate()), doomed = go(app, pay());
    await gate.arrival;
    net.now += seconds(61);
    gate.open();
    await expect(doomed).rejects.toThrow(spendRefused("stale"));
    app.phone.face.gate = null;
    await expect(go(app, pay(), byPassword("wrong horse"))).rejects.toThrow();
    expect(net.tonMessages).toEqual([]);
  });

  it("is never more than one for two copies of the app at the same moment", async () => {
    const copy = net.app(app.phone);
    await copy.wallet.use(app.account);
    const [one, two] = [await app.wallet.estimate(pay("2", person)), await copy.wallet.estimate(pay("2", person))];
    const tries = await Promise.allSettled([app.wallet.approve(one, byFace), copy.wallet.approve(two, byFace)]);
    expect(tries.filter((each) => each.status === "fulfilled")).toHaveLength(1);
    expect((tries.find((each) => each.status === "rejected") as PromiseRejectedResult).reason).toEqual(isUnsettled);
    expect([net.tonMessages.length, net.tonPayments.length]).toEqual([1, 1]);
  });
});

describe("toncenter", () => {
  it("is asked one thing at a time, with a second between, and left alone longer when it says so", async () => {
    let running = 0, most = 0;
    const times: number[] = [], clock = net.clock, http = net.http;
    const busy = net.app(undefined, {
      http: async (request) => {
        if (!request.url.includes("toncenter")) return http(request);
        times.push(clock.steady());
        most = Math.max(most, (running += 1));
        const answer = await http(request);
        running -= 1;
        return times.length === 3 ? { status: 429, body: new Uint8Array() } : answer;
      },
    });
    await busy.wallet.use(app.account);
    await Promise.all(Array.from({ length: 5 }, () => busy.wallet.balances()));
    expect(most).toBe(1);
    const gaps = times.slice(1).map((time, index) => time - times[index]!);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1100);
    expect(gaps[2]).toBeGreaterThanOrEqual(2200);
  });

  it("silent does not take the other coins with it for ten minutes, and after that the read has failed", async () => {
    await app.wallet.balances();
    net.silent.add("toncenter.com");
    net.now += minutes(10);
    const { rows, readTon: read } = await app.wallet.balances();
    expect([exactText(rows.find((row) => row.id === "GRAM")!.amount!), net.now - read]).toEqual(["10", minutes(10)]);
    net.now += 1;
    await expect(app.wallet.balances()).rejects.toThrow("No answer");
  });

  it("that leaves the wallet's own address out of an answer is not a balance of zero", async () => {
    const seen = await app.wallet.estimate(pay());
    net.ton.clear();
    await expect(app.wallet.approve(seen, byFace)).rejects.toThrow("Unreadable");
    expect(net.tonMessages).toEqual([]);
  });
});
