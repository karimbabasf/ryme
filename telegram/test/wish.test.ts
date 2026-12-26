import { describe, expect, test } from "vitest";
import { isPaid, type Move, type State } from "../src/engine/activity";
import { byFace, engine, ether, send, spendRefused, states, swap, usdc } from "./engine";
import { eth, PretendNetwork, usdcNear } from "./pretend-network";
import { Gate } from "./pretend-phone";
import { face, friend, problem, some } from "./support";

const sent = spendRefused("alreadySent");
const card = (name: string, ...instead: string[]) => ({ card: name, instead });
const never = undefined, ignored = () => undefined;

/** USDC and ETH in the balance, so that one wish can be a card in either coin. */
async function both(net = new PretendNetwork(), more = {}) {
  net.holdings = new Map([[usdcNear, 100_000_000n], [eth, 1_000_000_000_000_000_000n]]);
  return engine(net, undefined, more);
}

describe("a card pays once", () => {
  test("and so do the older ones it took the place of", async () => {
    const { wallet, net } = await both();
    const move = await wallet.approve(await wallet.estimate(send()), byFace, never, ignored, card("new", "old"));
    expect([move.card, move.instead]).toEqual(["new", ["old"]]);
    net.settle();
    expect(states(await wallet.refresh())).toEqual(["done"]);
    for (const wish of [card("new"), card("old"), card("newer", "old", "new"), card("newer", "new")]) {
      await expect(wallet.approve(await wallet.estimate(send("5")), byFace, never, ignored, wish), JSON.stringify(wish)).rejects.toEqual(sent);
    }
    expect(net.submitted).toHaveLength(1);
    // Another wish, and one that came from no card, are free.
    await wallet.approve(await wallet.estimate(send("5")), byFace, never, ignored, card("other"));
    net.settle();
    await wallet.refresh();
    await wallet.approve(await wallet.estimate(send("5")), byFace);
    expect(net.submitted).toHaveLength(3);
  });

  test("nobody is asked for a face over a card that has paid", async () => {
    const { wallet, net, phone } = await both();
    await wallet.approve(await wallet.estimate(send()), byFace, never, ignored, card("one"));
    net.settle();
    await wallet.refresh();
    const asked = phone.face.reasons.length, quotes = net.count("quote"), offer = await wallet.estimate(send());
    await expect(wallet.approve(offer, byFace, never, ignored, card("one"))).rejects.toEqual(sent);
    expect([phone.face.reasons.length, net.count("quote")]).toEqual([asked, quotes + 1]);
  });

  test("and again once the money is back", async () => {
    const { wallet, net } = await both();
    net.submit = "refused";
    await wallet.approve(await wallet.estimate(send()), byFace, never, ignored, card("one"));
    net.now += 300_000;
    expect(states(await wallet.refresh())).toEqual(["neverLeft"]);
    net.submit = "accepted";
    // Nobody saw how the first one went, so it is said once before the second.
    await expect(wallet.approve(await wallet.estimate(send()), byFace, never, ignored, card("one"))).resolves.toMatchObject({ card: "one" });
  });

  // One wish, two cards with different coins, and the price of the first one is slow. Both are past the first look at the record by then.
  test("also when its price is slower than the card that took its place", async () => {
    const { wallet, net } = await both(), gate = new Gate();
    const first = await wallet.estimate(send("25")), second = await wallet.estimate({ ...send("0.0125"), from: ether.symbol, goal: { kind: "send", to: friend, network: "eth", comment: "" } });
    net.slow.set("quote", gate);
    const slow = wallet.approve(first, byFace, never, ignored, card("old")).catch((error: unknown) => error);
    await gate.arrival;
    await wallet.approve(second, byFace, never, ignored, card("new", "old"));
    gate.open();
    expect(await slow).toEqual(sent);
    expect(net.submitted).toHaveLength(1);
  });

  test("also in two copies of the app at once", async () => {
    const net = new PretendNetwork(), one = await both(net), other = net.app(one.phone), state = await other.vault.state();
    if (state.kind !== "ready") throw new Error("No wallet");
    await other.wallet.use(state.account);
    const offers = [await one.wallet.estimate(send("25")), await other.wallet.estimate({ ...swap("0.01"), from: ether.symbol, goal: { kind: "swap", into: usdc } })] as const;
    const went = await Promise.allSettled([
      one.wallet.approve(offers[0], byFace, never, ignored, card("old")),
      other.wallet.approve(offers[1], byFace, never, ignored, card("new", "old")),
    ]);
    expect(went.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(net.submitted).toHaveLength(1);
  });

  test("the move says which card it was, and the quote is what carries it", async () => {
    const { service, net } = await both();
    await service.open();
    await service.snapshot();
    const quote = async () => ({ ...(await service.swapQuote({ from: "USDC", to: "ETH", pay: some("10", 6), slippage: 0.005 })), card: "one", instead: ["zero"] });
    expect((await service.swap(await quote(), face)).card).toBe("one");
    expect((await service.history())[0]!.card).toBe("one");
    net.settle();
    expect(await problem(service.swap({ ...(await quote()), card: "zero", instead: [] }, face))).toEqual({ kind: "alreadySent" });
  });

  test("which states count as paid", () => {
    const move = (state: State, more: Partial<Move> = {}) => ({ id: state, card: "one", legs: [{ state }], ...more }) as unknown as Move;
    const paid: State[] = ["checking", "moving", "held", "done", "waiting", "short", "expired"], back: State[] = ["returned", "neverLeft"];
    for (const state of paid) expect(isPaid(card("one"), [move(state)]), state).toBe(true);
    for (const state of back) expect(isPaid(card("one"), [move(state)]), state).toBe(false);
    expect(isPaid(card("two"), [move("done")])).toBe(false);
    expect(isPaid(card("two"), [move("done", { card: undefined })])).toBe(false);
  });
});

describe("who approved is not left waiting", () => {
  test("after two seconds the move is there as it is, and the answer is written down when it comes", async () => {
    const { wallet, net } = await both(new PretendNetwork(), { patience: async () => undefined }), gate = new Gate();
    const offer = await wallet.estimate(send());
    net.slow.set("submit-intent", gate);
    const move = await wallet.approve(offer, byFace);
    expect(states([move])).toEqual(["checking"]);
    gate.open();
    await expect.poll(async () => states(await wallet.activity())).toEqual(["moving"]);
    expect(net.submitted).toHaveLength(1);
  });

  test("the app waits two seconds by itself", async () => {
    const net = new PretendNetwork(), { wallet } = await both(net, { patience: undefined }), gate = new Gate(), offer = await wallet.estimate(send());
    net.slow.set("submit-intent", gate);
    const start = performance.now(), move = await wallet.approve(offer, byFace), took = performance.now() - start;
    expect(states([move])).toEqual(["checking"]);
    expect(took).toBeGreaterThan(1_900);
    expect(took).toBeLessThan(4_000);
    gate.open();
  });
});
