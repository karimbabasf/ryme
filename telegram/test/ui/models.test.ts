import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compare, exactText, floorTo, isZero } from "../../src/amount";
import { coins } from "../../src/engine/coins";
import { makeLocks } from "../../src/engine/locks";
import { showNetwork } from "../../src/engine/show";
import { prompt } from "../../src/telegram/phone";
import { Approving } from "../../src/ui/approving";
import { listed, loss, offered, WalletModel } from "../../src/ui/model";
import { SendModel } from "../../src/ui/send/model";
import { SwapModel } from "../../src/ui/swap/model";
import { cardPlace, steps } from "../../src/ui/words";
import { type Activity, type Outage, WalletError } from "../../src/wallet";
import { eth, PretendNetwork, usdcBase, usdcNear } from "../pretend-network";
import { Gate, PretendPhone, tick } from "../pretend-phone";
import { face, friend, goodAddresses, none, password, phraseWords, some } from "../support";

/** The forms over the real engine, with the page taken away: no glide, no haptics, and a clock that the test moves. */
vi.mock("../../src/ui/glide", () => ({ glide: (change: () => void) => change(), settled: () => Promise.resolve(), reducedMotion: () => true }));
vi.mock("../../src/ui/shell", async () => {
  const { Store } = await import("../../src/ui/store"), nothing = () => undefined;
  return { sight: new Store({ isAway: false, isCovered: false }), tap: nothing, pick: nothing, succeeded: nothing, warned: nothing };
});

let net: PretendNetwork;
beforeEach(() => {
  net = new PretendNetwork();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: net.now });
});
afterEach(() => {
  prompt.isUp = false;
  vi.useRealTimers();
});

async function opened() {
  const { service, wallet } = net.app(new PretendPhone());
  await service.open();
  await service.restore([...phraseWords], password);
  if (net.holdings.size === 0) net.holdings.set(usdcNear, 100_000_000n);
  const model = new WalletModel(service);
  model.set({ snapshot: await service.snapshot(), door: "open" });
  return { model, service, engine: wallet };
}
async function until(isSo: () => boolean): Promise<void> {
  for (let turn = 0; turn < 5_000; turn += 1) {
    if (isSo()) return;
    await tick();
  }
  expect.fail("It never came");
}
/** Time goes by, for the page and for the services alike. */
async function pass(milliseconds: number): Promise<void> {
  for (let left = milliseconds; left > 0; left -= 1_000) {
    const step = Math.min(left, 1_000);
    net.now += step;
    await vi.advanceTimersByTimeAsync(step);
    for (let turn = 0; turn < 40; turn += 1) await tick();
  }
}
async function swapping(amount = "10") {
  const { model, ...rest } = await opened(), swap = new SwapModel(model, model.coin("USDC")!);
  swap.choose("ETH");
  swap.type(amount);
  await pass(250);
  await until(() => swap.isReady);
  return { ...rest, model, swap };
}
async function sending({ coin = "USDC", to = friend, network = "base" as string | null, amount = "10" } = {}) {
  const { model, ...rest } = await opened(), send = new SendModel(model, coin);
  send.readAddress(to);
  if (network) send.pickNetwork(send.choices().find(({ id }) => id === network)!);
  send.type(amount);
  await send.review();
  return { ...rest, model, send };
}

describe("a form is compared with what it asked, and never with the engine's own spelling of it", () => {
  it("every place of the slider gets a price, for all 25 coins", async () => {
    const prices: Record<string, number> = { BTC: 100_000, ETH: 2000, NEAR: 2.5, GRAM: 2, PEPE: 0.00001, SHIB: 0.00001 };
    net.holdings.clear();
    for (const { symbol, assets } of coins) {
      const own = assets.filter((asset) => !asset.native);
      for (const { id, network, decimals } of own) net.assets.set(id, { symbol, chain: network, decimals, price: prices[symbol] ?? 1 });
      // Where a coin has assets of different sizes, some of each, and the most of the one with the fewest decimals.
      const kinds = own.toSorted((a, b) => a.decimals - b.decimals);
      const dust = prices[symbol]! < 0.001 ? ["19987654.321987654321"] : ["19.987654321987654321", "7.123456789123456789", "0.654321987654321987"];
      [...new Set([kinds[0], kinds.at(-1), kinds.at(-2)])].forEach((asset, index) => asset && net.holdings.set(asset.id, some(dust[index]!, asset.decimals).units));
    }
    const { model, engine } = await opened();
    net.payTon(engine.account.ton.address, 19_987_654_321n);
    await pass(60_000);
    model.set({ snapshot: await model.service.snapshot() });
    const never: string[] = [], asked = new Set<string>();
    let respelled = 0;
    for (const { symbol } of coins) {
      const swap = new SwapModel(model, model.coin(symbol)!);
      for (let percent = 1; percent <= 100; percent += 1) {
        swap.take(percent);
        expect(isZero(swap.state.pay), `${symbol} ${percent}%`).toBe(false);
        await vi.advanceTimersByTimeAsync(250);
        for (let turn = 0; turn < 400 && !swap.isReady && !swap.state.problem; turn += 1) await tick();
        if (!swap.isReady) never.push(`${symbol} ${percent}%: ${swap.state.problem?.kind ?? "no price and no word"}`);
        else if (compare(swap.state.quote!.request.pay, swap.state.pay) !== 0) respelled += 1;
        asked.add(`${symbol} ${percent}`);
      }
      swap.close();
    }
    expect(never).toEqual([]);
    expect(asked.size).toBe(2_500);
    // The ones that came back shorter than they were asked for: each of these once waited for ever.
    expect(respelled).toBeGreaterThan(100);
  }, 120_000);

  it("also everything, when a scrap of it is left behind", async () => {
    net.holdings = new Map([[usdcNear, 19_987_655n], [usdcBase, 400n]]);
    net.leastSwap = 1_000n;
    const { model } = await opened(), swap = new SwapModel(model, model.coin("USDC")!);
    swap.take(100);
    await pass(250);
    await until(() => swap.isReady);
    expect([exactText(swap.state.pay), exactText(swap.state.quote!.request.pay)]).toEqual(["19.988055", "19.987655"]);
  });

  it("and a send: an address in capitals, more decimals than the asset has, a comment with a letter nobody can see", async () => {
    net.holdings = new Map([[usdcNear, 100_000_000n], ["nep141:btc.omft.near", 1_000_000n]]);
    const bitcoin = await sending({ coin: "BTC", to: "BITCOIN:BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ", network: null, amount: "0.005" });
    expect([bitcoin.send.isReady, bitcoin.send.state.quote!.request.address]).toEqual([true, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"]);
    const fine = await sending({ amount: "1.23456789" });
    expect([fine.send.isReady, exactText(fine.send.state.quote!.request.amount)]).toEqual([true, "1.234567"]);
    net.payTon(fine.engine.account.ton.address, 5_000_000_000n);
    const gram = await sending({ coin: "GRAM", to: "ton://transfer/UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P?text=12%E2%80%8B34", network: null, amount: "1" });
    expect([gram.send.isReady, gram.send.state.quote!.request.comment]).toEqual([true, "1234"]);
  });

  it("whatever the address looks like, the review is ready or the form says why not", async () => {
    const { model } = await opened(), silent: string[] = [];
    for (const [, address] of goodAddresses) {
      for (const typed of [address, address.toUpperCase(), address.toLowerCase(), ` ${address}\n`, `pay:${address}?amount=1`]) {
        const send = new SendModel(model, "USDC");
        send.readAddress(typed);
        const choice = send.choices()[0];
        if (!choice) continue;
        send.pickNetwork(choice);
        send.type("1.23456789");
        await send.review();
        if (!send.isReady && !send.state.problem) silent.push(typed);
        send.close();
      }
    }
    expect(silent).toEqual([]);
  });
});

describe("L1. A worse price needs a new yes", () => {
  it("a swap keeps the price on screen while its minimum holds, takes a better one, and says it when it fell further", async () => {
    const { swap } = await swapping(), first = swap.state.quote!;
    net.loss = 0.004;
    await pass(30_000);
    expect(swap.state).toMatchObject({ quote: first, moved: null });
    net.loss = 0.001;
    await pass(30_000);
    const better = swap.state.quote!;
    expect([compare(better.get, first.get), swap.state.moved]).toEqual([1, null]);
    net.loss = 0.02;
    await pass(30_000);
    expect(compare(swap.state.quote!.get, better.minimum)).toBe(-1);
    expect(swap.state.moved).toEqual(better);
  });

  it("and so does the review of a send", async () => {
    const { send } = await sending(), first = send.state.quote!;
    net.loss = 0.004;
    await pass(30_000);
    expect(send.state).toMatchObject({ quote: first, isNew: false });
    net.loss = 0.001;
    await pass(30_000);
    expect([compare(send.state.quote!.arrives, first.arrives), send.state.isNew]).toEqual([1, false]);
    net.loss = 0.02;
    await pass(30_000);
    expect([compare(send.state.quote!.arrives, first.minimum), send.state.isNew]).toEqual([-1, true]);
  });

  it.each(["send", "swap"] as const)("nothing changes under the password sheet of a %s, and what is approved is what was there when it opened", async (kind) => {
    const form = kind === "send" ? (await sending()).send : (await swapping()).swap, first = form.state.quote!;
    // One more price is on its way when the sheet opens.
    const late = new Gate();
    net.slow.set("quote", late);
    await pass(27_000);
    await late.arrival;
    form.approving.set({ isAsking: true });
    net.loss = 0.028;
    late.open();
    await pass(120_000);
    expect([form.state.quote, form.isReady]).toEqual([first, true]);
    await form.submit({ kind: "password", password });
    expect(net.submitted).toHaveLength(0);
    form.approving.set({ isAsking: false });
    await pass(2_000);
    expect(form.state.quote).not.toEqual(first);
    expect(kind === "send" ? (form as SendModel).state.isNew : (form as SwapModel).state.moved !== null).toBe(true);
  });
});

describe("a page that was closed does nothing more", () => {
  it.each(["send", "swap"] as const)("a %s that was left while the answer is out is nobody's to follow", async (kind) => {
    const { service, ...rest } = kind === "send" ? await sending() : await swapping(), form = "send" in rest ? rest.send : rest.swap;
    const follow = vi.spyOn(service, "follow"), answer = new Gate();
    net.slow.set("submit-intent", answer);
    const going = form.submit(face);
    await answer.arrival;
    expect(form.approving.state).toMatchObject({ isUnderWay: true, isGone: true });
    form.close();
    answer.open();
    expect(await going).toBeNull();
    expect([net.submitted.length, follow.mock.calls.length, form.state.tracked]).toEqual([1, 0, null]);
  });

  it("and a price that comes late is not asked for again", async () => {
    const { swap } = await swapping();
    swap.close();
    const before = net.count("quote");
    await pass(120_000);
    expect(net.count("quote")).toBe(before);
  });
});

describe("an approval that was called off", () => {
  it("does not swallow the next tap, and only the next one pays", async () => {
    const { swap, model } = await swapping(), price = new Gate();
    net.slow.set("quote", price);
    const first = swap.submit(face);
    await price.arrival;
    swap.close();
    const next = new SwapModel(model, model.coin("USDC")!);
    next.choose("ETH");
    next.type("20");
    await pass(250);
    await until(() => next.isReady);
    const second = next.submit(face);
    expect(next.approving.state.isUnderWay).toBe(true);
    price.open();
    expect([await first, await second]).toEqual([null, null]);
    expect(net.submitted).toHaveLength(1);
    const { what } = next.state.tracked!;
    expect(what.kind === "swap" && exactText(what.paid)).toBe("20");
    next.close();
  });

  it("is what leaving the app does, but not while the Face ID prompt is up", async () => {
    for (const isUp of [false, true]) {
      net.submitted.length = 0;
      const { swap } = await swapping(), price = new Gate();
      net.slow.set("quote", price);
      const going = swap.submit(face);
      await price.arrival;
      prompt.isUp = isUp;
      Approving.leave();
      price.open();
      await going;
      expect(net.submitted).toHaveLength(isUp ? 1 : 0);
      swap.close();
    }
  });

  it("and a wallet that is being opened is no payment: leaving does not stop it", async () => {
    const opening = new Approving(false), answer = new Gate(), going = opening.run(face, () => answer.wait());
    Approving.leave();
    answer.open();
    expect((await going).kind).toBe("sent");
    const given = new Approving(false), late = new Gate(), up = given.run(face, () => late.wait());
    given.callOff();
    late.open();
    expect((await up).kind).toBe("calledOff");
  });
});

/** The answer to a move got lost, and the next one of its coin is asked for. The engine says it once, so it must stay until somebody answers it. */
describe("the warning that a move may have gone", () => {
  const warned = async (kind: "send" | "swap") => {
    const { service, ...rest } = kind === "send" ? await sending() : await swapping(), form = "send" in rest ? rest.send : rest.swap;
    net.submit = "acceptedButSilent";
    net.silent.add("status");
    const first = await service.sendQuote({ coin: "USDC", network: showNetwork("base"), address: friend, amount: some("25", 6) });
    await service.send(first, face);
    [net.submit, net.silent] = ["accepted", new Set()];
    await form.submit(face);
    expect(form.state.problem).toEqual({ kind: "lastMayHaveGone" });
    return { ...rest, service, form };
  };

  it.each(["send", "swap"] as const)("stays over a %s until it is answered, whatever time, prices and the balance do", async (kind) => {
    const { form, model } = await warned(kind), asked = net.count("quote");
    for (let turn = 0; turn < 6; turn += 1) {
      net.holdings.set(usdcNear, 75_000_000n - BigInt(turn));
      await pass(20_000);
      await model.refresh();
      expect([form.state.problem, form.isReady], `after ${(turn + 1) * 20} s`).toEqual([{ kind: "lastMayHaveGone" }, false]);
    }
    // Nobody even asks for a price while the question is open.
    expect([net.count("quote") - asked, net.submitted.length]).toEqual([0, 1]);
    form.close();
  });

  it("and after the answer the form goes on: the next yes pays", async () => {
    const { swap } = (await warned("swap")) as { swap: SwapModel };
    swap.retry();
    await pass(250);
    await until(() => swap.isReady);
    await swap.submit(face);
    expect(net.submitted).toHaveLength(2);
    swap.close();
  });
});

describe("reading again", () => {
  it("waits for a read already on its way, so a pulled list goes back up with the new numbers and not before them", async () => {
    const { model } = await opened();
    const ton = new Gate();
    net.slow.set("walletInformation", ton);
    const first = model.refresh();
    await ton.arrival;
    const before = model.state.snapshot;
    let seen: typeof before | undefined;
    const pulled = model.refresh().then(() => (seen = model.state.snapshot));
    for (let turn = 0; turn < 40; turn += 1) await tick();
    expect(seen).toBeUndefined();
    ton.open();
    await Promise.all([first, pulled]);
    expect(seen).not.toBe(before);
    expect(seen?.readAt).toBeDefined();
  });
});

/** The app's own state, when its owner logs out. The engine's half of it is in leaving.test.ts. */
describe("logging out", () => {
  it("leaves nothing on screen, and a read that comes late finds neither the next wallet nor its place in the line", async () => {
    const { model, service } = await opened();
    await model.refresh();
    await model.loadActivity("USDC");
    expect(model.state.snapshot!.coins.some(({ balance }) => !isZero(balance))).toBe(true);
    const ton = new Gate(), book = new Gate(), { activity } = service;
    net.slow.set("walletInformation", ton);
    const late = model.refresh();
    await ton.arrival;
    service.activity = async (coin) => (await book.wait(), [{ id: "old", what: { kind: "received", amount: null, coin }, date: new Date(), status: { kind: "done" }, arrived: null, back: null }]);
    const listed = model.loadActivity("USDC");
    await book.arrival;
    expect(await model.logOut(password)).toBeNull();
    expect(model.state).toMatchObject({ door: "empty", snapshot: null, isStale: false, moves: [], activity: {}, page: null, swap: null, isOwed: false });
    net.holdings = new Map();
    await service.create(password);
    model.enter();
    // The first read of the new wallet starts at once, while the old one is still out.
    const before = net.count("walletInformation");
    ton.open();
    book.open();
    await Promise.all([late, listed]);
    await until(() => model.state.snapshot !== null);
    service.activity = activity;
    expect([net.count("walletInformation") > before, model.state.isStale, model.state.activity]).toEqual([true, false, {}]);
    expect(model.state.snapshot!.coins.every(({ balance }) => isZero(balance))).toBe(true);
  });

  it("that did not go through changes nothing on screen, and one that did calls off what was open", async () => {
    const { model, service } = await opened(), real = service.logOut;
    service.logOut = () => Promise.reject(new WalletError({ kind: "keyTrouble" }));
    const { state } = model;
    expect(await model.logOut(password)).toEqual({ kind: "keyTrouble" });
    expect(model.state).toBe(state);
    service.logOut = real;
    model.startSwap("USDC");
    const swap = model.state.swap!, price = new Gate();
    swap.choose("ETH");
    swap.type("10");
    await pass(250);
    await until(() => swap.isReady);
    net.slow.set("quote", price);
    const going = swap.submit(face);
    await price.arrival;
    await model.logOut(password);
    price.open();
    expect([await going, net.submitted.length, model.state.swap]).toEqual([null, 0, null]);
  });

  it("asks once or three times, and never once on a guess", async () => {
    const { model, service } = await opened();
    // Its words were typed to bring it here.
    expect(await model.care()).toEqual({ isSaved: true, wasUsed: false });
    service.isBackedUp = () => false;
    expect((await model.care()).wasUsed).toBe(true);
    const empty = { ...model.state.snapshot!, coins: model.state.snapshot!.coins.map((coin) => ({ ...coin, balance: none(0) })) };
    const asked = vi.fn(() => Promise.resolve(false));
    service.wasUsed = asked;
    const look = async (patch: object, isStale = false) => (model.set({ snapshot: { ...empty, ...patch }, isStale }), (await model.care()).wasUsed);
    expect([await look({}), asked.mock.calls.length]).toEqual([false, 1]);
    // What can be seen already says yes, and nobody has to ask.
    for (const seen of [look({ waitingNear: some("1", 24) }), look({ unlisted: ["nep141:a"] }), look({}, true)]) expect(await seen).toBe(true);
    model.set({ snapshot: null });
    expect([(await model.care()).wasUsed, asked.mock.calls.length]).toEqual([true, 1]);
    // And a look that takes too long is no answer.
    service.wasUsed = () => new Promise(() => {});
    const slow = look({});
    await pass(5_000);
    expect(await slow).toBe(true);
  });
});

/** The app was opened a second time from somewhere else, and its owner logged out there. This one still shows the old wallet. */
describe("a copy that comes back", () => {
  async function beside() {
    const phone = new PretendPhone(), locks = makeLocks(undefined), first = net.app(phone, { locks }), second = net.app(phone, { locks });
    net.holdings.set(usdcNear, 100_000_000n);
    await first.service.open();
    await first.service.restore([...phraseWords], password);
    const model = new WalletModel(first.service);
    model.set({ snapshot: await first.service.snapshot() });
    model.enter();
    await second.service.open();
    return { phone, model, first, second };
  }
  const away = async (model: WalletModel, what: () => Promise<unknown>) => {
    model.left();
    await what();
    model.returned();
  };

  it("shows an address only once the phone has said that the wallet is still here", async () => {
    const { model, first } = await beside(), gates = [new Gate(), new Gate()], { isHere } = first.service;
    expect(model.state.isHere).toBe(true);
    model.left();
    expect(model.state.isHere).toBeNull();
    let asked = 0;
    first.service.isHere = async () => {
      const answer = await isHere.call(first.service), mine = asked++;
      await gates[mine]!.wait();
      return mine === 0 ? answer : Promise.reject(new WalletError({ kind: "keyTrouble" }));
    };
    model.returned();
    await gates[0]!.arrival;
    expect(model.state.isHere).toBeNull();
    // Put away once more before it answered. A yes from before that is worth nothing.
    await away(model, async () => undefined);
    await gates[1]!.arrival;
    gates[0]!.open();
    for (let turn = 0; turn < 20; turn += 1) await tick();
    expect(model.state.isHere).toBeNull();
    // It does not say. That is no yes, and nobody is sent away for it.
    gates[1]!.open();
    await until(() => model.state.isHere === false);
    expect(model.state.door).toBe("open");
    first.service.isHere = isHere;
    await model.makeSure();
    expect(model.state).toMatchObject({ isHere: true, door: "open" });
  });

  it.each([["nothing", "empty"], ["the next wallet", "locked"]] as const)("where the wallet is gone and %s is here, goes to its door and takes nothing along", async (what, door) => {
    const { model, second, phone } = await beside();
    model.go({ at: "receive", coin: "GRAM" });
    await away(model, async () => {
      await second.service.logOut(password);
      if (what === "the next wallet") await second.service.create("a new password");
      net.holdings.clear();
    });
    await until(() => model.state.door === door);
    expect(model.state).toMatchObject({ page: null, moves: [], activity: {}, swap: null });
    await until(() => door === "empty" || model.state.snapshot !== null);
    expect(model.state.snapshot?.coins.some(({ balance }) => !isZero(balance)) ?? false).toBe(false);
    expect(model.service.isBackedUp()).toBe(false);
    expect([...phone.secrets.items.values()]).toHaveLength(door === "empty" ? 0 : 1);
  });

  it("does the same when nobody told it that it was away: the first thing that is refused says so", async () => {
    const { model, second } = await beside();
    await second.service.logOut(password);
    await expect(model.service.backupWords(password)).rejects.toThrow("keyTrouble");
    await until(() => model.state.door === "empty");
  });

  it("and its Log out never reaches the next wallet, however often it is tapped", async () => {
    const { model, second, phone } = await beside();
    await second.service.logOut(password);
    await second.service.create("a new password");
    const next = [...phone.secrets.items];
    net.holdings.clear();
    const doors: unknown[] = [], stop = model.subscribe(() => doors.at(-1) !== model.state.door && doors.push(model.state.door));
    expect(await model.logOut(password)).toBeNull();
    stop();
    // The old lock screen goes, sheet and all, and the next wallet's own comes up, with its face and its balance.
    expect([doors, model.state.hasFace]).toEqual([[null, "locked"], true]);
    await until(() => model.state.snapshot !== null);
    expect(model.state.snapshot!.coins.every(({ balance }) => isZero(balance))).toBe(true);
    expect([...phone.secrets.items]).toEqual(next);
  });

  /** Ported from the iPhone's lockingByHand. */
  it("locked by hand, Face ID waits for a tap. After the app was away it asks by itself again", async () => {
    const { model } = await beside();
    model.go({ at: "settings" });
    model.lockNow();
    expect(model.state).toMatchObject({ door: "locked", page: null, swap: null, isLockedByHand: true });
    model.left();
    model.returned();
    expect(model.state).toMatchObject({ door: "locked", isLockedByHand: false });
    model.enter();
    expect(model.state.door).toBe("open");
  });

  it("a log out asks the face too, and a no changes nothing", async () => {
    const { model, phone } = await beside();
    phone.face.saysYes = false;
    const { state } = model;
    expect(await model.logOut(password)).toEqual({ kind: "faceRefused" });
    expect([model.state, phone.secrets.items.size]).toEqual([state, 1]);
    phone.face.saysYes = true;
    expect(await model.logOut(password)).toBeNull();
    expect([model.state.door, phone.secrets.items.size]).toEqual(["empty", 0]);
  });
});

describe("what still comes to a wallet that is logged out of", () => {
  const unsaved = async () => {
    const made = await opened();
    made.service.isBackedUp = () => false;
    return made;
  };

  it("is read from everything on record the moment it is asked, also what was put away on Home", async () => {
    const { model, service } = await unsaved();
    expect((await model.care()).coming).toEqual({ isMoving: false, isPayable: false });
    const activity = await service.swap(await service.swapQuote({ from: "USDC", to: "ETH", pay: some("90", 6), slippage: 0.005 }), face);
    await service.saw(activity);
    expect((await model.care()).coming).toEqual({ isMoving: true, isPayable: false });
    net.settle();
    await service.snapshot();
    await until(() => net.count("status") > 0);
    for (let turn = 0; turn < 60; turn += 1) await tick();
    expect((await model.care()).coming).toEqual({ isMoving: false, isPayable: false });
    // An address from a second ago, which no balance that was read knows of.
    await service.deposit("USDC", showNetwork("base"));
    expect((await model.care()).coming).toEqual({ isMoving: false, isPayable: true });
  });

  it("nothing that was sent away counts, and a book that can't be read is no word that nothing comes", async () => {
    const { model, service } = await unsaved();
    net.submit = "acceptedButSilent";
    await service.send(await service.sendQuote({ coin: "USDC", network: showNetwork("base"), address: friend, amount: some("10", 6) }), face);
    expect((await model.care()).coming).toEqual({ isMoving: false, isPayable: false });
    service.coming = () => Promise.reject(new WalletError({ kind: "notSaved" }));
    expect((await model.care()).coming).toEqual({ isMoving: false, isPayable: true });
  });
});

it("what would be lost is named by its worth, or by its name, and never as less than it is", async () => {
  const { model } = await opened(), snapshot = model.state.snapshot!;
  expect(loss(snapshot)).toEqual({ what: "$100.00", isAll: true });
  expect(loss({ ...snapshot, waitingNear: some("2", 24) })).toEqual({ what: "$105.00", isAll: true });
  const priced = (id: string, price: number | null) => ({ ...snapshot, coins: snapshot.coins.map((coin) => (coin.id === id ? { ...coin, price } : coin)) });
  expect(loss(priced("USDC", null))).toEqual({ what: "your 100.00 USDC", isAll: true });
  const both = { ...snapshot, coins: snapshot.coins.map((coin) => (coin.id === "ETH" ? { ...coin, balance: some("2", 18), price: null } : coin)) };
  expect(loss(both)).toEqual({ what: "$100.00", isAll: false });
  expect([loss(null).what, loss({ ...snapshot, coins: [] }).what]).toEqual(["this wallet", "this wallet"]);
  // No price for anything: one coin is named, and that there is more.
  const bare = { ...both, coins: both.coins.map((coin) => ({ ...coin, price: null })) };
  expect(loss(bare)).toEqual({ what: "this wallet, with your 100.00 USDC and everything else in it", isAll: true });
  expect(loss({ ...priced("USDC", null), unlisted: ["nep141:a.near"] }).what).toBe("this wallet, with your 100.00 USDC and everything else in it");
  expect(loss({ ...priced("USDC", null), waitingNear: some("2", 24) })).toEqual({ what: "$5.00", isAll: false });
  expect(loss({ ...priced("NEAR", null), waitingNear: some("2", 24) })).toEqual({ what: "$100.00", isAll: false });
  expect(loss({ ...snapshot, coins: [], unlisted: ["nep141:a.near"] }).what).toBe("this wallet and everything in it");
  // Beside dust that has a price, the coin without one is what matters.
  const dust = { ...both, coins: both.coins.map((coin) => (coin.id === "USDC" ? { ...coin, balance: some("0.001", 6) } : coin)) };
  expect(loss(dust).what).toBe("this wallet, with your 2 ETH and everything else in it");
  // A number that leaves out what has no name says so, like one that leaves out what has no price.
  expect(loss({ ...snapshot, unlisted: ["nep141:a.near"] })).toEqual({ what: "$100.00", isAll: false });
});

describe("L5. What was picked for one address is not kept for the next", () => {
  it("neither its network nor its comment, and both stay while it is the same one", async () => {
    const { model } = await opened(), send = new SendModel(model, "USDC");
    send.readAddress(friend);
    send.pickNetwork(send.choices().find(({ id }) => id === "base")!);
    send.readAddress(` ${friend} `);
    expect(send.state.network?.id).toBe("base");
    send.readAddress("0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97");
    expect(send.state.network).toBeNull();
    send.readAddress("ton://transfer/UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P?text=111222");
    expect(send.state.comment).toBe("111222");
    send.readAddress("ton://transfer/EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs");
    expect(send.state.comment).toBe("");
  });
});

it("a code that asks for a memo goes nowhere, until another address is there", async () => {
  const { model } = await opened(), send = new SendModel(model, "USDC"), shop = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  send.readAddress(`solana:${shop}?amount=5&reference=${shop}`);
  expect([send.state.address, send.state.hasMemo, send.choices(), send.state.network, send.request]).toEqual([shop, true, [], null, null]);
  // The field shows the bare address, and reading that again must not lose what the code said.
  send.readAddress(shop);
  expect([send.state.hasMemo, send.choices()]).toEqual([true, []]);
  send.readAddress(friend);
  expect([send.state.hasMemo, send.choices().length > 0]).toEqual([false, true]);
});

it("L7. No step of a deposit is ticked that nobody reported", async () => {
  const { model } = await opened(), deposit = (status: Activity["status"]): Activity => ({ id: "1", what: { kind: "received", amount: null, coin: "BTC" }, date: new Date(), status, arrived: null, back: null });
  const confirmed = (status: Activity["status"]) => steps(deposit(status), model.find).find(({ text }) => text === "Confirmed")?.state;
  expect(cardPlace(deposit({ kind: "held" }), model.find)).toBe("Not there yet. We keep asking");
  expect([confirmed({ kind: "held" }), confirmed({ kind: "moving", reached: "found" }), confirmed({ kind: "moving", reached: "confirmed" })]).toEqual(["now", "now", "done"]);
});

it("L8. No sheet stays over a problem: the new price could not be had", async () => {
  const { swap } = await swapping();
  net.loss = 0.02;
  await swap.submit(face);
  expect(swap.state.moved).not.toBeNull();
  net.silent.add("quote");
  await pass(5_000);
  await until(() => swap.state.problem !== null);
  expect(swap.state).toMatchObject({ moved: null, problem: { kind: "offline" } });
  expect([...net.assets.keys()]).toContain(eth);
});

describe("none of the coin that would pay", () => {
  /** A wallet with exactly this in it, and the model that Home has. */
  const holding = async (holdings: [string, bigint][]) => {
    const { service } = net.app(new PretendPhone());
    await service.open();
    await service.restore([...phraseWords], password);
    net.holdings = new Map(holdings);
    const model = new WalletModel(service);
    model.set({ snapshot: await service.snapshot(), door: "open" });
    return { model, service };
  };
  const bitcoin = "nep141:btc.omft.near";

  it("a send of it is never asked about, reviewed or signed", async () => {
    const { model, service } = await holding([]), asked = vi.spyOn(service, "sendQuote"), signed = vi.spyOn(service, "send");
    const send = new SendModel(model, "USDC");
    send.readAddress(friend);
    send.pickNetwork(send.choices().find(({ id }) => id === "base")!);
    send.type("10");
    await send.review();
    expect([send.state.step, send.isReady, (await send.submit(face))?.kind]).toEqual(["edit", false, "quoteExpired"]);
    expect([asked.mock.calls.length, signed.mock.calls.length]).toEqual([0, 0]);
  });

  it("a review that was read while the last of it went away can't be approved any more", async () => {
    const { model, send, service } = await sending(), signed = vi.spyOn(service, "send");
    expect(send.isReady).toBe(true);
    net.holdings.clear();
    model.set({ snapshot: await service.snapshot() });
    expect([send.isReady, (await send.submit(face))?.kind, signed.mock.calls.length]).toEqual([false, "quoteExpired", 0]);
    const { swap, ...rest } = await (net.holdings.set(usdcNear, 100_000_000n), swapping()), swapped = vi.spyOn(rest.service, "swap");
    net.holdings.clear();
    rest.model.set({ snapshot: await rest.service.snapshot() });
    expect([swap.isReady, (await swap.submit(face))?.kind, swapped.mock.calls.length]).toEqual([false, "quoteExpired", 0]);
  });

  it("a swap of it pays with the biggest coin held that can leave, and only then with itself", async () => {
    const { model } = await holding([[usdcNear, 30_000_000n], [bitcoin, 1_000_000n], ["nep141:eth.omft.near", 10n ** 15n]]);
    const pair = (id: string) => (model.startSwap(id), [model.state.swap!.from, model.state.swap!.state.to, model.state.swap!.opened]);
    expect(pair("SOL")).toEqual(["BTC", "SOL", "SOL"]);
    expect(pair("USDC")).toEqual(["USDC", "BTC", "USDC"]);
    // A coin the app does not offer pays for nothing either, as on iPhone.
    net.assets.set("nep141:junk.near", { symbol: "JUNK", chain: "near", decimals: 6, price: 1 });
    for (const little of [[], [["nep141:junk.near", 5_000_000n]]] as [string, bigint][][]) {
      const { model: alone } = await holding(little);
      alone.startSwap("SOL");
      expect([alone.state.swap!.from, alone.state.swap!.opened]).toEqual(["SOL", "SOL"]);
    }
  });

  it("a coin that is open stays in the list when the last of it is gone, so Back from its swap finds it", async () => {
    const { model } = await holding([[usdcNear, 30_000_000n]]), ids = (open: string | null) => listed(model.state.snapshot, open).map(({ id }) => id);
    const usual = ["BTC", "ETH", "SOL", "USDT", "NEAR", "GRAM"];
    expect([ids(null), ids("LINK"), ids("SOL"), ids("USDC")]).toEqual([["USDC", ...usual], ["USDC", "LINK", ...usual], ["USDC", ...usual], ["USDC", ...usual]]);
  });

  it("an empty wallet lists the usual coins, and every coin is in the picker", async () => {
    const { model } = await holding([]);
    expect(listed(model.state.snapshot).map(({ id }) => id)).toEqual(["BTC", "ETH", "SOL", "USDC", "USDT", "NEAR", "GRAM"]);
    expect(offered(model.state.snapshot).length).toBe(coins.length);
  });

  it("GRAM that has to stay behind for its fee pays for nothing", async () => {
    const { model, service } = await holding([]), snapshot = (await service.snapshot())!;
    const coins = snapshot.coins.map((coin) => (coin.id === "GRAM" ? { ...coin, balance: some("0.004", 9) } : coin));
    model.set({ snapshot: { ...snapshot, coins } });
    model.startSwap("SOL");
    expect(model.state.swap!.from).toBe("SOL");
  });

  it("a swap that waits for the coin goes on by itself once it is there", async () => {
    const { model, service } = await holding([]);
    model.startSwap("USDC");
    const swap = model.state.swap!;
    swap.type("5");
    await pass(300);
    expect([swap.isReady, swap.state.problem?.kind]).toEqual([false, "notEnough"]);
    net.holdings.set(usdcNear, 30_000_000n);
    model.set({ snapshot: await service.snapshot() });
    await pass(300);
    await until(() => swap.isReady);
    expect(swap.state.problem).toBeNull();
  });

  it("and stays as it is while there is no more of the coin than it said", async () => {
    const { model, swap, service } = await swapping(), asked = vi.spyOn(service, "swapQuote");
    swap.set({ quote: null, problem: { kind: "notEnough", have: swap.balance } });
    model.set({ snapshot: await service.snapshot() });
    await pass(300);
    expect([swap.state.problem?.kind, asked.mock.calls.length]).toEqual(["notEnough", 0]);
  });

  it("Try again after a swap that came back is the same swap, also while the balance still says none", async () => {
    const { model, swap } = await swapping();
    swap.choose("SOL");
    const { snapshot } = model.state;
    model.set({ swap, snapshot: { ...snapshot!, coins: snapshot!.coins.map((coin) => ({ ...coin, balance: some(coin.id === "BTC" ? "1" : "0", 8), spendable: some(coin.id === "BTC" ? "1" : "0", 8) })) } });
    model.swapAgain(swap);
    expect([model.state.swap!.from, model.state.swap!.state.to]).toEqual(["USDC", "SOL"]);
  });
});

describe("an address that only looks like one they paid", () => {
  const friendly = "0x52908400098527886E0F7030069857D2E4169EE7", fake = "0x5290f00dbeef27886e0f7030069857d2beef9ee7";
  const history = (to: string): Activity[] => [
    { id: "a", what: { kind: "sent", amount: some("1", 6), coin: "USDC", to, network: showNetwork("base") }, date: new Date(), status: { kind: "done" }, arrived: null, back: null },
  ];

  it("goes nowhere, and the one they did pay still does", async () => {
    const { model } = await opened();
    model.set({ history: history(friendly) });
    const send = new SendModel(model, "USDC");
    send.readAddress(fake);
    expect([send.state.imitated, send.state.found, send.state.network, send.request]).toEqual([friendly, [], null, null]);
    for (const good of [friendly, friendly.toLowerCase(), "0x8ba1f109551bD432803012645Ac136ddd64DBA72"]) {
      send.readAddress(good);
      expect([send.state.imitated, send.state.found.length > 0], good).toEqual([null, true]);
    }
    send.close();
  });

  it("is stopped also when the history comes a moment later, on the last page before the send", async () => {
    const { model } = await opened(), send = new SendModel(model, "USDC");
    send.readAddress(fake);
    send.pickNetwork(send.choices().find(({ id }) => id === "base")!);
    send.type("10");
    await send.review();
    expect(send.state.step).toBe("review");
    model.set({ history: history(friendly) });
    expect([send.state.step, send.state.imitated, send.state.quote, send.isReady]).toEqual(["edit", friendly, null, false]);
    expect(net.submitted).toHaveLength(0);
    send.close();
  });
});

describe("another try after money came back", () => {
  const back = (more: Partial<Activity>, what: Activity["what"]): Activity => ({ id: "b", what, date: new Date(), status: { kind: "refunded" }, arrived: null, back: null, ...more });

  it("of a send is for as much as came back, to the same address", async () => {
    const { model } = await opened(), send = new SendModel(model, "USDC");
    send.readAddress(friend);
    send.pickNetwork(send.choices().find(({ id }) => id === "base")!);
    send.type("10");
    const what = { kind: "sent", amount: some("10", 6), coin: "USDC", to: friend, network: showNetwork("base") } as const;
    send.set({ tracked: back({ back: some("4", 6), arrived: some("6", 6) }, what) });
    send.again();
    expect([send.state.tracked, send.state.address, send.state.network?.id, send.state.text]).toEqual([null, friend, "base", "4"]);
    // All of it came back: the form is as it was.
    send.type("10");
    send.set({ tracked: back({}, what) });
    send.again();
    expect(send.state.text).toBe("10");
    send.close();
  });

  it("of a swap too, in a form of its own", async () => {
    const { model } = await opened();
    model.startSwap("USDC");
    const first = model.state.swap!;
    first.choose("ETH");
    first.type("10");
    first.set({ tracked: back({ back: some("4", 6), arrived: some("0.003", 18) }, { kind: "swap", paid: some("10", 6), from: "USDC", got: some("0.003", 18), to: "ETH" }) });
    model.swapAgain(first);
    const next = model.state.swap!;
    expect(next).not.toBe(first);
    expect([next.from, next.state.to, next.state.text, next.state.tracked]).toEqual(["USDC", "ETH", "4", null]);
    next.close();
  });
});

// "See activity" on a swap, a send and a card. The page behind it must not come back over it.
it("seeActivity leaves the move and opens the tab", async () => {
  const { model } = await opened();
  model.startSwap("USDC");
  const swap = model.state.swap!;
  model.seeActivity();
  expect(model.state).toMatchObject({ tab: "activity", swap: null, page: null, stage: { at: "list" } });
  swap.type("5");
  model.set({ tab: "agent" });
  model.go({ at: "send", coin: "USDC" });
  model.seeActivity();
  expect(model.state).toMatchObject({ tab: "activity", page: null });
});

/** The button between the swap's cards, after WalletModel.flipSwap and WalletFlowTests.testTheCoinsTradePlaces. */
describe("the coins of a swap trade places", () => {
  async function swapOf(held: [string, bigint][], to: string, typed: string) {
    net.holdings = new Map(held);
    const { model, service } = await opened();
    model.startSwap("USDC");
    const swap = model.state.swap!;
    swap.choose(to);
    swap.type(typed);
    return { model, service, swap };
  }
  const enough: [string, bigint][] = [[usdcNear, 100_000_000n], [eth, 10n ** 18n]];

  it("pays with what the live price would have brought in, cut to the coin's decimals, and keeps the slippage", async () => {
    const { model, swap } = await swapOf(enough, "ETH", "10");
    swap.slip(0.01);
    await pass(250);
    await until(() => swap.isReady);
    const { get } = swap.state.quote!;
    expect(model.canFlipSwap).toBe(true);
    model.flipSwap();
    const back = model.state.swap!;
    expect([back === swap, back.from, back.state.to, back.opened, back.state.slippage, exactText(back.state.pay), model.state.stage]).toEqual([false, "ETH", "USDC", "ETH", 0.01, exactText(floorTo(get, 8)), { at: "swap", picking: false }]);
    // Typed text is read exactly: what is on the field is what pays.
    expect(back.state.text.replace(/,/g, "")).toBe(exactText(back.state.pay));
    await pass(250);
    await until(() => back.isReady);
    const dollars = back.state.quote!.get;
    model.flipSwap();
    const again = model.state.swap!;
    expect([again.from, again.state.to, again.state.slippage, exactText(again.state.pay)]).toEqual(["USDC", "ETH", 0.01, exactText(floorTo(dollars, 2))]);
    expect(exactText(again.state.pay)).toMatch(/^\d+(\.\d{1,2})?$/);
    again.close();
  });

  it("without a live price goes by the coins' prices, exactly, and never past what there is of it", async () => {
    const { model, swap } = await swapOf([[usdcNear, 100_000_000n], [eth, 10n ** 16n]], "ETH", "10");
    expect(swap.isReady).toBe(false);
    // Ten dollars at 2,000 a coin.
    model.flipSwap();
    expect(exactText(model.state.swap!.state.pay)).toBe("0.005");
    model.flipSwap();
    expect(exactText(model.state.swap!.state.pay)).toBe("10");
    // A hundred dollars is 0.05 ETH, and there is 0.01.
    model.state.swap!.type("100");
    model.flipSwap();
    expect([model.state.swap!.from, exactText(model.state.swap!.state.pay)]).toEqual(["ETH", "0.01"]);
    model.state.swap!.close();
  });

  it("is off where the coin to get isn't held or can't be swapped, and the amount stays empty without one", async () => {
    const { model, swap } = await swapOf([[usdcNear, 100_000_000n]], "ETH", "10");
    expect(model.canFlipSwap).toBe(false);
    model.flipSwap();
    expect(model.state.swap).toBe(swap);
    swap.close();
    // Somebody's own token pays, and nobody can get it back by a swap.
    net.assets.set("nep141:junk.near", { symbol: "JUNK", chain: "near", decimals: 6, price: 1 });
    net.holdings = new Map([["nep141:junk.near", 5_000_000n], [eth, 10n ** 16n]]);
    const { model: odd } = await opened(), junk = odd.state.snapshot!.coins.find(({ symbol }) => symbol === "JUNK")!;
    odd.startSwap(junk.id);
    odd.state.swap!.choose("ETH");
    expect([junk.isOffered, odd.canFlipSwap]).toEqual([false, false]);
  });

  it("is off while an approval is under way and after the money went, so it calls off nothing that is signed", async () => {
    const { model, swap } = await swapOf(enough, "ETH", "10"), price = new Gate();
    await pass(250);
    await until(() => swap.isReady);
    net.slow.set("quote", price);
    const going = swap.submit(face);
    await price.arrival;
    expect([swap.approving.state.isUnderWay, model.canFlipSwap]).toEqual([true, false]);
    model.flipSwap();
    expect(model.state.swap).toBe(swap);
    price.open();
    expect(await going).toBeNull();
    expect([net.submitted.length, swap.state.tracked?.what.kind, model.canFlipSwap]).toEqual([1, "swap", false]);
    swap.close();
  });
});

describe("no price while NEAR Intents is closed", () => {
  const all: Outage = { of: "all", way: "both", since: null }, base: Outage = { of: { id: "base", name: "Base" }, way: "both", since: null };

  it("a swap is told it is closed, not that nobody wants to trade", async () => {
    const { model, swap } = await swapping();
    model.set({ outages: [all] });
    net.refusal = "Failed to get quote";
    swap.type("20");
    await pass(250);
    await until(() => swap.state.problem !== null);
    expect(swap.state.problem).toEqual({ kind: "paused", network: null });
    net.refusal = null;
    model.set({ outages: [] });
    await pass(1_000);
    await until(() => swap.isReady);
    swap.close();
  });

  it.each([[[all], { kind: "paused", network: null }], [[base], { kind: "paused", network: "Base" }], [[], { kind: "noPrice" }]])("and so is a send", async (outages, problem) => {
    const { model } = await opened(), send = new SendModel(model, "USDC");
    model.set({ outages });
    net.refusal = "Failed to get quote";
    send.readAddress(friend);
    send.pickNetwork(send.choices().find(({ id }) => id === "base")!);
    send.type("10");
    await send.review();
    expect(send.state.problem).toEqual(problem);
    send.close();
  });
});
