import { describe, expect, it } from "vitest";
import { writeTon } from "../src/engine/addresses";
import { amountIn, change } from "../src/ui/activity/moves";
import { rate, ratePercent } from "../src/ui/format";
import { isSameAddress, looksLike, paid } from "../src/ui/kit/lookalike";
import { shareText, staysHere } from "../src/ui/receive/words";
import { cardPlace, headline, helpAt, markOf, reason, restOf, sentence, stand, steps, story, usualTime, wondersAt } from "../src/ui/words";
import { coins as offeredCoins, offered } from "../src/engine/coins";
import { showNetwork } from "../src/engine/show";
import type { Activity, Coin, Deposit, Network } from "../src/wallet";
import { some } from "./support";

const coin = (id: string, decimals: number) => ({ id, symbol: id, name: id, decimals }) as Coin;
const coins = [coin("USDC", 6), coin("ETH", 18)], find = (id: string) => coins.find((one) => one.id === id);
const base = { id: "base", name: "Base" } as Network;
const move = (what: Activity["what"], kind: string, more: Partial<Activity> = {}): Activity => ({ id: "1", what, date: new Date(Date.now() - 60_000), status: { kind } as Activity["status"], arrived: null, back: null, ...more });
const swap: Activity["what"] = { kind: "swap", paid: some("10", 6), from: "USDC", got: some("0.005", 18), to: "ETH" };
const send: Activity["what"] = { kind: "sent", amount: some("10", 6), coin: "USDC", to: "a.near", network: base };

describe("words", () => {
  // Three ticks on things that are still happening read as if they weren't done.
  it("say what is done as done", () => {
    const texts = (what: Activity["what"], kind: string) => steps(move(what, kind, kind === "moving" ? { status: { kind, reached: "left" } } : {}), find).map(({ text }) => text);
    expect([texts(swap, "moving")[1], texts(swap, "done")[1]]).toEqual(["Swapping to ETH", "Swapped to ETH"]);
    expect(texts(send, "moving").slice(1)).toEqual(["Crossing to Base", "Arrives at a.near"]);
    expect(texts(send, "done").slice(1)).toEqual(["Crossed to Base", "Arrived at a.near"]);
  });

  it("put what happened, with its money, over a move that is followed", () => {
    const got: Activity["what"] = { kind: "received", amount: some("25", 6), coin: "USDC" };
    const say = (what: Activity["what"], kind: string, more: Partial<Activity> = {}) => headline(move(what, kind, kind === "moving" ? { status: { kind, reached: "left" } } : more), find);
    expect([say(swap, "done"), say(send, "done"), say(got, "done")]).toEqual(["Swapped 10.00 USDC to ETH", "Sent 10.00 USDC", "Received 25.00 USDC"]);
    expect([say(swap, "checking"), say(swap, "moving"), say(send, "held"), say(got, "moving")]).toEqual(["Checking whether it went", "Swapping 10.00 USDC to ETH", "Sending 10.00 USDC", "Receiving 25.00 USDC"]);
    expect([say(swap, "refunded"), say(send, "neverLeft"), say(swap, "short", { status: { kind: "short", missing: some("1", 6), until: new Date() } })]).toEqual(["Came back to your balance", "Never left your balance", "Swapped 10.00 USDC to ETH"]);
    expect(say(got, "short", { status: { kind: "short", missing: some("5", 6), until: new Date() } })).toBe("Too little came. Send 5 USDC more");
  });

  // On 2026-12-23 people waited for days on moves the swap service answered 404 about: "on its way", and nobody to write to.
  it("name support once a move is an hour late, also when the swap service never says that it failed", () => {
    const got: Activity["what"] = { kind: "received", amount: null, coin: "USDC" }, date = new Date("2026-12-14T10:00:00Z"), hour = 3_600_000;
    const at = (what: Activity["what"], status: Activity["status"]) => helpAt(move(what, status.kind, { date, status }));
    for (const what of [swap, send]) {
      expect(at(what, { kind: "moving", reached: "left" })).toBe(date.getTime() + hour);
      expect(at(what, { kind: "checking" })).toBe(date.getTime() + hour);
      expect(at(what, { kind: "held" })).toBe(0);
      for (const kind of ["done", "refunded", "neverLeft"] as const) expect(at(what, { kind })).toBeNull();
    }
    // A chain takes the time it takes. Once the money is there for good, the rest is up to the swap service.
    expect(at(got, { kind: "moving", reached: "found" })).toBeNull();
    expect(at(got, { kind: "moving", reached: "confirmed" })).toBe(date.getTime() + hour);
  });

  const got: Activity["what"] = { kind: "received", amount: null, coin: "USDC" };
  it("are calm for the first twenty seconds after a yes, and then say that nobody knows", () => {
    const at = (age: number, what: Activity["what"] = swap) => move(what, "checking", { date: new Date(Date.now() - age) });
    expect([headline(at(1_000), find), story(at(1_000), find), cardPlace(at(1_000), find)]).toEqual(["Approved", "You said yes, and NEAR Intents is taking it. That takes a few seconds.", "Approved. Handing it over"]);
    expect(steps(at(1_000), find).map(({ text }) => text)).toEqual(["Approved by you", "Handing it over", "In your balance"]);
    expect([headline(at(21_000), find), cardPlace(at(21_000), find)]).toEqual(["Checking whether it went", "Checking whether it went"]);
    expect(story(at(21_000), find)).toMatch(/Please wait before you try again/);
    expect(wondersAt(move(swap, "done"))).toBeNull();
    // Money that comes in has no yes of its own.
    expect(headline(at(1_000, got), find)).toBe("Checking whether it went");
  });

  it("never blame anybody, and never say that a move failed while nobody knows", () => {
    expect(story(move(swap, "checking"), find)).toBe("We're checking if your 10 USDC went. It takes a few minutes. Please wait before you try again.");
    for (const what of [swap, send, got]) {
      const held = move(what, "held");
      expect(story(held, find)).toContain("We keep asking the swap service.");
      expect(`${story(held, find)} ${headline(held, find)}`).not.toMatch(/fail|not finish|slow today|safe|lost/i);
      expect(markOf(held)).toBe("clock");
    }
  });

  it("say that it failed where the swap service says so, and nothing turns beside it", () => {
    for (const what of [swap, send, got]) {
      const failed = move(what, "held", { status: { kind: "held", hasFailed: true } });
      expect(story(failed, find)).toContain("The swap service could not finish this");
      // Nobody knows where the money is, so nobody says that it is safe, or lost.
      expect(story(failed, find)).not.toMatch(/slow|safe|lost|keep asking/i);
      expect([headline(failed, find), steps(failed, find), markOf(failed)]).toEqual(["Could not finish", [], "info"]);
      expect(stand(failed)).not.toBe(stand(move(what, "held")));
    }
  });

  it("say what is there when only a part of it is", () => {
    const part = { arrived: some("4", 6) }, failed = { status: { kind: "held", hasFailed: true } } as const;
    expect(story(move(send, "held", part), find)).toBe("4.00 USDC reached a.near, which is less than the swap service promised. We keep asking it about the rest.");
    expect(story(move(send, "held", { ...part, ...failed }), find)).toBe("The swap service could not finish all of this send. Not all of your 10 USDC has reached a.near or come back.");
  });

  it("speak of where the money is only once somebody said yes to moving it", () => {
    for (const kind of ["noPrice", "offline"] as const) {
      expect(sentence({ kind }, "Face ID", false)).toBe(reason({ kind }, "Face ID"));
      expect(sentence({ kind }, "Face ID", true)).toBe(`Your money has not moved. ${reason({ kind }, "Face ID")}`);
    }
  });

  it("give a send the time its network takes", () => {
    const to = (id: string, name: string): Activity["what"] => ({ ...send, network: { id, name } as Network });
    for (const [id, name] of [["btc", "Bitcoin"], ["doge", "Dogecoin"]] as const) {
      expect(story(move(to(id, name), "moving", { status: { kind: "moving", reached: "left" } }), find)).toContain(`${name} can take half an hour`);
      expect(usualTime(move(to(id, name), "moving"))).toBe(30 * 60_000);
    }
    expect(story(move(send, "moving", { status: { kind: "moving", reached: "left" } }), find)).toContain("under a minute");
    // A swap into BTC lands in the balance, and Bitcoin has no part in it.
    for (const what of [send, swap]) expect(usualTime(move(what, "moving"))).toBe(2 * 60_000);
  });

  it("lead to Activity where that is where to look", () => {
    for (const kind of ["alreadySent", "lastMayHaveGone"] as const) expect(reason({ kind }, "Face ID")).toContain("Look in Activity");
  });

  it("a rate is a number somebody can read", () => {
    const [usdc, ether] = coins as [Coin, Coin];
    expect(rate(ether, some("1", 18), usdc, some("2490", 6))).toBe("1 ETH = 2,490.00 USDC");
    expect(rate(usdc, some("2000", 6), ether, some("1", 18))).toBe("1 ETH = 2,000.00 USDC");
    expect(rate(usdc, some("0", 6), ether, some("0", 18))).toBe("0");
    expect([0.0025, 0.001, 0.0001, 0.005].map(ratePercent)).toEqual(["0.25%", "0.1%", "0.01%", "0.5%"]);
  });
});

// Under an open coin a swap says what it did to that coin, and money that came back has an amount and no sign.
it("a row says what it did to the coin it stands under", () => {
  const done = move(swap, "done");
  expect([change(done, find), change(done, find, "ETH"), change(done, find, "USDC")]).toEqual(["+0.005 ETH", "+0.005 ETH", "\u221210.00 USDC"]);
  const back = move(send, "refunded");
  expect([change(back, find, "USDC"), amountIn(back, find)]).toEqual([null, "10.00 USDC"]);
});

it("another try is about what came back, and never about what went through", () => {
  expect(restOf(move(swap, "refunded"))).toBeNull();
  expect(restOf(move(swap, "refunded", { back: some("10", 6) }))).toEqual(some("10", 6));
  expect(restOf(move(swap, "refunded", { back: some("4", 6), arrived: some("0.003", 18) }))).toEqual(some("4", 6));
  expect(restOf(move(swap, "neverLeft", { arrived: some("0.003", 18) }))?.units).toBe(0n);
});

describe("an address that only looks like one they paid", () => {
  const friend = "0x52908400098527886E0F7030069857D2E4169EE7", fake = "0x5290f00dbeef27886e0f7030069857d2beef9ee7";
  it("is known by its ends", () => {
    expect(looksLike(fake, friend)).toBe(true);
    expect(looksLike("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", "TQn9XXXXXXLJW1ChVWFMSMeRDow5KcbLSE")).toBe(true);
    expect(looksLike(friend, friend.toLowerCase())).toBe(false);
    expect(looksLike("0x8ba1f109551bD432803012645Ac136ddd64DBA72", friend)).toBe(false);
    // What every address of a network starts with says nothing, and a name is read whole.
    expect(looksLike("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).toBe(false);
    expect(looksLike("alice.near", "alicf.near")).toBe(false);
  });

  // One account on TON has an EQ and a UQ spelling, and their ends differ. Not so on iPhone, which sends no GRAM.
  it("on TON by the place and not by the spelling", () => {
    const raw = `0:${"ab".repeat(32)}`, uq = writeTon(raw), eq = `EQ${uq.slice(2, -4)}`;
    expect(isSameAddress(uq, uq)).toBe(true);
    const bytes = (hex: string) => `0:${hex.padEnd(64, "0")}`, one = writeTon(bytes("ab1234")), other = writeTon(bytes("cd1234"));
    expect(looksLike(one, other)).toBe(false);
    expect(eq.startsWith("EQ")).toBe(true);
    // The same first letters after "UQ" and the same last four, with another place in between.
    const made = `${one.slice(0, 5)}${"A".repeat(39)}${one.slice(-4)}`;
    expect(made).toHaveLength(48);
    expect(looksLike(made, one)).toBe(true);
  });

  it("is held against everybody who has got something from here", () => {
    const at = (day: number, to: string, kind = "done") => ({ ...move({ ...send, to }, kind), date: new Date(day) });
    expect(paid([at(1, "old"), at(3, friend), at(2, "old"), at(4, "never", "refunded"), at(5, "now", "moving"), move(swap, "done")])).toEqual([friend, "old"]);
  });
});

describe("what goes to whoever pays", () => {
  const until = new Date(2026, 11, 22, 16, 9), address = "0x52908400098527886E0F7030069857D2E4169EE7";
  const deposit = (more: Partial<Deposit> = {}): Deposit => ({ coin: "USDC", network: showNetwork("base"), address, memo: null, minimum: some("2", 6), came: null, life: { kind: "once", until }, ...more });

  /** Theirs can be another one, and then an hour without its zone is the wrong hour. */
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(until).find(({ type }) => type === "timeZoneName")!.value;

  it("is the coin, the network, the least, how long and that it works once, and the address on a line of its own", () => {
    expect(shareText(deposit(), { symbol: "USDC" })).toBe(`Send USDC on the Base network only, at least 2 USDC, before Tuesday 4:09 PM ${zone}. The address works once.\n${address}`);
    // The name that an exchange's withdraw screen has for it.
    expect(shareText(deposit({ network: showNetwork("eth") }), { symbol: "USDC" })).toContain("on the Ethereum (ERC-20) network only");
  });

  it("has the memo where one is needed, and no end where there is none", () => {
    expect(shareText(deposit({ network: showNetwork("stellar"), memo: "309" }), { symbol: "XLM" }).split("\n").slice(1)).toEqual([address, "Memo: 309", "Use both. Without the memo the money is lost."]);
    expect(shareText(deposit({ minimum: null, life: { kind: "permanent", waiting: some("0", 6) } }), { symbol: "GRAM" })).toBe(`Send GRAM on the Base network only.\n${address}`);
  });
});

it("a coin that comes in and can't be sent out is known by its networks", () => {
  const stuck = offeredCoins.filter((one) => staysHere({ networks: offered(one).map(({ network }) => showNetwork(network)) })).map(({ symbol }) => symbol);
  expect(stuck.toSorted()).toEqual(["XLM", "XRP"]);
  expect([staysHere({ networks: [] }), staysHere({ networks: [showNetwork("stellar"), showNetwork("base")] })]).toEqual([false, false]);
});
