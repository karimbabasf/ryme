import { describe, expect, it, vi } from "vitest";
import type { AgentCard, SendDraft, SwapDraft } from "../../src/agent/contract";
import { compare, exactText } from "../../src/amount";
import { addressOn, coins, history as past, of, paid } from "../../src/sample/data";
import { Answer } from "../../src/ui/agent/answer";
import { patience } from "../../src/ui/agent/cards/money";
import { said } from "../../src/ui/agent/cards/parts";
import { offersFor, paidBefore, SendCardModel, sendsTo } from "../../src/ui/agent/cards/send";
import { CardSlot } from "../../src/ui/agent/cards/slot";
import { SwapCardModel } from "../../src/ui/agent/cards/swap";
import { ChatThread, Turn } from "../../src/ui/agent/chat";
import { agentOf } from "../../src/ui/agent/model";
import { AgentSeat } from "../../src/ui/agent/seat";
import { glide } from "../../src/ui/glide";
import type { WalletModel } from "../../src/ui/model";
import type { Activity, ActivityStatus, Approval, Coin, SendRequest } from "../../src/wallet";
import { pause, Puppet, until, walletIn } from "./agent-support";

vi.mock("../../src/ui/glide", async (load) => (await import("./agent-still")).still(load));
vi.mock("../../src/ui/shell", async () => (await import("./agent-still")).quiet());

/** Cards only fill in what the wallet's own pages do. These are the ways one could still get it wrong. After CardTests, SendCardProofTests and PaysOnceTests.swift. */

const coin = (id: string): Coin => coins.find((one) => one.id === id)!;
const [base, , , arb] = coin("usdc").networks as [Coin["networks"][0], Coin["networks"][0], Coin["networks"][0], Coin["networks"][0]], solana = coin("sol").networks[0]!;
const home = addressOn("base"), other = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", face: Approval = { kind: "face" };
const draftOf = (more: Partial<SendDraft> = {}): SendDraft => ({ coin: "usdc", network: base, address: home, amount: of("25"), known: [], ...more });
const none = { coin: null, network: null, address: null, amount: null } as const;

function swapCard(wallet: WalletModel, draft: Partial<SwapDraft> = {}, replaces: string[] = []) {
  const card = new SwapCardModel({ from: "sol", to: "usdc", pay: of("2"), slippage: 0.005, ...draft }, "card", replaces);
  card.prepare(wallet);
  card.see(true);
  return card;
}
function sendCard(wallet: WalletModel, draft: SendDraft, replaces: string[] = []) {
  const card = new SendCardModel(draft, "card", replaces);
  card.know(wallet.state.history, false);
  card.prepare(wallet);
  card.see(true);
  return card;
}
const shown = ({ coin, network, address, amount }: SendDraft) => [coin, network?.id ?? null, address, amount && exactText(amount)];
const asked = ({ coin, network, address, amount }: SendRequest) => [coin, network.id, address, exactText(amount)];

describe("a swap card", () => {
  it("has exactly the amount that was asked for", async () => {
    const { wallet } = await walletIn(), card = swapCard(wallet, { from: "eth", pay: of("1.200400000000000001"), slippage: 0.01 });
    expect([exactText(card.move!.state.pay), card.move!.state.slippage]).toEqual(["1.200400000000000001", 0.01]);
    card.close();
  });

  it("turned around pays with what would have come in, and never more than there is", async () => {
    const { wallet } = await walletIn(), card = swapCard(wallet);
    await until(() => card.isReady);
    const { get } = card.move!.state.quote!;
    card.flip();
    expect([card.move!.from, card.move!.state.to, card.isReady]).toEqual(["usdc", "sol", false]);
    expect(exactText(card.move!.state.pay)).toBe(exactText(get).replace(/(\.\d\d).*/, "$1"));
    card.close();
    const big = swapCard(wallet, { to: "doge", pay: of("3") });
    big.flip();
    expect(compare(big.move!.state.pay, coin("doge").balance)).toBeLessThanOrEqual(0);
    big.close();
  });

  it("says dollars to the cent and never rounds them up", () => {
    const [usdc, sol] = [coin("usdc"), coin("sol")];
    expect(["785.8982", "785.899999", "1200", "0", "0.004"].map((text) => said(usdc, of(text)))).toEqual(["785.89 USDC", "785.89 USDC", "1,200.00 USDC", "0 USDC", "0.004 USDC"]);
    expect(said(sol, of("2.09243"))).toBe("2.0924 SOL");
  });

  it("can't be approved at a price that ran out", async () => {
    const { wallet, service } = await walletIn("full", { lasts: 0.4 }), card = swapCard(wallet);
    await until(() => card.isReady);
    // Nobody looks any more, so no other price comes.
    card.tired();
    await until(() => card.state.isOld);
    expect([card.isReady, card.isWaiting, await card.approve(face), card.tracked]).toEqual([false, true, { kind: "noPrice" }, null]);
    expect(service.calls.some((call) => call.startsWith("approval"))).toBe(false);
    card.renew();
    await until(() => card.isReady);
    card.close();
  });

  it("asks for prices only in the newest answer, until somebody touches it, and not for ever", async () => {
    const { wallet, service } = await walletIn(), count = () => service.calls.filter((call) => call.startsWith("quote")).length;
    const card = new SwapCardModel({ from: "sol", to: "usdc", pay: of("2"), slippage: 0.005 }, "card");
    card.prepare(wallet);
    card.see(false);
    await pause(350);
    expect(count()).toBe(0);
    card.type("1.5");
    await until(() => card.isReady);
    card.decline();
    const after = count();
    await pause(350);
    expect([card.isOpen, card.isReady, count()]).toEqual([false, false, after]);
    card.close();
    const usual = patience.ms;
    patience.ms = 60;
    const tired = swapCard(wallet);
    await until(() => tired.state.isResting);
    patience.ms = usual;
    tired.close();
  });

  it("with a coin nobody knows is no swap, and says so once", async () => {
    const { wallet } = await walletIn(), notes: string[] = [], card = new SwapCardModel({ from: "sol", to: "made-up", pay: of("1"), slippage: 0.005 }, "card");
    card.listener = { noted: ({ kind }) => notes.push(kind), changed: () => {} };
    card.prepare(wallet);
    card.prepare(wallet);
    expect([card.isUnknown, card.move, card.isOpen, notes]).toEqual([true, null, false, ["failed"]]);
  });

  it("without its coin asks for it, and an old price never stands for another coin", async () => {
    const { wallet } = await walletIn(), card = swapCard(wallet, { from: "usdc", to: null, pay: of("100") });
    await pause(320);
    expect([card.picksCoin, card.isUnknown, card.isReady, card.move!.request, card.canFlip(undefined)]).toEqual([true, false, false, null, false]);
    card.pick("eth");
    expect([card.draft.to, card.isReady]).toEqual(["eth", false]);
    await until(() => card.isReady);
    card.pick("sol");
    expect(card.isReady).toBe(false);
    await until(() => card.isReady);
    expect(card.move!.state.quote!.request.to).toBe("sol");
    card.close();
  });

  it("is called off by a typed amount while the face is asked for", async () => {
    const { wallet, service } = await walletIn(), card = swapCard(wallet);
    await until(() => card.isReady);
    const approving = card.approve(face);
    await pause(5);
    card.type("1.5");
    await approving;
    expect([card.tracked, service.calls.filter((call) => call.startsWith("swap:")), service.calls.includes("approval:aborted")]).toEqual([null, [], true]);
    card.close();
  });
});

describe("a send card, part by part", () => {
  const parts = ["coin", "network", "address", "amount"] as const;
  const without = (some: readonly (typeof parts)[number][]) => draftOf(Object.fromEntries(some.map((part) => [part, null])));
  const fill = (card: SendCardModel, part: (typeof parts)[number]) => ({ coin: () => card.pick("usdc"), network: () => card.pickNetwork(base), address: () => card.type(home), amount: () => card.typeAmount("25") })[part]();

  it("goes nowhere but to its address, for exactly what is on it", async () => {
    const { wallet } = await walletIn(), card = sendCard(wallet, draftOf({ coin: "sol", network: solana, address: addressOn("sol"), amount: of("1") }));
    expect(card.isReady).toBe(false);
    await until(() => card.isReady);
    expect(asked(card.move!.state.quote!.request)).toEqual(["sol", "sol", addressOn("sol"), "1"]);
    card.typeAmount("2");
    expect(card.isReady).toBe(false);
    card.close();
  });

  it("can't be approved before every part is there, whatever is missing and in whatever order it is filled in", async () => {
    const { wallet } = await walletIn(), sets = Array.from({ length: 15 }, (_, i) => parts.filter((_, bit) => (i + 1) & (1 << bit)));
    await Promise.all(sets.map(async (some) => {
      const card = sendCard(wallet, without(some));
      expect(shown(card.draft), `${some}: it filled something in by itself`).toEqual(shown(without(some)));
      for (const part of some) {
        expect([card.request, card.isReady, await card.approve(face)], `${some} without ${part}`).toEqual([null, false, { kind: "noPrice" }]);
        fill(card, part);
      }
      expect(shown(card.draft), `${some}`).toEqual(shown(draftOf()));
      await until(() => card.isReady, `${some}`);
      expect(asked(card.move!.state.quote!.request)).toEqual(asked(card.request!));
      card.close();
    }));
  });

  it("has a price for what is on it: each change by hand ends the one that was there", async () => {
    const { wallet } = await walletIn();
    const changes: Record<string, (card: SendCardModel) => void> = { amount: (card) => card.typeAmount("26"), network: (card) => card.pickNetwork(arb), coin: (card) => card.pick("eth"), address: (card) => card.type(other), nobody: (card) => card.type("") };
    for (const [name, change] of Object.entries(changes)) {
      const card = sendCard(wallet, draftOf());
      await until(() => card.isReady);
      change(card);
      expect([card.isReady, await card.approve(face), card.tracked], name).toEqual([false, { kind: "noPrice" }, null]);
      card.close();
    }
  });

  it("keeps the network they said where it fits, and asks where nobody named one", async () => {
    const { wallet } = await walletIn(), card = sendCard(wallet, draftOf()), to = (address: string) => (card.type(address), card.draft.network?.id ?? null);
    expect([to(""), to(other)]).toEqual(["base", "base"]);
    // On Solana there is only one, and it comes back to theirs after that.
    expect([to(addressOn("sol")), to(home)]).toEqual(["sol", "base"]);
    card.pickNetwork(arb);
    expect(to(other)).toBe("arb");
    const open = sendCard(wallet, draftOf({ network: null }));
    expect([open.draft.network, open.move!.choices().length]).toEqual([null, 3]);
    expect(sendCard(wallet, draftOf({ coin: "sol", address: null })).draft.network).toBeNull();
    // They said "on Base", and Solana can't go there. The only other network waits for a tap too.
    const named = sendCard(wallet, draftOf({ coin: "sol", network: null, address: addressOn("sol"), amount: of("1") }));
    expect([named.draft.network, named.request, named.move!.choices().map(({ id }) => id)]).toEqual([null, null, ["sol"]]);
    named.pickNetwork(solana);
    expect(named.request?.network.id).toBe("sol");
    for (const one of [card, open, named]) one.close();
  });

  it("says what is wrong where a coin can't go to that address, and both can be changed", async () => {
    const { wallet } = await walletIn(), card = sendCard(wallet, draftOf({ coin: "btc", network: null, address: addressOn("sol"), amount: of("0.01") }));
    expect([card.request, card.isOpen, card.note(() => "")]).toEqual([null, true, "Bitcoin can't go to this address. It is on the Solana network, so pick another coin."]);
    card.pick("sol");
    // A hundredth of Bitcoin is not a hundredth of Solana.
    expect([card.note(() => ""), shown(card.draft)]).toEqual([null, ["sol", "sol", addressOn("sol"), null]]);
    const unknown = sendCard(wallet, draftOf({ coin: "made-up", network: null }));
    expect([unknown.isPrepared, unknown.move, shown(unknown.draft)]).toEqual([true, null, [null, null, home, "25"]]);
    card.close();
  });

  it("goes only to people they paid where their settings say so, and the yes is called off when that changes", async () => {
    const { wallet, service } = await walletIn("full", { isPaid: true }), card = sendCard(wallet, draftOf({ address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }));
    await until(() => card.isReady);
    const approving = card.approve(face);
    card.know(wallet.state.history, true);
    await approving;
    expect([card.request, card.isReady, card.tracked, service.calls.some((call) => call.startsWith("send:"))]).toEqual([null, false, null, false]);
    card.type(home.toLowerCase());
    await until(() => card.isReady);
    card.know([], true);
    expect(card.isReady).toBe(false);
    card.close();
  });

  it("never goes to an address that only looks like one that was paid", async () => {
    const { wallet } = await walletIn("full", { isPaid: true }), fake = `0x5290${"a".repeat(32)}9EE7`, card = sendCard(wallet, draftOf({ address: fake }));
    await pause(320);
    expect([card.request, card.isReady, card.isRead, card.note(() => "")]).toEqual([null, false, false, expect.stringContaining("This isn't the address you paid before")]);
    // Also when the card hears of the moves after it was there: the send form under it knew them already, and never read the address.
    const early = new SendCardModel(draftOf({ address: fake }), "card");
    early.prepare(wallet);
    early.see(true);
    await pause(320);
    expect([early.isReady, early.move!.state.imitated]).toEqual([false, expect.stringMatching(/^0x5290.{32}9ee7$/i)]);
    early.know(wallet.state.history, false);
    expect([early.isReady, await early.approve(face)]).toEqual([false, { kind: "noPrice" }]);
    for (const one of [card, early]) one.close();
  });

  it("offers their own words first, then people who really got something, and only those that can get this coin", () => {
    const usdc = coin("usdc"), all = [...paid, ...past], third = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", known = [third, home, addressOn("sol"), addressOn("btc")];
    const offers = (draft: Partial<SendDraft>, one = usdc, only = false) => offersFor(draftOf({ ...none, ...draft }), one, all, only, (address) => (address.startsWith("0x") ? [base, arb] : address === addressOn("sol") ? [solana] : address === addressOn("btc") ? coin("btc").networks : [])).map(({ address }) => address);
    expect(offers({ known })).toEqual([third, home, addressOn("sol"), other]);
    expect(offers({ known, network: base })).toEqual([third, home, other]);
    expect(offers({ known }, usdc, true)).toEqual([home, other]);
    // That one came back, so nobody got it.
    expect(offers({}, coin("sol"))).toEqual([]);
    expect([sendsTo(all, home.toLowerCase()).length, sendsTo(all, third).length, paidBefore(all)]).toEqual([2, 0, [home, other]]);
  });

  it("tells an address apart that imitates one paid from another device, which is still nobody this phone paid", async () => {
    const { wallet } = await walletIn(), twin = `${other.slice(0, 5)}${"2".repeat(33)}${other.slice(-4)}`, card = sendCard(wallet, draftOf({ address: twin }));
    const there = { ...[...paid, ...past].find(({ what, status }) => what.kind === "sent" && status.kind === "done" && what.to === other)!, elsewhere: true as const };
    expect(card.isImitation).toBe(false);
    card.know([there], false);
    expect(card.isImitation).toBe(true);
    card.know([there], true);
    card.type(other);
    expect([card.isImitation, card.isAllowed]).toEqual([false, false]);
    card.close();
  });

  it("shows a comment that came with the code, and signs it", async () => {
    const { wallet } = await walletIn("gram"), card = sendCard(wallet, draftOf({ coin: "gram", network: null, address: null, amount: of("20") }));
    card.type("ton://transfer/UQDrjaLahLkMB-hMCmkzOyBuHJ139ZUYmPHu6RRBKnbdLIYI?text=104826615");
    await until(() => card.isReady);
    expect([card.move!.state.comment, card.move!.state.quote!.request.comment]).toEqual(["104826615", "104826615"]);
    card.move!.write("1");
    expect(card.isReady).toBe(false);
    card.close();
  });
});

describe("what was on a card", () => {
  it("reaches the brain for the chat the card is in", async () => {
    const { wallet } = await walletIn(), brain = new Puppet(), answer = new Answer(), slot = new CardSlot("card", { kind: "send", draft: draftOf({ address: null }) }, null), seat = new AgentSeat();
    answer.add(slot);
    const chat = new ChatThread("A", { turns: [new Turn("One", answer)] });
    seat.source = async () => ({ brain, candles: null, chats: [chat] });
    const agent = await agentOf(seat), card = slot.money as SendCardModel;
    card.prepare(wallet);
    card.see(true);
    expect(brain.log).toEqual([]);
    card.type(home);
    expect(brain.log).toEqual([`changed send card ${chat.id}`]);
    agent.changed(slot.card, "nobody's");
    expect(brain.log).toHaveLength(1);
    slot.close();
  });

  it.each([["4", null, "4"], ["3.5", null, "3.5"], ["1.5", "2", "1.5"], [null, null, "4"], ["0", null, "4"], ["0", "2", "0"]] as const)("is offered again for what came back: %s back, %s arrived", async (back, arrived, offered) => {
    for (const status of ["refunded", "neverLeft"] as const) {
      const { wallet, service } = await walletIn(), end = { arrived: arrived && of(arrived), back: back && of(back), status: { kind: status } as ActivityStatus };
      const ended = (what: Activity["what"]): Activity => ({ id: "1", what, date: new Date(), ...end });
      service.follow = () => () => {};
      service.swap = async ({ request }) => ended({ kind: "swap", paid: request.pay, from: request.from, got: of("1"), to: request.to });
      service.send = async ({ request }) => ended({ kind: "sent", amount: request.amount, coin: request.coin, to: request.address, network: request.network });
      const swap = swapCard(wallet, { from: "near", pay: of("4") }), send = sendCard(wallet, draftOf({ amount: of("4") }));
      for (const card of [swap, send]) {
        await until(() => card.isReady);
        await card.approve(face);
        expect([card.tracked?.id, card.wasApproved]).toEqual(["1", true]);
        card.again();
        expect([exactText(card.move!.state.pay), card.isOpen, card.wasApproved]).toEqual([offered, true, arrived !== null]);
        card.close();
      }
      expect(send.draft.address).toBe(home);
    }
  });

  it("stays in the chat once it was approved", async () => {
    const { wallet } = await walletIn(), answer = new Answer(), slot = new CardSlot("card", { kind: "swap", draft: { from: "sol", to: "usdc", pay: of("1"), slippage: 0.005 } }, null), card = slot.money!;
    answer.add(slot);
    const chat = new ChatThread("A", { turns: [new Turn("One", new Answer("Hi")), new Turn("Two", answer)] }), [first, second] = chat.state.turns;
    expect(chat.canDrop(first!)).toBe(true);
    card.prepare(wallet);
    card.see(true);
    await until(() => card.isReady);
    expect(await card.approve(face)).toBeNull();
    expect([card.wasApproved, answer.hasMovedMoney, chat.canDrop(first!), chat.canDrop(second!)]).toEqual([true, true, false, false]);
    slot.close();
  });

  it("goes to the wallet under the card's id, with the older ones it took the place of", async () => {
    const { wallet, service } = await walletIn(), seen: unknown[] = [], { swap, send } = service;
    service.swap = (quote, ...rest) => (seen.push([quote.card, quote.instead]), swap(quote, ...rest));
    service.send = (quote, ...rest) => (seen.push([quote.card, quote.instead]), send(quote, ...rest));
    for (const card of [swapCard(wallet, {}, ["old"]), sendCard(wallet, draftOf(), ["old", "older"])]) {
      await until(() => card.isReady);
      await card.approve(face);
      card.close();
    }
    expect(seen).toEqual([["card", ["old"]], ["card", ["old", "older"]]]);
  });

  it("is closed by a newer card, and open again without that one", () => {
    const answer = new Answer(), draft = { from: "sol", to: "usdc", pay: of("1"), slippage: 0.005 } as const, old = new CardSlot("old", { kind: "swap", draft }, null), next = new CardSlot("new", { kind: "swap", draft }, null, ["old"]);
    answer.add(old);
    const chat = new ChatThread("A", { turns: [new Turn("One", answer)] }), turn = chat.ask("Make it 2");
    chat.add(next, turn.state.answer);
    expect([old.money!.isClosed, next.money!.isClosed]).toEqual([true, false]);
    chat.drop(turn);
    expect(old.money!.isClosed).toBe(false);
    expect(glide).toBeDefined();
  });
});

/** From the signature on the money goes, and the swap service can take half a minute to say so. Until then nothing beside the card takes it back. */
describe.each(["Try again", "Edit", "Not now", "a new card"])("while the answer is slow, %s", (way) => {
  it("does not take the card away", async () => {
    const { wallet, service } = await walletIn(), brain = new Puppet(), seat = new AgentSeat();
    let finish = () => {};
    const { send } = service;
    service.send = async (quote, approval, signal, onGone) => {
      const move = await send(quote, approval, signal, onGone);
      await new Promise<void>((resolve) => (finish = resolve));
      return move;
    };
    seat.source = async () => ({ brain, candles: null });
    const agent = await agentOf(seat);
    agent.send("send it");
    brain.say({ kind: "card", id: "card", card: { kind: "send", draft: draftOf() }, replaces: [] });
    await until(() => !agent.state.isWorking);
    const chat = agent.state.open!, turn = chat.state.turns[0]!, slot = turn.state.answer.cards[0]!, card = slot.money as SendCardModel;
    card.prepare(wallet);
    card.see(true);
    await until(() => card.isReady);
    const approving = card.approve(face);
    await until(() => card.move!.approving.state.isGone);
    expect(slot.hasMovedMoney).toBe(true);
    if (way === "Edit") agent.revise(turn);
    else if (way === "Not now") card.decline();
    else if (way === "Try again") agent.retry();
    else card.replaced(true);
    expect([chat.state.turns.length, turn.state.answer.cards[0] === slot, agent.draft.state.text, agent.state.isWorking, card.state.isDeclined, card.isClosed]).toEqual([1, true, "", false, false, false]);
    finish();
    await approving;
    expect([card.tracked?.what.kind, brain.log.filter((line) => line.startsWith("noted")), service.calls.filter((call) => call.startsWith("send:")).length]).toEqual(["sent", ["noted approved"], 1]);
    slot.close();
  });
});

/** Changes by hand while a quote is on its way, while Face ID is open and after it. Nothing but what is on the card is ever signed, in hundreds of random walks. */
describe("what is signed is what was on the card", () => {
  const dice = (seed: number) => {
    let state = (BigInt(seed) * 0x9e3779b97f4a7c15n) | 1n;
    return (sides: number) => {
      state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
      return Number((state >> 33n) % BigInt(sides));
    };
  };
  const total = { approved: 0, calledOff: 0, wrong: [] as string[] };
  async function walk(seed: number, kind: "send" | "swap", wallet: WalletModel): Promise<void> {
    const roll = dice(seed), changes: number[] = [];
    const send = kind === "send" ? sendCard(wallet, draftOf()) : null, swap = kind === "swap" ? swapCard(wallet) : null, card = (send ?? swap)!;
    card.listener = { noted: () => {}, changed: () => changes.push(performance.now()) };
    let tap: Promise<void> | null = null;
    for (let step = 0; step < 14; step += 1) {
      const now = roll(10);
      if (now === 0) send ? send.typeAmount(["25", "30", "31.5"][roll(3)]!) : swap!.type(["2", "3", "1.5"][roll(3)]!);
      else if (now === 1) send ? send.pickNetwork([base, arb][roll(2)]!) : swap!.pick(["usdc", "eth", "btc"].filter((id) => id !== swap!.move!.from)[roll(2)]!);
      else if (now === 2) send ? send.type([home, other][roll(2)]!) : swap!.flip();
      else if (now === 3) card.renew();
      else if (now === 4) roll(6) === 0 && card.replaced(!card.state.isReplaced);
      else if (now === 5) send?.pick(["usdc", "eth"][roll(2)]!);
      else if (card.isOpen && card.isReady && !card.isUnderWay) {
        const wanted = JSON.stringify(send ? shown(send.draft) : [swap!.draft.from, swap!.draft.to, exactText(swap!.draft.pay!)]), since = changes.length;
        tap = card.approve(face).then(() => {
          const sent = card.tracked?.what;
          if (!sent) return void (total.calledOff += 1);
          total.approved += 1;
          const went = JSON.stringify(sent.kind === "sent" ? [sent.coin, sent.network.id, sent.to, exactText(sent.amount)] : sent.kind === "swap" ? [sent.from, sent.to, exactText(sent.paid)] : []);
          if (went !== wanted) total.wrong.push(`${seed}: signed ${went}, tapped on ${wanted}`);
          if (changes.length > since) total.wrong.push(`${seed}: changed before it was signed, and went all the same`);
        });
      }
      await pause([0, 5, 40, 320, 400][roll(5)]!);
    }
    await tap;
    card.close();
  }
  it.each(["send", "swap"] as const)("on a %s card", async (kind) => {
    Object.assign(total, { approved: 0, calledOff: 0, wrong: [] });
    const wallets = await Promise.all(Array.from({ length: 300 }, async () => (await walletIn("full")).wallet));
    // The clock is the test's: on a busy Mac real timers come late and in heaps, and fewer walks got to a signature (33 to 40 of 300 under 30 runs at once).
    // Each seed now plays the same way however slow the machine is, and the counts below are the walks' own.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      let isOver = false;
      const walks = Promise.all(wallets.map((wallet, i) => walk(i + 1, kind, wallet))).finally(() => (isOver = true));
      while (!isOver) await vi.advanceTimersByTimeAsync(5);
      await walks;
    } finally {
      vi.useRealTimers();
    }
    expect(total.wrong.slice(0, 5)).toEqual([]);
    // That the walks reach a signature at all. On the test's clock 50 sends and 66 swaps of the 300 get there, every run; the rest are called off by a change, which is the point.
    expect(total.approved).toBeGreaterThan(40);
    expect(total.calledOff).toBeGreaterThan(5);
  }, 120_000);

  it("also from a saved chat with values that make no sense", async () => {
    const { wallet } = await walletIn(), odd = { ...base, name: "Arbitrum" }, made = { ...base, id: "xyz" };
    const drafts: SendDraft[] = [draftOf(none), draftOf({ amount: { units: -5n, scale: 0 } }), draftOf({ amount: of("0") }), draftOf({ amount: { units: 10n ** 40n, scale: 0 } }), draftOf({ amount: of("25.123456789") }), draftOf({ coin: "nope" }), draftOf({ network: odd }), draftOf({ network: made }), draftOf({ address: "0x1" }), draftOf({ coin: "btc" })];
    const cards: AgentCard[] = [
      ...drafts.map((draft): AgentCard => ({ kind: "send", draft })),
      ...[{ to: "sol" }, { pay: { units: -1n, scale: 0 }, slippage: 5 as 0.005 }, { to: null, slippage: 0.5 as 0.005 }, { from: "nope" }, { pay: null }].map((more): AgentCard => ({ kind: "swap", draft: { from: "sol", to: "usdc", pay: of("1"), slippage: 0.005, ...more } })),
    ];
    for (const card of cards) {
      const slot = CardSlot.from({ id: "x", card, outcome: null, replaces: ["y"] }, null), { money } = slot;
      money!.prepare(wallet);
      money!.see(true);
      expect(money!.isReady).toBe(false);
      if (money instanceof SendCardModel && money.request) {
        const { request, draft } = money;
        expect([request.amount.units > 0n, asked(request)]).toEqual([true, shown(draft)]);
        // The name of a network is this wallet's, and never the file's.
        expect(request.network.name).toBe(coin(request.coin).networks.find(({ id }) => id === request.network.id)!.name);
      }
      if (money instanceof SwapCardModel) expect(money.isUnknown || [0.005, 0.01, 0.02].includes(money.draft.slippage)).toBe(true);
      slot.close();
    }
  });
});
