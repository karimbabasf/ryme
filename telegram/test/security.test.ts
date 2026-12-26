import { beforeEach, describe, expect, it, test } from "vitest";
import { stateOf } from "../src/engine/activity";
import { minutes, seconds } from "../src/engine/clock";
import { at, list, type JsonObject, text } from "../src/engine/json";
import { makeLocks } from "../src/engine/locks";
import { readPaymentCode } from "../src/engine/payment-code";
import { showNetwork } from "../src/engine/show";
import type { SendQuote, SendRequest, WalletService } from "../src/wallet";
import { type Engine, byFace, engine, ether, go, isUnsettled, newest, send as sendOf, swap as swapOf, usdc } from "./engine";
import { eth, near, PretendNetwork, usdcBase, usdcNear } from "./pretend-network";
import { Gate, PretendPhone, tick } from "./pretend-phone";
import { byPassword, face, freshAddresses, friend, password, phraseWords, problem, sampleKeys, says, some } from "./support";

/** The findings of the first security review, each as the promise it broke. The titles have their names. */
let net: PretendNetwork, phone: PretendPhone;
beforeEach(() => {
  net = new PretendNetwork();
  phone = new PretendPhone();
});
const start = async (): Promise<WalletService> => {
  const { service } = net.app(phone);
  await service.open();
  return service;
};
async function opened(holdings: Record<string, bigint> = { [usdcNear]: 100_000_000n }): Promise<WalletService> {
  net.holdings = new Map(Object.entries(holdings));
  await (await start()).restore(phraseWords, password);
  const live = await start();
  await live.unlock(face);
  await live.snapshot();
  return live;
}
const base = showNetwork("base");
const request = (typed = "25", to = friend): SendRequest => ({ coin: "USDC", network: base, address: to, amount: some(typed, 18) });
const submits = () => net.count("submit-intent");
const isAbort = expect.objectContaining({ name: "AbortError" });

describe("H1. Back and Close stop an approval", () => {
  /** The owner taps "Send with Face ID", sees the wrong address while the price is being fetched, and taps Back. */
  it("before Face ID was even asked for", async () => {
    const live = await opened(), quote = await live.sendQuote(request()), gate = new Gate(), back = new AbortController();
    net.slow.set("quote", gate);
    const approval = live.send(quote, face, back.signal);
    await gate.arrival;
    const prompts = phone.face.reasons.length;
    back.abort();
    gate.open();
    await expect(approval).rejects.toEqual(isAbort);
    expect([submits(), net.holdings.get(usdcNear), phone.face.reasons.length, await live.activity("USDC")]).toEqual([0, 100_000_000n, prompts, []]);
    // Nothing is stuck: the same send can be approved again.
    expect((await live.send(quote, face)).status.kind).toBe("moving");
    expect(submits()).toBe(1);
  });

  it("while the phone asks for the face, and the face then says yes", async () => {
    const live = await opened(), quote = await live.sendQuote(request()), gate = (phone.face.gate = new Gate()), back = new AbortController();
    const approval = live.send(quote, face, back.signal);
    await gate.arrival;
    back.abort();
    gate.open();
    await expect(approval).rejects.toEqual(isAbort);
    expect([submits(), await live.activity("USDC")]).toEqual([0, []]);
  });

  it("and locking does too, for every one that waits", async () => {
    const live = await opened(), quote = await live.sendQuote(request()), gate = (phone.face.gate = new Gate());
    const approval = live.send(quote, face);
    await gate.arrival;
    live.lock();
    gate.open();
    await expect(approval).rejects.toEqual(isAbort);
    expect(submits()).toBe(0);
    // A quote from before the lock is gone with it.
    phone.face.gate = null;
    expect(await problem(live.send(quote, face))).toEqual({ kind: "quoteExpired" });
  });

  it("but not one that is written down and on its way, which is shown instead of lost", async () => {
    const live = await opened(), quote = await live.sendQuote(request()), gate = new Gate(), back = new AbortController();
    net.slow.set("submit-intent", gate);
    const approval = live.send(quote, face, back.signal);
    await gate.arrival;
    back.abort();
    live.lock();
    gate.open();
    expect((await approval).status.kind).toBe("moving");
    expect(submits()).toBe(1);
  });

  /** Back at any point: either nothing left and nothing is on record, or the move is there to see. */
  it("at every moment in turn", async () => {
    let stopped = 0, went = 0;
    for (let turns = 0; turns < 60; turns += 3) {
      net = new PretendNetwork();
      phone = new PretendPhone();
      const live = await opened(), quote = await live.sendQuote(request()), back = new AbortController(), approval = live.send(quote, face, back.signal);
      for (let turn = 0; turn < turns; turn += 1) await tick();
      back.abort();
      const outcome = await approval.then(() => "went", () => "stopped"), moves = await live.activity("USDC");
      expect([submits(), moves.length], `${turns} turns, ${outcome}`).toEqual(outcome === "went" ? [1, 1] : [0, 0]);
      outcome === "went" ? (went += 1) : (stopped += 1);
    }
    expect(stopped).toBeGreaterThan(2);
    expect(went).toBeGreaterThan(2);
  });

  it("and stops a quote and a deposit address nobody waits for", async () => {
    const live = await opened(), back = AbortSignal.abort();
    for (const ask of [live.sendQuote(request(), back), live.swapQuote({ from: "USDC", to: "ETH", pay: some("1", 6), slippage: 0.005 }, back), live.deposit("USDC", base, back)]) {
      await expect(ask).rejects.toEqual(isAbort);
    }
    expect(await live.activity("USDC")).toEqual([]);
  });
});

describe("H2. A lost answer and a retry do not pay twice", () => {
  it("after the app was killed and the owner starts over", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    net.silent.add("status");
    expect((await live.send(await live.sendQuote(request()), face)).status.kind).toBe("checking");
    [net.submit, net.silent] = ["accepted", new Set()];
    const next = await start();
    await next.snapshot();
    const again = await next.sendQuote(request());
    expect(await problem(next.send(again, face))).toEqual({ kind: "lastMayHaveGone" });
    expect([net.submitted.length, net.holdings.get(usdcNear)]).toEqual([1, 75_000_000n]);
    // Told once. Asking again is a decision.
    await next.send(again, face);
    expect(net.submitted).toHaveLength(2);
  });

  it("and one that somebody watched until it was found is not brought up again", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    net.silent.add("status");
    const first = await live.send(await live.sendQuote(request()), face);
    [net.submit, net.silent] = ["accepted", new Set()];
    // Being followed is not being seen. The screen that shows it says so.
    await live.told(first);
    await new Promise<void>((resolve) => void live.follow(first, (next) => next.status.kind !== "checking" && resolve(live.told(next))));
    for (let turn = 0; turn < 10; turn += 1) await tick();
    await live.send(await live.sendQuote(request()), face);
    expect(net.submitted).toHaveLength(2);
  });

  /** Android keeps all notes in one file and answers "nothing there" when it cannot read it. */
  it("and neither when the phone lost its notes with a move on its way", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    await live.send(await live.sendQuote(request()), face);
    net.submit = "accepted";
    phone.notes.items.clear();
    const next = await start();
    await next.snapshot();
    expect((await problem(next.send(await next.sendQuote(request()), face))).kind).toBe("stillChecking");
    net.now += seconds(211);
    await next.send(await next.sendQuote(request()), face);
    expect(net.submitted).toHaveLength(2);
    // A wallet that has its notes is not held up.
    const fresh = await start();
    await fresh.snapshot();
    expect((await fresh.send(await fresh.sendQuote(request()), face)).status.kind).toBe("moving");
  });
});

describe("H2. Notes that were there a moment ago", () => {
  /** Another copy, or a moment of trouble: the same read that showed the move before now shows nothing. */
  it("and are not now never mean that nothing is on its way", async () => {
    const live = await opened();
    net.submit = "acceptedButSilent";
    net.silent.add("status");
    expect((await live.send(await live.sendQuote(request()), face)).status.kind).toBe("checking");
    const again = await live.sendQuote(request()), kept = phone.notes.items.get("ryme.moves")!;
    phone.notes.items.delete("ryme.moves");
    expect(await problem(live.send(again, face))).toEqual({ kind: "notSaved" });
    expect([submits(), phone.notes.items.has("ryme.moves")]).toEqual([1, false]);
    phone.notes.items.set("ryme.moves", kept);
    expect((await problem(live.send(await live.sendQuote(request()), face))).kind).toBe("stillChecking");
  });
});

describe("H3. A payment code for a token never becomes a send to its contract", () => {
  const contract = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", code = `ethereum:${contract}@8453/transfer?address=${friend}&uint256=25000000`;

  it("read by the app's own reader, or handed over whole", async () => {
    const live = await opened(), read = readPaymentCode(code);
    expect([read, live.networksFor(read.address).some((one) => one.id === read.network)]).toEqual([{ address: friend, network: "base" }, true]);
    expect(live.networksFor(code)).toEqual([]);
    expect(await problem(live.sendQuote(request("25", code)))).toEqual({ kind: "badAddress" });
  });

  it("and a contract is no place to send to on any network", async () => {
    net.assets.set("nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near", { symbol: "USDC", chain: "arb", decimals: 6, price: 1, contract: "0xaf88d065e77c8cc2239327c5edb3a432268e5831" });
    const live = await opened();
    for (const network of ["base", "arb", "eth"] as const) {
      for (const to of [contract, contract.toLowerCase(), "0xaf88d065e77c8cc2239327c5edb3a432268e5831"]) {
        expect(await problem(live.sendQuote({ ...request("25", to), network: showNetwork(network) })), `${network} ${to}`).toEqual({ kind: "coinAddress" });
      }
    }
  });
});

describe("H4. A new face does not get the key without a question", () => {
  it("also not after the owner typed the password", async () => {
    const live = await opened();
    // Android drops the secret when a finger is added. Another secret than ours is as good as none.
    for (const token of [null, btoa("x".repeat(32)), "junk"]) {
      phone.face.token = token;
      expect(await problem(live.unlock(face))).toEqual({ kind: "faceRefused" });
      await live.unlock(byPassword());
      expect(phone.face.token).toBe(token);
      expect(await problem(live.send(await live.sendQuote(request("100")), face))).toEqual({ kind: "faceRefused" });
    }
    expect([submits(), live.hasFace()]).toEqual([0, false]);
    // Only the owner, in Settings, with the password.
    expect(await problem(live.turnOnFace("wrong horse"))).toEqual({ kind: "wrongPassword" });
    await live.turnOnFace(password);
    expect(live.hasFace()).toBe(true);
    await live.unlock(face);
  });

  it("and a phone with no face set up says so", async () => {
    phone.face.isThere = false;
    const live = await start();
    await live.create(password);
    expect(live.hasFace()).toBe(false);
    expect(await problem(live.unlock(face))).toEqual({ kind: "faceRefused" });
    expect(await problem(live.turnOnFace(password))).toEqual({ kind: "faceRefused" });
    phone.face.isThere = true;
    await live.unlock(byPassword());
    expect(live.hasFace()).toBe(false);
    await live.turnOnFace(password);
    expect((await start()).hasFace()).toBe(true);
  });
});

describe("Medium", () => {
  it("1. the amount on screen is the one that is signed: a quote that was changed is no quote", async () => {
    const live = await opened(), quote = await live.swapQuote({ from: "USDC", to: "ETH", pay: some("80", 6), slippage: 0.005 });
    expect(await problem(live.swap({ ...quote, request: { ...quote.request, pay: some("8", 6) } }, byPassword()))).toEqual({ kind: "quoteExpired" });
    expect(submits()).toBe(0);
  });

  it("2. a phone with the old phone's notes and no key is not a new phone", async () => {
    await opened();
    phone.secrets.items.clear();
    expect(await net.app(phone).service.open()).toEqual({ kind: "keyGone" });
  });

  it("4. a one-time address somebody may have paid is not offered as new", async () => {
    const live = await opened();
    net.depositAddresses = [...freshAddresses];
    const first = await live.deposit("USDC", base);
    net.now += minutes(30);
    const second = await live.deposit("USDC", base);
    expect(second.address).not.toBe(first.address);
    // Nor one that 1Click says anything about, or nothing at all.
    net.silent.add("status");
    expect((await live.deposit("USDC", base)).address).not.toBe(second.address);
  });

  test.each(["KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS", "REFUNDED", "FAILED", "REJUVENATED"])("4. an address that was used is never shown again: %s", async (word) => {
    const live = await opened();
    net.depositAddresses = [...freshAddresses];
    const first = await live.deposit("USDC", base);
    net.report(first.address, word, { amountOut: "5000000", refundedAmount: "5000000" });
    expect((await live.deposit("USDC", base)).address).not.toBe(first.address);
  });

  it("5. a send that arrives in parts says in how many", async () => {
    const live = await opened({ [usdcNear]: 9_000_000n, [usdcBase]: 8_000_000n }), quote = await live.sendQuote(request("16"));
    expect(quote.payments).toBe(2);
    await live.send(quote, face);
    expect(net.submitted).toHaveLength(2);
  });

  it("6. money that 1Click owes can be found from the first screen", async () => {
    const live = await opened({ [usdcNear]: 25_000_000n, [near]: some("3", 24).units });
    const sent = await live.swap(await live.swapQuote({ from: "USDC", to: "ETH", pay: some("25", 6), slippage: 0.005 }), face);
    net.report(text(at(list(at(net.submitted[0], "intents"))![0], "receiver_id"))!, "FAILED");
    await new Promise<void>((resolve) => void live.follow(sent, (next) => next.status.kind === "held" && resolve()));
    const { moving, coins } = await live.snapshot();
    expect([...moving].toSorted()).toEqual(["ETH", "USDC"]);
    expect(says(coins.find((one) => one.id === "USDC")!.balance)).toBe("0");
  });

  it("6. and it is called failed for as long as 1Click says so, and not a moment longer", async () => {
    const app = await engine(net, phone), sent = await go(app, swapOf()), { address } = sent.legs[0]!;
    const now = async () => (await newest(app), (await app.service.activity("ETH"))[0]!.status);
    net.report(address, "INCOMPLETE_DEPOSIT");
    expect(await now()).toEqual({ kind: "held" });
    net.report(address, "FAILED");
    expect(await now()).toEqual({ kind: "held", hasFailed: true });
    // It is asked all the same, and what it says then counts.
    net.report(address, "PROCESSING");
    expect(await now()).toEqual({ kind: "moving", reached: "left" });
    net.report(address, "SUCCESS", { amountOut: String(sent.atLeast!.units - 1n) });
    expect(await now()).toEqual({ kind: "held" });
    net.report(address, "SUCCESS", { amountOut: String(sent.atLeast!.units) });
    expect(await now()).toEqual({ kind: "done" });
  });
});

describe("Low", () => {
  it("2. nor does an old answer show an address again that was given out before", async () => {
    const live = await opened();
    net.depositAddresses = [freshAddresses[0]!, freshAddresses[0]!];
    await live.deposit("USDC", base);
    net.now += minutes(30);
    expect(await problem(live.deposit("USDC", base))).toEqual({ kind: "notTrusted" });
  });

  it("2. an old quote played back does not pay an address that had its money", async () => {
    const app = await engine(net, phone);
    let first: JsonObject | null = null;
    net.tamper = (answer) => {
      if (at(answer, "quote", "depositAddress") === undefined) return answer;
      first ??= answer as JsonObject;
      return first;
    };
    net.bend = (answer) => ({ ...(answer as JsonObject), quoteRequest: { ...(at(answer, "quoteRequest") as JsonObject), deadline: "2026-12-19T08:00:00.000Z" } });
    const spend = sendOf();
    // The very same signed answer again, for the very same request.
    const real = app.wallet as unknown as { quote: (asked: object) => Promise<unknown>; parts: { oneClick: { quote: (asked: object) => Promise<unknown> } } };
    real.quote = (asked) => real.parts.oneClick.quote({ ...asked, kind: "EXACT_INPUT", needsMemo: false, deadline: Date.parse("2026-12-19T08:00:00.000Z") });
    await app.wallet.approve(await app.wallet.estimate(spend), byFace);
    net.now += minutes(1);
    await expect(go(app, spend)).rejects.toThrow(expect.objectContaining({ problem: "strangeAddress" }));
    expect(net.submitted).toHaveLength(1);
  });

  it("3. less than the signed minimum is not simply done", async () => {
    const app = await engine(net, phone), sent = await go(app, swapOf());
    net.report(sent.legs[0]!.address, "SUCCESS", { amountOut: String(sent.atLeast!.units - 1n) });
    expect(stateOf(await newest(app))).toBe("held");
    const shown = (await app.service.activity("ETH"))[0]!;
    expect([shown.status.kind, shown.arrived!.units]).toEqual(["held", sent.atLeast!.units - 1n]);
    net.report(sent.legs[0]!.address, "SUCCESS", { amountOut: String(sent.atLeast!.units) });
    expect(stateOf(await newest(app))).toBe("done");
  });

  it("4. nothing is sent to the wallet's own addresses, where the app could not show it", async () => {
    const live = await opened();
    expect(await problem(live.sendQuote({ ...request("25", sampleKeys().near.hex), network: showNetwork("near") }))).toEqual({ kind: "ownAddress" });
  });

  it("5. a face does not reach the 12 words, not even by way of a new password", async () => {
    const live = await opened();
    expect(await problem(live.changePassword("chosen by a face", face))).toEqual({ kind: "faceRefused" });
    expect(await problem(live.backupWords("chosen by a face"))).toEqual({ kind: "wrongPassword" });
    expect(await live.backupWords(password)).toEqual(phraseWords);
  });

  it("6. and where a face opens the wallet, the password alone reaches neither the words nor a new password", async () => {
    const live = await opened(), kept = [...phone.secrets.items];
    phone.face.token = null;
    expect(await problem(live.backupWords(password))).toEqual({ kind: "faceRefused" });
    expect(await problem(live.changePassword("a new password", byPassword()))).toEqual({ kind: "faceRefused" });
    expect([...phone.secrets.items]).toEqual(kept);
    // Its own 12 words still set one, and no face is asked.
    await live.restore(phraseWords, "a new password");
    await (await start()).unlock(byPassword("a new password"));
  });

  it("7. a wallet without a face has its password alone", async () => {
    phone.face.isThere = false;
    const live = await start();
    await live.restore(phraseWords, password);
    expect(await live.backupWords(password)).toEqual(phraseWords);
    await live.changePassword("a new password", byPassword());
    await live.unlock(byPassword("a new password"));
  });

  it("8. what is held is never left out in silence", async () => {
    const live = await opened({ [usdcNear]: 1_000_000n, "nep141:delisted.near": 5_000_000_000n });
    expect(live.lastSnapshot()!.unlisted).toEqual(["nep141:delisted.near"]);
  });
});

/** Telegram can have the app open twice on one phone, over the same storage. */
describe("two copies of the app", () => {
  type Copies = [Engine, { service: WalletService; wallet: Engine["wallet"] }];
  async function copies(hasLocks: boolean): Promise<Copies> {
    const locks = () => ({ locks: makeLocks(hasLocks ? navigator.locks : undefined) });
    const one = net.app(phone, locks()), account = await one.vault.restore(phraseWords, password), two = net.app(phone, locks());
    net.holdings = new Map([[usdcNear, 100_000_000n], [eth, 10n ** 18n]]);
    for (const copy of [one, two]) await copy.wallet.use(account);
    return [{ ...one, account }, two];
  }

  it("approving the same coin at the same moment send one move", async () => {
    for (let round = 0; round < 20; round += 1) {
      net = new PretendNetwork();
      phone = new PretendPhone();
      const [one, two] = await copies(true), quotes = [await one.wallet.estimate(sendOf("25")), await two.wallet.estimate(sendOf("25"))];
      const tries = await Promise.allSettled([one.wallet.approve(quotes[0]!, byFace), (async () => {
        for (let turn = 0; turn < round; turn += 1) await tick();
        return two.wallet.approve(quotes[1]!, byFace);
      })()]);
      const went = tries.filter((each) => each.status === "fulfilled").length;
      // A copy that starts when the other is done hears nothing, because that one was answered and is on record.
      expect(net.submitted.length, `round ${round}`).toBe(went);
      if (round < 6) expect(went, `round ${round}`).toBe(1);
      for (const each of tries) if (each.status === "rejected") expect(each.reason).toEqual(isUnsettled);
    }
  });

  it("see what the other wrote, right before anything is signed for good", async () => {
    for (const hasLocks of [true, false]) {
      net = new PretendNetwork();
      phone = new PretendPhone();
      const [one, two] = await copies(hasLocks), seen = await one.wallet.estimate(sendOf("25")), gate = (phone.face.gate = new Gate());
      // The first copy looked at the book and waits for the face. Meanwhile the second one sends, start to end.
      const first = one.wallet.approve(seen, byFace);
      await gate.arrival;
      phone.face.gate = null;
      const other = await two.wallet.estimate(sendOf("25"));
      await two.wallet.approve(other, byFace);
      gate.open();
      await expect(first, `locks ${hasLocks}`).rejects.toThrow(isUnsettled);
      expect(net.submitted).toHaveLength(1);
      // Both tell the same story afterwards.
      expect(await one.wallet.activity()).toEqual(await two.wallet.activity());
    }
  });

  it("do not write over each other's moves", async () => {
    const [one, two] = await copies(true);
    await Promise.all([go(one, sendOf("25")), two.wallet.estimate(swapOf("0.1", ether, usdc)).then((offer) => two.wallet.approve(offer, byFace))]);
    expect((await one.wallet.activity()).map((move) => move.out.symbol).toSorted()).toEqual(["ETH", "USDC"]);
    expect(net.submitted).toHaveLength(2);
  });

  it("bring NEAR in once", async () => {
    const [one, two] = await copies(true);
    net.accounts.set(sampleKeys().near.hex, some("3.15", 24).units);
    const tries = await Promise.allSettled([one.wallet.bringInNear(byFace), two.wallet.bringInNear(byFace)]);
    expect([tries.filter((each) => each.status === "fulfilled").length, new Set(net.broadcasts).size]).toEqual([1, 1]);
  });
});

/** The app is closed at every storage call of an approval in turn. Afterwards the money is where the book says. */
describe("a kill in the middle of an approval", () => {
  const points = Array.from({ length: 14 }, (_, count) => count);
  test.each([...points.map((count) => ({ before: count })), ...points.slice(1).map((count) => ({ after: count }))])("moves the money once or not at all: %o", async (kill) => {
    const live = await opened(), quote = await live.sendQuote(request());
    phone.notes.arm(kill);
    const outcome = await live.send(quote, face).then((sent) => sent.status.kind, () => "threw");
    phone.notes.arm();
    const next = await start(), found = await next.activity("USDC");
    // Whatever went is on record, and what is not on record did not go.
    expect(net.submitted.length).toBeLessThanOrEqual(found.length);
    if (outcome === "threw") expect(net.submitted).toEqual([]);
    net.now += seconds(211);
    await next.snapshot();
    const again = await next.sendQuote(request()).then((one: SendQuote) => next.send(one, face)).catch((error: unknown) => error);
    const paid = 100_000_000n - net.holdings.get(usdcNear)!;
    expect(paid).toBe(BigInt(net.submitted.length) * 25_000_000n);
    expect(net.submitted.length).toBeLessThanOrEqual(2);
    if (net.submitted.length === 2) expect(again).not.toBeInstanceOf(Error);
  });
});

/** A published test vector: good words, of nobody's wallet. */
const otherWords = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");

/** The way back in for who forgot the password, and no way around it for anybody else. */
it("a forgotten password is replaced by the wallet's own 12 words and by nothing else", async () => {
  const live = await opened();
  expect(await problem(live.restore(otherWords, "a new password"))).toEqual({ kind: "otherWallet" });
  expect(await problem(live.restore(phraseWords, "12345678"))).toEqual({ kind: "weakPassword" });
  expect(await problem(live.changePassword("a new password", face))).toEqual({ kind: "faceRefused" });
  await live.restore(phraseWords, "a new password");
  const next = await start();
  expect(await problem(next.unlock(byPassword()))).toEqual({ kind: "wrongPassword" });
  await next.unlock(byPassword("a new password"));
  await next.unlock(face);
  expect(says((await next.snapshot()).coins.find((coin) => coin.id === "USDC")?.balance)).toBe("100");
});

/** No words, password or key in the notes, in an error, in a request or on the console. */
it("nothing secret leaves the vault", async () => {
  const spoken: unknown[] = [], real = { ...console };
  for (const name of ["log", "info", "warn", "error", "debug"] as const) console[name] = (...said: unknown[]) => void spoken.push(...said);
  try {
    const live = await opened(), errors: unknown[] = [];
    for (const bad of [
      () => live.unlock(byPassword("wrong horse battery")), () => live.restore(otherWords, password), () => live.swap({ id: "x", request: {} } as never, face),
      () => live.changePassword("12345678", byPassword()),
    ]) errors.push(await bad().then(() => expect.fail("It went through"), (error: unknown) => error));
    await live.restore(phraseWords, password);
    await live.snapshot();
    await live.send(await live.sendQuote(request()), byPassword());
    await live.backupWords(password);
    const everything = [...phone.notes.items.values(), ...phone.secrets.items.values(), ...net.requests.map(({ url, body }) => url + body), ...errors.map((error) => `${error} ${(error as Error).stack} ${JSON.stringify(error)}`), ...spoken.map(String)].join("\n");
    const keys = sampleKeys(), secret = (key: object) => Buffer.from((key as { secret: Uint8Array }).secret);
    for (const bytes of [secret(keys.near), secret(keys.ton)]) for (const form of ["hex", "base64"] as const) expect(everything).not.toContain(bytes.toString(form));
    for (const word of [password, "wrong horse battery", "shoot island", "position soft", '"shoot"']) expect(everything).not.toContain(word);
    expect(spoken).toEqual([]);
  } finally {
    Object.assign(console, real);
  }
});
