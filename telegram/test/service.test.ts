import { beforeEach, describe, expect, it, test } from "vitest";
import { amount, compare, exactText } from "../src/amount";
import type { Move, State } from "../src/engine/activity";
import { hours, minutes, seconds } from "../src/engine/clock";
import { gramAsset } from "../src/engine/coins";
import { at, list, type JsonObject, text, units } from "../src/engine/json";
import { showMove, showNetwork } from "../src/engine/show";
import type { Activity, ActivityStatus, SendRequest, SwapRequest, WalletService } from "../src/wallet";
import { eth, memo, near, PretendNetwork, usdcBase, usdcNear } from "./pretend-network";
import { Gate, PretendPhone, tick } from "./pretend-phone";
import { byPassword, face, firstLook, freshAddresses, friend, goodAddresses, password, phrase, phraseWords, problem, sampleKeys, says, some } from "./support";

let net: PretendNetwork, phone: PretendPhone;
beforeEach(() => {
  net = new PretendNetwork();
  phone = new PretendPhone();
});

/** The app starting: the same phone, nothing in memory. */
const start = async (): Promise<WalletService> => {
  const { service } = net.app(phone);
  await service.open();
  return service;
};
/** Open, with these balances on screen. */
async function opened(holdings: Record<string, bigint> = { [usdcNear]: 100_000_000n }): Promise<WalletService> {
  net.holdings = new Map(Object.entries(holdings));
  await (await start()).restore(phraseWords, password);
  const live = await start();
  await live.unlock(face);
  await live.snapshot();
  return live;
}
const coinOf = (live: WalletService, id: string) => live.lastSnapshot()?.coins.find((one) => one.id === id);
const balance = async (live: WalletService, id: string) => says((await live.snapshot()).coins.find((one) => one.id === id)?.balance);
const swap = (pay = "10", from = "USDC", to = "ETH"): SwapRequest => ({ from, to, pay: some(pay, 18), slippage: 0.005 });
const send = (typed = "10", to = friend, network = showNetwork("base")): SendRequest => ({ coin: "USDC", network, address: to, amount: some(typed, 18) });
const submits = () => net.count("submit-intent");
const signed = () => net.submitted.map((intent) => at(list(at(intent, "intents"))![0], "tokens") as JsonObject);
const settled = (live: WalletService, from: Activity) =>
  new Promise<Activity[]>((resolve) => {
    const seen: Activity[] = [], stop = live.follow(from, (next) => {
      seen.push(next);
      if (["done", "refunded", "neverLeft", "held"].includes(next.status.kind)) {
        stop();
        resolve(seen);
      }
    });
  });

describe("the door", () => {
  it("of a phone with nothing on it is create, and of one with a wallet unlock", async () => {
    const { service } = net.app(phone);
    expect(await service.open()).toEqual({ kind: "empty" });
    expect(service.lastSnapshot()).toBeNull();
    await service.create(password);
    expect(await net.app(phone).service.open()).toEqual({ kind: "locked" });
  });

  it("says when this Telegram keeps no secrets, and when the phone does not answer", async () => {
    const nowhere = net.app({ ...phone, secrets: null } as never).service;
    expect(await nowhere.open()).toEqual({ kind: "unsupported" });
    expect((await problem(nowhere.create(password))).kind).toBe("keyTrouble");
    await (await start()).create(password);
    for (const store of [phone.secrets, phone.notes]) {
      store.isSilent = true;
      expect(await net.app(phone).service.open()).toEqual({ kind: "unreadable" });
      store.isSilent = false;
    }
    phone.secrets.isLocked = true;
    expect(await net.app(phone).service.open()).toEqual({ kind: "unreadable" });
    phone.secrets.isLocked = false;
    phone.secrets.items.clear();
    expect(await net.app(phone).service.open()).toEqual({ kind: "keyGone" });
  });

  it("opens the same account from the same words on another phone", async () => {
    const live = await start();
    await live.create(password);
    expect(await problem(live.backupWords("wrong horse"))).toEqual({ kind: "wrongPassword" });
    const words = await live.backupWords(password);
    expect(words).toHaveLength(12);
    const other = net.app(new PretendPhone()).service;
    await other.open();
    expect(await problem(other.restore([...words.slice(1), "ankor"], password))).toEqual({ kind: "unknownWord", word: "ankor" });
    for (const bad of [Array<string>(12).fill("abandon"), words.slice(1)]) expect(await problem(other.restore(bad, password))).toEqual({ kind: "wordsDoNotMatch" });
    expect(await problem(other.restore(words, "12345678"))).toEqual({ kind: "weakPassword" });
    await other.restore(words, "another password");
    for (const [coin, network] of [["NEAR", "near"], ["GRAM", "ton"]] as const) {
      const place = showNetwork(network);
      expect((await other.deposit(coin, place)).address).toBe((await live.deposit(coin, place)).address);
    }
  });

  it("knows whether the words are on paper, also after a restart", async () => {
    const live = await start();
    await live.create(password);
    expect(live.isBackedUp()).toBe(false);
    await live.markBackedUp();
    expect((await start()).isBackedUp()).toBe(true);
    phone = new PretendPhone();
    const other = await start();
    await other.restore(phraseWords, password);
    // Whoever typed them has them.
    expect(other.isBackedUp()).toBe(true);
  });

  it("gives a wallet made a moment ago its first screen while TON is silent", async () => {
    net.silent.add("toncenter.com");
    const live = await start();
    await live.create(password);
    expect((await live.snapshot()).coins).toHaveLength(25);
    phone = new PretendPhone();
    const old = await start();
    await old.restore(phraseWords, password);
    // This one may hold GRAM, and nobody said so either way.
    expect(await problem(old.snapshot())).toEqual({ kind: "offline" });
  });
});

describe("an approval", () => {
  it("falls back to the password when the face says no", async () => {
    const live = await opened(), quote = await live.swapQuote(swap());
    phone.face.saysYes = false;
    expect(await problem(live.swap(quote, face))).toEqual({ kind: "faceRefused" });
    expect(await problem(live.swap(quote, byPassword("wrong horse")))).toEqual({ kind: "wrongPassword" });
    expect(submits()).toBe(0);
    expect((await live.swap(quote, byPassword())).status).toEqual({ kind: "moving", reached: "left" });
    expect(submits()).toBe(1);
    expect(phone.face.reasons).toEqual([firstLook, "Open your wallet", "Swap 10 USDC into ETH"]);
  });

  it("with a new password retires the old one", async () => {
    const live = await opened();
    await live.changePassword("a brand new one", byPassword());
    expect(await problem(live.unlock(byPassword()))).toEqual({ kind: "wrongPassword" });
    expect(await problem(live.changePassword("another one", byPassword()))).toEqual({ kind: "wrongPassword" });
    expect((await live.backupWords("a brand new one")).join(" ")).toBe(phrase);
  });

  it("says until when to wait after too many wrong passwords", async () => {
    const live = await opened();
    for (let miss = 0; miss < 3; miss += 1) expect((await problem(live.unlock(byPassword("wrong horse")))).kind).toBe("wrongPassword");
    expect(await problem(live.unlock(byPassword()))).toEqual({ kind: "waitBeforeTrying", until: new Date(net.now + seconds(30)) });
  });
});

describe("the numbers on screen", () => {
  it("are what the engine read", async () => {
    const live = await opened({ [usdcNear]: 7_000_000n, [usdcBase]: 5_250_001n, [eth]: 10n ** 18n + 1n });
    const snapshot = await live.snapshot(), [usdc, ether] = [coinOf(live, "USDC")!, coinOf(live, "ETH")!];
    expect([snapshot.coins.length, new Set(snapshot.coins.map((one) => one.id)).size]).toEqual([25, 25]);
    expect([says(usdc.balance), usdc.price, usdc.dayChange, usdc.hasChart, usdc.isOffered, usdc.decimals]).toEqual(["12.250001", 1, 0.0003, true, true, 18]);
    expect([says(ether.balance), ether.price, ether.dayChange, ether.hasChart]).toEqual(["1.000000000000000001", 2000, 0.25, true]);
    expect(ether.networks.map((one) => one.name)).toEqual(["Ethereum", "Base", "Arbitrum", "Optimism"]);
    expect(coinOf(live, "BTC")!.networks.map((one) => one.id)).toEqual(["btc"]);
    expect(live.lastSnapshot()).toBe(snapshot);
    expect([snapshot.readAt.getTime(), snapshot.unlisted]).toEqual([net.now, undefined]);
  });

  it("keep GRAM's fee out of what can be spent", async () => {
    const live = await opened();
    expect([says(coinOf(live, "GRAM")!.balance), says(coinOf(live, "GRAM")!.spendable)]).toEqual(["0", "0"]);
    net.payTon((await live.deposit("GRAM", showNetwork("ton"))).address, 5_000_000_000n);
    await live.snapshot();
    const gram = coinOf(live, "GRAM")!;
    expect([says(gram.balance), says(gram.spendable), gram.networks]).toEqual(["5", "4.98", [{ id: "ton", name: "TON", canSend: true, takesComment: true }]]);
    expect(coinOf(live, "USDT")!.networks.find((one) => one.id === "ton")).toMatchObject({ canSend: false, takesComment: false });
    expect(says(coinOf(live, "USDC")!.spendable)).toBe("100");
  });

  /** Held, but not one of the app's coins: its own name, and only a swap out of it. */
  it("show a stranger under its own name", async () => {
    net.assets.set("nep141:usdc.gnosis", { symbol: "USDC", chain: "gnosis", decimals: 6, price: 1 });
    const live = await opened({ "nep141:usdc.gnosis": 3_000_000n, [eth]: 10n ** 18n }), stranger = coinOf(live, "nep141:usdc.gnosis")!;
    expect([stranger.name, says(stranger.balance), stranger.isOffered, stranger.networks]).toEqual(["USDC on gnosis", "3", false, []]);
    await live.swap(await live.swapQuote(swap("3", "nep141:usdc.gnosis")), face);
    expect(signed()).toEqual([{ "nep141:usdc.gnosis": "3000000" }]);
    // Its move is its own, and not the app's USD Coin.
    expect([(await live.activity("USDC")).length, (await live.activity("nep141:usdc.gnosis")).length]).toEqual([0, 1]);
  });

  it("stay as they were after a failed read, with their age, also the next time the app starts", async () => {
    const live = await opened(), good = live.lastSnapshot()!;
    net.now += hours(1);
    net.silent = new Set(["free.rpc.fastnear.com", "near.drpc.org"]);
    expect(await problem(live.snapshot())).toEqual({ kind: "offline" });
    expect(live.lastSnapshot()).toBe(good);
    const next = await start();
    expect([next.lastSnapshot()!.coins, next.lastSnapshot()!.readAt]).toEqual([good.coins, good.readAt]);
    expect(await problem(next.snapshot())).toEqual({ kind: "offline" });
  });

  /** NEAR answered and the prices did not. USDC would count as nothing, so it is not a good read. */
  it("do not call a lost price less money", async () => {
    const good = (await opened({ [usdcNear]: 100_000_000n, [eth]: 10n ** 18n })).lastSnapshot()!;
    net.silent.add("tokens");
    const next = await start();
    expect(await problem(next.snapshot())).toEqual({ kind: "offline" });
    expect(next.lastSnapshot()!.coins).toEqual(good.coins);
    // Hyperliquid silent: 1Click's list still has every price, and only the day's change is missing.
    net.silent = new Set(["api.hyperliquid.xyz"]);
    await next.snapshot();
    expect([coinOf(next, "ETH")!.price, coinOf(next, "ETH")!.dayChange]).toEqual([2000, null]);
  });

  it("have an amount without a price when there is nothing to fall back on", async () => {
    net.silent.add("tokens");
    await (await start()).restore(phraseWords, password);
    net.holdings.set(usdcNear, 100_000_000n);
    const live = await start();
    await live.snapshot();
    expect([says(coinOf(live, "USDC")!.balance), coinOf(live, "USDC")!.price]).toEqual(["100", null]);
  });

  /** Anybody can drop a worthless token into an account. It must not stop the balance, and it is not kept quiet either. */
  it("name what nobody lists, and go on without it", async () => {
    const live = await opened({ [usdcNear]: 100_000_000n, "nep141:free-money.near": 5_000_000n });
    expect(coinOf(live, "nep141:free-money.near")).toBeUndefined();
    expect(live.lastSnapshot()!.unlisted).toEqual(["nep141:free-money.near"]);
    net.silent.add("api.hyperliquid.xyz");
    net.holdings.set(usdcNear, 70_000_000n);
    expect(await balance(live, "USDC")).toBe("70");
  });

  it("come with a chart for every range", async () => {
    const live = await opened();
    for (const range of ["1H", "1D", "1W", "1M", "1Y"] as const) expect((await live.chart("ETH", range)).map((one) => one.price)).toEqual([1999.5, 2000]);
    net.silent.add("api.hyperliquid.xyz");
    expect(await problem(live.chart("ETH", "1D"))).toEqual({ kind: "offline" });
  });

  it("are written to the phone for news, not for every price", async () => {
    const live = await opened(), writes = () => phone.notes.log.filter((call) => call === "set ryme.balances").length, before = writes();
    for (let turn = 0; turn < 10; turn += 1) {
      net.now += seconds(15);
      await live.snapshot();
    }
    expect(writes()).toBe(before);
    net.holdings.set(usdcNear, 99_000_000n);
    await live.snapshot();
    expect(writes()).toBe(before + 1);
    net.now += minutes(6);
    await live.snapshot();
    expect(writes()).toBe(before + 2);
  });
});

describe("what is approved is what is signed", () => {
  it("in a swap", async () => {
    const live = await opened(), quote = await live.swapQuote(swap("10.123456"));
    expect([exactText(quote.request.pay), says(quote.get), says(quote.minimum)]).toEqual(["10.123456", "0.0050516045", "0.0050263464775"]);
    expect(quote.fee).toBeGreaterThan(0);
    expect(quote.expiresAt.getTime() - net.now).toBe(seconds(30));
    const sent = await live.swap(quote, face);
    expect(signed()).toEqual([{ [usdcNear]: "10123456" }]);
    expect(sent.what).toEqual({ kind: "swap", paid: quote.request.pay, from: "USDC", got: quote.get, to: "ETH" });
    const order = net.quotes.get(text(at(list(at(net.submitted[0], "intents"))![0], "receiver_id"))!);
    expect(compare(amount(units(at(order, "quote", "minAmountOut"))!, 18), quote.minimum)).toBeGreaterThanOrEqual(0);
    net.settle();
    expect((await settled(live, sent)).map((one) => one.status.kind)).toEqual(["moving", "done"]);
    expect([await balance(live, "USDC"), await balance(live, "ETH")]).toEqual(["89.876544", "0.0050516045"]);
  });

  it("in a send", async () => {
    const live = await opened(), quote = await live.sendQuote(send("25.5", `  ${friend}\n`));
    expect([quote.request.address, exactText(quote.request.amount), says(quote.fee), says(quote.arrives), says(quote.minimum), quote.payments]).toEqual([friend, "25.5", "0.051", "25.449", "25.321755", 1]);
    const sent = await live.send(quote, face);
    expect(sent.what).toMatchObject({ kind: "sent", coin: "USDC", to: friend, network: { id: "base" } });
    expect([sent.status.kind, sent.arrived, phone.face.reasons.at(-1)]).toEqual(["moving", null, "Send 25.5 USDC to 0xb9Db...7a00"]);
    const order = at(net.quotes.get(text(at(list(at(net.submitted[0], "intents"))![0], "receiver_id"))!), "quoteRequest");
    expect([at(order, "recipient"), at(order, "amount")]).toEqual([friend, "25500000"]);
    net.settle();
    const last = (await settled(live, sent)).at(-1)!;
    expect([last.status.kind, says(last.arrived)]).toEqual(["done", "25.449"]);
  });

  it("in a GRAM send, comment and all", async () => {
    const live = await opened(), ton = showNetwork("ton"), person = goodAddresses.find(([network]) => network === "ton")![1];
    net.payTon((await live.deposit("GRAM", ton)).address, 5_000_000_000n);
    await live.snapshot();
    const quote = await live.sendQuote({ coin: "GRAM", network: ton, address: person, amount: some("1.5", 9), comment: " memo 77 " });
    expect([quote.request.comment, says(quote.fee), says(quote.arrives), says(quote.minimum), quote.payments]).toEqual(["memo 77", "0.0005", "1.5", "1.5", 1]);
    const sent = await live.send(quote, face);
    expect([net.tonPayments[0], phone.face.reasons.at(-1)]).toEqual([expect.objectContaining({ units: 1_500_000_000n, comment: "memo 77" }), "Send 1.5 GRAM to UQCQWe...LE1P"]);
    const last = (await settled(live, sent)).at(-1)!;
    expect([last.status.kind, says(last.arrived), last.what]).toEqual(["done", "1.5", expect.objectContaining({ kind: "sent", to: person, network: ton })]);
    expect(await problem(live.sendQuote({ coin: "GRAM", network: ton, address: person, amount: some("3.49", 9) }))).toEqual({ kind: "needsFee", keep: some("0.02", 9) });
  });

  /** Max on a coin held in several places with different decimals, and on one with 24 of them. */
  it("to the last unit", async () => {
    const binance = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";
    net.assets.set(binance, { symbol: "USDC", chain: "bsc", decimals: 18, price: 1 });
    const live = await opened({ [usdcNear]: 7_123_457n, [usdcBase]: 5_000_001n, [binance]: 3_000_000_000_000_000_007n, [near]: 3_141_592_653_589_793_238_462_643n });
    expect(says(coinOf(live, "USDC")!.balance)).toBe("15.123458000000000007");
    for (const id of ["USDC", "NEAR"]) {
      const shown = coinOf(live, id)!, quote = await live.swapQuote({ from: id, to: "ETH", pay: shown.spendable, slippage: 0.005 });
      expect(compare(quote.request.pay, shown.balance)).toBe(0);
      await live.swap(quote, face);
    }
    expect([...net.holdings.values()].every((held) => held === 0n)).toBe(true);
    expect(net.submitted).toHaveLength(4);
  });

  it("and not a quote that was changed after it was given out", async () => {
    const live = await opened(), quote = await live.swapQuote(swap("10")), sendQuote = await live.sendQuote(send("10"));
    for (const bad of [
      { ...quote, request: { ...quote.request, pay: some("80", 18) } }, { ...quote, request: { ...quote.request, to: "NEAR" } }, { ...quote, minimum: some("0.001", 18) },
      { ...quote, id: "another" },
    ]) expect(await problem(live.swap(bad, face))).toEqual({ kind: "quoteExpired" });
    expect(await problem(live.send({ ...sendQuote, request: { ...sendQuote.request, address: freshAddresses[0]! } }, face))).toEqual({ kind: "quoteExpired" });
    expect(submits()).toBe(0);
  });

  it("and not more than what was on screen", async () => {
    const live = await opened(), quote = await live.swapQuote(swap("100"));
    net.holdings.set(usdcNear, 250_000_000n);
    await live.swap(quote, face);
    expect(net.holdings.get(usdcNear)).toBe(150_000_000n);
  });

  it("and a worse price stops, shows the new one and signs nothing", async () => {
    const live = await opened(), quote = await live.swapQuote(swap());
    net.loss = 0.02;
    expect(await problem(live.swap(quote, face))).toEqual({ kind: "priceMoved" });
    expect([submits(), await live.activity("USDC")]).toEqual([0, []]);
    const next = await live.swapQuote(swap());
    expect(compare(next.get, quote.minimum)).toBe(-1);
    expect((await live.swap(next, face)).status.kind).toBe("moving");
  });
});

describe("never twice", () => {
  it("however often the button is tapped", async () => {
    const live = await opened(), quote = await live.swapQuote(swap());
    const ids = (await Promise.all([live.swap(quote, face), live.swap(quote, face), live.swap(quote, byPassword())])).map((one) => one.id);
    expect([new Set(ids).size, submits(), net.submitted.length]).toEqual([1, 1, 1]);
    expect((await live.swap(quote, face)).id).toBe(ids[0]);
    expect([submits(), net.holdings.get(usdcNear), (await live.activity("USDC")).length]).toEqual([1, 90_000_000n, 1]);
  });

  /** The submit got no answer. Not the same button, nor a new price for the same thing, sends it again. */
  test.each(["lost", "acceptedButSilent", "refused"] as const)("after a lost answer: %s", async (how) => {
    const live = await opened(), quote = await live.swapQuote(swap());
    net.submit = how;
    net.silent.add("status");
    const sent = await live.swap(quote, face);
    expect([sent.status.kind, submits()]).toEqual(["checking", 1]);
    net.submit = "accepted";
    expect((await live.swap(quote, face)).id).toBe(sent.id);
    expect((await problem(live.swap(await live.swapQuote(swap()), face))).kind).toBe("stillChecking");
    expect((await problem(live.send(await live.sendQuote(send()), face))).kind).toBe("stillChecking");
    expect(submits()).toBe(1);
  });

  it("when the app dies with the transfer handed over and the answer on its way back", async () => {
    const first = await opened(), quote = await first.swapQuote(swap()), gate = new Gate();
    net.slow.set("submit-intent", gate);
    const doomed = first.swap(quote, face);
    await gate.arrival;
    const second = await start();
    await second.unlock(face);
    const found = await second.activity("USDC");
    expect(found.map((one) => [one.status.kind, one.what])).toEqual([["checking", { kind: "swap", paid: quote.request.pay, from: "USDC", got: quote.get, to: "ETH" }]]);
    net.settle();
    expect((await settled(second, found[0]!)).at(-1)!.status.kind).toBe("done");
    expect([submits(), await balance(second, "USDC")]).toEqual([1, "90"]);
    gate.open();
    await doomed;
  });

  it("when the app dies with the transfer written down and never handed over", async () => {
    const first = await opened();
    net.submit = "lost";
    await first.swap(await first.swapQuote(swap()), face);
    net.submit = "accepted";
    const second = await start();
    await second.snapshot();
    expect((await second.activity("USDC"))[0]!.status.kind).toBe("checking");
    expect((await problem(second.swap(await second.swapQuote(swap()), face))).kind).toBe("stillChecking");
    net.now += seconds(211);
    const last = (await settled(second, (await second.activity("USDC"))[0]!)).at(-1)!;
    expect([last.status.kind, says(last.back), net.submitted.length, await balance(second, "USDC")]).toEqual(["neverLeft", "10", 0, "100"]);
    await second.swap(await second.swapQuote(swap()), face);
    expect(net.submitted).toHaveLength(1);
  });

  it("when it cannot be written down first", async () => {
    const live = await opened(), quote = await live.swapQuote(swap());
    phone.notes.failWrite = 0;
    expect(await problem(live.swap(quote, face))).toEqual({ kind: "notSaved" });
    phone.notes.failWrite = null;
    phone.notes.isSlowToSay = true;
    expect(await problem(live.swap(quote, face))).toEqual({ kind: "notSaved" });
    phone.notes.isSlowToSay = false;
    expect([submits(), await live.activity("USDC")]).toEqual([0, []]);
    // Nothing went out, so once there is room again the same quote still can.
    expect((await live.swap(quote, face)).status.kind).toBe("moving");
  });

  it("with a quote from before the app was closed", async () => {
    const live = await opened(), quote = await live.swapQuote(swap()), next = await start();
    await next.snapshot();
    expect(await problem(next.swap(quote, face))).toEqual({ kind: "quoteExpired" });
    net.now += minutes(11);
    expect(await problem(live.swap(quote, face))).toEqual({ kind: "quoteExpired" });
    expect(submits()).toBe(0);
  });
});

describe("what it says", () => {
  it("is why, for every refusal", async () => {
    const live = await opened();
    expect(await problem(live.swapQuote(swap("101")))).toEqual({ kind: "notEnough", have: coinOf(live, "USDC")!.spendable });
    expect(await problem(live.sendQuote(send("10", friend.replace("b", "B"))))).toEqual({ kind: "badAddress" });
    expect(await problem(live.sendQuote(send("10", "nobody-has-this.near", showNetwork("near"))))).toEqual({ kind: "badAddress" });
    expect(await problem(live.sendQuote(send("10", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")))).toEqual({ kind: "coinAddress" });
    expect(await problem(live.sendQuote(send("10", "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa", showNetwork("xrp"))))).toEqual({ kind: "cannotSendThere" });
    expect(await problem(live.sendQuote({ ...send(), comment: "memo 12" }))).toEqual({ kind: "cannotSendThere" });
    net.depositAddresses = [freshAddresses[0]!];
    const own = await live.deposit("USDC", showNetwork("base"));
    expect(await problem(live.sendQuote(send("10", own.address)))).toEqual({ kind: "ownAddress" });
    net.loss = 0.04;
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "tooCostly", share: expect.closeTo(0.04, 6) });
    net.loss = 0.002;
    net.refusal = "Amount is too low for bridge, try at least 301509";
    expect(await problem(live.sendQuote(send("0.2")))).toEqual({ kind: "belowMinimum", minimum: some("0.301509", 6) });
    net.refusal = "Amount is too low for bridge, try at least soon";
    expect(await problem(live.sendQuote(send("0.2")))).toEqual({ kind: "belowMinimum", minimum: null });
    net.refusal = "No liquidity available";
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "noPrice" });
    // What 1Click says while NEAR Intents has a network paused. A swap that stays in the balance only has no price.
    net.refusal = "Quoting for this pair is not available";
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "noPrice" });
    expect(await problem(live.sendQuote(send()))).toEqual({ kind: "paused", network: "Base" });
    expect(await problem(live.swapQuote({ ...swap(), to: "GRAM" }))).toEqual({ kind: "paused", network: "TON", coin: "GRAM" });
    net.refusal = null;
    net.tamper = (answer) => ({ ...(answer as JsonObject), quote: { ...(at(answer, "quote") as JsonObject), amountOut: "999999999999999999999" } });
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "notTrusted" });
    net.tamper = (answer) => answer;
    net.bend = (answer) => ({ ...(answer as JsonObject), timestamp: "2020-01-01T00:00:00.000Z" });
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "wrongClock" });
    net.bend = (answer) => answer;
    net.silent.add("1click.chaindefuser.com");
    expect(await problem(live.swapQuote(swap()))).toEqual({ kind: "offline" });
    expect(submits()).toBe(0);
  });

  /** Every state the engine knows, and the words it becomes. */
  it("has its own word for every state", () => {
    const ten = some("10", 6), ether = some("0.00499", 18), date = net.now;
    const leg = (state: State, more: object = {}) => ({ address: "a", out: ten, deadline: date, state, ...more });
    const entry = (kind: Move["kind"], ...legs: Move["legs"]): Move => ({
      id: "1", account: "me", kind, date, out: { symbol: "USDC", amount: ten }, into: kind === "swap" ? { symbol: "ETH", amount: ether } : { symbol: "USDC", amount: ten },
      ...(kind === "swap" ? {} : { network: "base" }), ...(kind === "send" ? { recipient: friend } : {}), legs,
    });
    const kinds: [State, ActivityStatus["kind"]][] = [["checking", "checking"], ["done", "done"], ["returned", "refunded"], ["held", "held"], ["neverLeft", "neverLeft"]];
    for (const [state, word] of kinds) expect(showMove(entry("swap", leg(state)))!.status).toEqual({ kind: word });
    expect(showMove(entry("swap", leg("moving")))!.status).toEqual({ kind: "moving", reached: "left" });
    expect(showMove(entry("deposit", leg("moving")))!.status).toEqual({ kind: "moving", reached: "found" });
    expect(showMove(entry("deposit", leg("moving", { isConfirmed: true })))!.status).toEqual({ kind: "moving", reached: "confirmed" });
    // An address nobody has paid is not something that happened.
    for (const state of ["waiting", "expired"] as const) expect(showMove(entry("deposit", leg(state)))).toBeNull();
    expect(showMove(entry("deposit", leg("moving")))!.what).toEqual({ kind: "received", amount: null, coin: "USDC" });
    expect(showMove(entry("deposit", leg("done")))!.what).toEqual({ kind: "received", amount: ten, coin: "USDC" });
    const short = showMove(entry("deposit", leg("short", { received: some("4", 6) })))!;
    expect([short.status, short.what]).toEqual([{ kind: "short", missing: some("6", 6), until: new Date(date) }, { kind: "received", amount: some("4", 6), coin: "USDC" }]);
    // Two parts with two ends: the screen says how much came back.
    const rest = leg("done", { out: some("6", 6), received: ether }), half = some("4", 6);
    for (const [state, word] of [["returned", "refunded"], ["neverLeft", "neverLeft"]] as const) {
      const mixed = showMove(entry("swap", rest, leg(state, { out: half })))!;
      expect([mixed.status.kind, says(mixed.back), says(mixed.arrived)]).toEqual([word, "4", "0.00499"]);
    }
    const still = showMove(entry("swap", rest, leg("moving", { out: half })))!;
    expect([still.status.kind, still.arrived, still.back]).toEqual(["moving", null, null]);
  });
});

describe("receiving", () => {
  const base = showNetwork("base");

  it("comes with the rules of a one-time address", async () => {
    const live = await opened(), place = await live.deposit("USDC", base);
    expect(place).toMatchObject({ address: friend, memo: null, came: null, life: { kind: "once", until: new Date(net.now + hours(24)) } });
    expect(says(place.minimum)).toBe("0.16");
    net.report(place.address, "INCOMPLETE_DEPOSIT", { depositedAmount: "100000" });
    for (const later of [0, hours(23)]) {
      net.now += later;
      const short = await live.deposit("USDC", base);
      expect([short.address, says(short.came), says(short.minimum)]).toEqual([place.address, "0.1", "0.06"]);
    }
    net.report(place.address, "REFUNDED", { refundedAmount: "100000" });
    net.depositAddresses = [freshAddresses[0]!];
    expect((await live.deposit("USDC", base)).address).toBe(freshAddresses[0]);
  });

  it("shows the same address for ten minutes and a new one after that", async () => {
    const live = await opened();
    net.depositAddresses = [...freshAddresses];
    const first = await live.deposit("USDC", base);
    net.now += minutes(10) - 1;
    expect((await live.deposit("USDC", base)).address).toBe(first.address);
    net.now += 1;
    expect((await live.deposit("USDC", base)).address).not.toBe(first.address);
  });

  /** On Stellar the memo is half of the address. */
  it("never leaves a memo out", async () => {
    const live = await opened(), place = await live.deposit("XLM", showNetwork("stellar"));
    expect([place.memo, place.address]).toEqual([memo, goodAddresses.at(-1)![1]]);
    net.memoIsMissing = true;
    net.now += hours(23);
    expect(await problem(live.deposit("XLM", showNetwork("stellar")))).toEqual({ kind: "notTrusted" });
  });

  it("refuses an address that is not one on that network, and asks for Bitcoin the way it can be traded", async () => {
    const live = await opened();
    net.bend = (answer) => (at(answer, "quoteRequest", "dry") === true ? answer : { ...(answer as JsonObject), quote: { ...(at(answer, "quote") as JsonObject), depositAddress: "t1QtW2PV1Upo17LX4bJYqJbXEWzrFqAWTmH" } });
    expect(await problem(live.deposit("USDC", base))).toEqual({ kind: "notTrusted" });
    net.bend = (answer) => answer;
    net.leastDeposit = 2000n;
    const place = await live.deposit("BTC", showNetwork("btc")), asked = at(net.quotes.get(place.address), "quoteRequest");
    expect([place.address[0], at(asked, "originAsset"), at(asked, "destinationAsset")]).toEqual(["1", "1cs_v1:btc:native:coin", "nep141:nbtc.bridge.near"]);
  });

  it("is seen coming in, on the day it came: found, confirmed, done, and each only once 1Click says so", async () => {
    const live = await opened(), place = await live.deposit("USDC", base);
    expect(await live.activity("USDC")).toEqual([]);
    net.now += hours(1);
    net.report(place.address, "KNOWN_DEPOSIT_TX");
    const seen = await new Promise<Activity[]>((resolve) => {
      const all: Activity[] = [];
      live.arrivals(place, (next) => {
        all.push(next);
        if (next.status.kind === "done") return resolve(all);
        if (next.status.kind === "moving" && next.status.reached === "found") net.report(place.address, "PROCESSING");
        else net.report(place.address, "SUCCESS", { amountOut: "25000000", depositedAmount: "25000000" });
      });
    });
    expect(seen.map((one) => [one.status, one.what.kind === "received" ? says(one.what.amount) : ""])).toEqual([
      [{ kind: "moving", reached: "found" }, null], [{ kind: "moving", reached: "confirmed" }, null], [{ kind: "done" }, "25"],
    ]);
    expect(seen.at(-1)!.date.getTime()).toBeGreaterThanOrEqual(net.now - minutes(1));
    expect((await live.activity("USDC")).map((one) => one.status.kind)).toEqual(["done"]);
  });

  /** Exchanges pay out late. The address closes on screen after a day and is watched until 1Click's own end. */
  it("still finds a late deposit", async () => {
    const app = net.app(phone);
    await app.service.open();
    await app.service.restore(phraseWords, password);
    const place = await app.service.deposit("USDC", base);
    net.now += hours(25);
    await app.wallet.refresh();
    expect((await app.wallet.activity())[0]!.legs[0]!.state).toBe("expired");
    net.report(place.address, "SUCCESS", { amountOut: "5000000" });
    await app.wallet.refresh();
    expect((await app.service.activity("USDC")).map((one) => one.status.kind)).toEqual(["done"]);
  });

  it("stops telling when it is asked to", async () => {
    const live = await opened(), place = await live.deposit("USDC", base);
    net.report(place.address, "PROCESSING");
    const seen: Activity[] = [], stop = live.arrivals(place, (next) => seen.push(next));
    stop();
    for (let turn = 0; turn < 20; turn += 1) await tick();
    expect(seen).toEqual([]);
    live.arrivals({ ...place, address: "nobody" }, () => expect.fail())();
  });

  it("brings NEAR in once, however often it is tapped", async () => {
    const live = await opened(), network = showNetwork("near"), me = sampleKeys().near.hex;
    const empty = await live.deposit("NEAR", network);
    expect([empty.address, empty.life, empty.minimum]).toEqual([me, { kind: "permanent", waiting: amount(0n, 24) }, some("0.17", 24)]);
    expect((await problem(live.bringIn(empty, face))).kind).toBe("notEnough");
    net.accounts.set(me, some("3.15", 24).units);
    expect(says((await live.snapshot()).waitingNear)).toBe("3");
    const place = await live.deposit("NEAR", network);
    const ids = (await Promise.all([live.bringIn(place, face), live.bringIn(place, face)])).map((one) => one.id);
    expect([new Set(ids).size, new Set(net.broadcasts).size]).toEqual([1, 1]);
    expect((await live.activity("NEAR")).map((one) => one.what)).toEqual([{ kind: "received", amount: some("3", 24), coin: "NEAR" }]);
    // Also after the sheet was closed and opened again, with nobody knowing yet.
    expect((await live.bringIn(place, face)).id).toBe(ids[0]);
    expect(new Set(net.broadcasts).size).toBe(1);
  });

  it("does not say there is no NEAR waiting when it cannot see", async () => {
    const live = await opened();
    net.accounts.set(sampleKeys().near.hex, some("3.15", 24).units);
    await live.snapshot();
    net.silent = new Set(["free.rpc.fastnear.com", "near.drpc.org"]);
    expect(await problem(live.deposit("NEAR", showNetwork("near")))).toEqual({ kind: "offline" });
    expect(says(live.lastSnapshot()!.waitingNear)).toBe("3");
  });

  /** Somebody who was just shown an address is waiting for money at it. An old one is asked about once a minute. */
  it("does not ask about unpaid addresses all the time", async () => {
    const live = await opened(), asked = () => net.count("status"), rest = async () => {
      for (let turn = 0; turn < 30; turn += 1) await tick();
    };
    const reads = async (count: number, apart: number) => {
      const before = asked();
      for (let turn = 0; turn < count; turn += 1) {
        net.now += apart;
        await live.snapshot();
        await rest();
      }
      return asked() - before;
    };
    await live.deposit("USDC", base);
    await reads(1, minutes(1));
    expect(await reads(12, seconds(5))).toBe(6);
    net.now += hours(3);
    await reads(1, minutes(1));
    expect(await reads(12, seconds(5))).toBe(1);
    await live.swap(await live.swapQuote(swap()), face);
    expect(await reads(4, seconds(5))).toBeGreaterThanOrEqual(4);
  });

  it("narrows the networks by the address", async () => {
    const live = await opened();
    expect(live.networksFor(friend).map((one) => one.id)).toEqual(["eth", "base", "arb", "op", "pol", "avax", "bsc"]);
    expect(live.networksFor("rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa")).toEqual([{ id: "xrp", name: "XRP Ledger", canSend: false, takesComment: false }]);
    expect(live.networksFor(goodAddresses.find(([network]) => network === "ton")![1])).toEqual([showNetwork("ton")]);
    expect(live.networksFor("hello")).toEqual([]);
    expect(gramAsset).toContain("1117");
  });
});

/** What Home shows above the coins. Waiting must never be scary, so nothing that moves goes quiet before it has ended. */
describe("money on its way stays in sight", () => {
  const base = showNetwork("base");
  const rest = async (turns = 40) => {
    for (let turn = 0; turn < turns; turn += 1) await tick();
  };
  /** Looks for a while, the way Home does, and gives the last thing it was told. */
  const look = async (live: WalletService): Promise<Activity[]> => {
    let last: Activity[] = [];
    const stop = live.moves((moves) => void (last = moves));
    await rest();
    stop();
    return last;
  };
  const kinds = (moves: Activity[]) => moves.map((one) => (one.status.kind === "moving" ? one.status.reached : one.status.kind));

  it("from the signature until its owner has seen how it ended, also after the app was closed", async () => {
    const live = await opened();
    expect(await look(live)).toEqual([]);
    await live.swap(await live.swapQuote(swap()), face);
    expect(kinds(await look(live))).toEqual(["left"]);
    const next = await start();
    expect(kinds(await look(next))).toEqual(["left"]);
    net.settle();
    const [ended] = await look(next);
    expect(ended!.status.kind).toBe("done");
    expect(kinds(await look(await start()))).toEqual(["done"]);
    await next.saw(ended!);
    expect(await look(next)).toEqual([]);
    expect(await look(await start())).toEqual([]);
    expect((await next.activity("USDC")).map((one) => one.status.kind)).toEqual(["done"]);
  });

  it("is there at once when the app opens without a network", async () => {
    const live = await opened();
    await live.swap(await live.swapQuote(swap()), face);
    const next = await start(), gate = new Gate();
    net.slow.set("status", gate);
    const told: string[][] = [], stop = next.moves((moves) => void told.push(kinds(moves)));
    await rest();
    expect(told).toEqual([["left"]]);
    stop();
    gate.open();
  });

  it("is told about a move the moment it is signed, and about its end without being asked again", async () => {
    const live = await opened(), told: string[][] = [], stop = live.moves((moves) => void told.push(kinds(moves)));
    await rest();
    await live.swap(await live.swapQuote(swap()), face);
    await rest(4);
    expect(told.at(-1)).toEqual(["left"]);
    net.settle();
    await rest();
    // In between it may say "checking": signed, and 1Click has not answered yet.
    expect(told.filter(([first]) => first !== "checking")).toEqual([[], ["left"], ["done"]]);
    stop();
  });

  it("finds what came to an address after its page was left, and says how far it is", async () => {
    const live = await opened(), place = await live.deposit("USDC", base);
    expect(await look(live)).toEqual([]);
    net.report(place.address, "KNOWN_DEPOSIT_TX");
    net.now += seconds(10);
    expect(kinds(await look(live))).toEqual(["found"]);
    net.report(place.address, "PROCESSING");
    expect(kinds(await look(live))).toEqual(["confirmed"]);
  });

  /** Put away while it is on its way, it comes back once when it lands or needs its owner. */
  it("comes back when there is something new to say", async () => {
    const live = await opened(), place = await live.deposit("USDC", base);
    net.report(place.address, "INCOMPLETE_DEPOSIT", { depositedAmount: "100000" });
    net.now += seconds(10);
    const [short] = await look(live);
    expect(short!.status.kind).toBe("short");
    await live.saw(short!);
    expect(await look(live)).toEqual([]);
    net.report(place.address, "PROCESSING");
    const [coming] = await look(live);
    expect(kinds([coming!])).toEqual(["confirmed"]);
    await live.saw(coming!);
    expect(await look(live)).toEqual([]);
    net.report(place.address, "SUCCESS", { amountOut: "160000" });
    const [done] = await look(live);
    expect(done!.status.kind).toBe("done");
    // What was on screen is what was seen. A state that came in the meantime is still news.
    await live.saw(coming!);
    expect(kinds(await look(live))).toEqual(["done"]);
    await live.saw(done!);
    expect(await look(live)).toEqual([]);
  });

  /** "Not there yet" and "it failed" are one state to the engine, and two pieces of news to its owner. */
  it("comes back when what was only late has failed", async () => {
    const live = await opened();
    await live.swap(await live.swapQuote(swap()), face);
    const address = text(at(list(at(net.submitted[0]!, "intents"))![0], "receiver_id"))!;
    // Less than 1Click signed for: a part of it is still to come.
    net.report(address, "SUCCESS", { amountOut: "1" });
    const [late] = await look(live);
    expect(late!.status).toMatchObject({ kind: "held" });
    expect(late!.status).not.toMatchObject({ hasFailed: true });
    await live.saw(late!);
    expect(await look(live)).toEqual([]);
    net.report(address, "FAILED");
    const [failed] = await look(live);
    expect(failed!.status).toMatchObject({ kind: "held", hasFailed: true });
    await live.saw(failed!);
    expect(await look(live)).toEqual([]);
  });

  it("leaves nothing to warn about once its owner has seen how a lost answer ended", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    await live.swap(await live.swapQuote(swap()), face);
    net.submit = "accepted";
    const next = await start();
    await next.unlock(face);
    await next.snapshot();
    net.settle();
    const [ended] = await look(next);
    expect(ended!.status.kind).toBe("done");
    await next.saw(ended!);
    expect((await next.swap(await next.swapQuote(swap()), face)).status.kind).toBe("moving");
  });

  /** One asker for each move, or two pages would ask a service that takes one question a second twice as often. */
  it("is asked about once, however many look at it", async () => {
    const live = await opened(), sent = await live.swap(await live.swapQuote(swap()), face);
    const stops = [live.moves(() => undefined), live.follow(sent, () => undefined)];
    await rest(3);
    const gate = new Gate(), before = net.count("status");
    net.slow.set("status", gate);
    await rest();
    expect(net.count("status") - before).toBeLessThanOrEqual(1);
    gate.open();
    for (const stop of stops) stop();
  });

  it("stops telling when it is asked to", async () => {
    const live = await opened(), told: number[] = [];
    live.moves((moves) => void told.push(moves.length))();
    await rest();
    expect(told).toEqual([]);
  });
});

describe("plain NEAR on its way in", () => {
  const bring = async () => {
    const app = net.app(phone);
    await app.service.open();
    await app.service.restore(phraseWords, password);
    net.accounts.set(sampleKeys().near.hex, some("3.15", 24).units);
    await app.wallet.bringInNear({ kind: "face", reason: "x" });
    return async () => (await app.wallet.refresh())[0]!.legs[0]!.state;
  };

  it("is sent again as the same bytes until NEAR says what it did", async () => {
    const now = await bring();
    expect(await now()).toBe("checking");
    net.transaction = { status: { SuccessValue: btoa(`"${some("3", 24).units}"`) } };
    expect([await now(), new Set(net.broadcasts).size, net.broadcasts.length]).toEqual(["done", 1, 3]);
  });

  it("never left once no block can take it any more and its number is unused", async () => {
    const now = await bring();
    net.height += 86_400;
    expect(await now()).toBe("checking");
    net.height += 1;
    expect(await now()).toBe("neverLeft");
  });

  /** The nonce was used, by this or by the same words in another wallet, and no node remembers the transaction. */
  it("is not proven to have gone by a used number alone", async () => {
    const now = await bring();
    net.height += 86_401;
    net.keyNonce += 1n;
    expect(await now()).toBe("neverLeft");
  });

  it("is not called done while it lies there wrapped with too little gas beside it", async () => {
    const now = await bring();
    net.height += 86_401;
    net.keyNonce += 1n;
    net.accounts.set(sampleKeys().near.hex, some("0.05", 24).units);
    net.wrapped = some("3", 24).units;
    expect(await now()).toBe("neverLeft");
  });

  it("has gone when its number is used and the NEAR is not there any more", async () => {
    const now = await bring();
    net.height += 86_401;
    net.keyNonce += 1n;
    net.accounts.set(sampleKeys().near.hex, some("0.05", 24).units);
    expect(await now()).toBe("done");
  });
});

describe("a move whose answer is still out", () => {
  it("is on Home as soon as it is written down, and the one who sent it knows that it went", async () => {
    const live = await opened(), answer = new Gate(), shown: Activity[][] = [], stop = live.moves((moves) => shown.push(moves));
    let isGone = false;
    net.slow.set("submit-intent", answer);
    const sent = live.send(await live.sendQuote(send()), face, undefined, () => (isGone = true));
    await answer.arrival;
    for (let turn = 0; turn < 20; turn += 1) await tick();
    stop();
    expect([isGone, shown.find((moves) => moves.length > 0)?.map(({ status }) => status.kind)]).toEqual([true, ["checking"]]);
    answer.open();
    expect((await sent).status.kind).toBe("moving");
  });

  it("is warned about until a screen has shown that it went: not by being followed, and not while it still says Checking", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    net.silent.add("status");
    const sent = await live.send(await live.sendQuote(send()), face);
    await live.told(sent);
    [net.submit, net.silent] = ["accepted", new Set()];
    const found = await new Promise<Activity>((resolve) => void live.follow(sent, (next) => next.status.kind !== "checking" && resolve(next)));
    for (let turn = 0; turn < 10; turn += 1) await tick();
    expect(await problem(live.send(await live.sendQuote(send()), face))).toEqual({ kind: "lastMayHaveGone" });
    await live.told(found);
    await live.send(await live.sendQuote(send()), face);
    expect(net.submitted).toHaveLength(2);
  });
});
