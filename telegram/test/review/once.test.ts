import { describe, expect, it } from "vitest";
import { type Move, stateOf } from "../../src/engine/activity";
import { readTon, writeTon } from "../../src/engine/addresses";
import { build } from "../../src/engine/build";
import { minutes, seconds } from "../../src/engine/clock";
import { ether, gram, usdc } from "../engine";
import type { Http } from "../../src/engine/http";
import { at, text } from "../../src/engine/json";
import { makeLocks } from "../../src/engine/locks";
import type { Spend } from "../../src/engine/spend";
import type { Phone, Store } from "../../src/telegram/phone";
import { eth, PretendNetwork, usdcNear } from "../pretend-network";
import { PretendPhone, tick } from "../pretend-phone";
import { friend, password, phraseWords, some } from "../support";

/**
 * Two copies of the app over one phone, in random order: approvals at the same moment, answers that get lost, services that fall
 * silent, kills at any await, jumps in time. Afterwards the book is held against what really ran. Same seed, same story.
 */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A copy that can be killed: from then on nothing it waits for ever comes. */
function copyOf(net: PretendNetwork, phone: PretendPhone, random: () => number) {
  const life = { isOver: false }, never = new Promise<never>(() => {});
  const gone = async <T>(work: () => Promise<T>): Promise<T> => {
    if (life.isOver) return never;
    const answer = await work().then((value) => ({ value }), (error: unknown) => ({ error }));
    if (life.isOver) return never;
    if ("error" in answer) throw answer.error;
    return answer.value;
  };
  const store = (real: Store): Store => ({ get: (key) => gone(() => real.get(key)), set: (key, value) => gone(() => real.set(key, value)), remove: (key) => gone(() => real.remove(key)) });
  const mortal: Phone = { secrets: { ...store(phone.secrets), isLeftBehind: async () => false, bringBack: async () => "nothing", clear: () => gone(() => phone.secrets.clear()) }, losesSecrets: false, showsWords: true, messages: phone.messages, notes: store(phone.notes), flag: phone.flag, face: { name: "Face ID", isAvailable: phone.face.isAvailable, isKept: phone.face.isKept, read: (why) => gone(() => phone.face.read(why)), write: (secret) => gone(() => phone.face.write(secret)), forget: () => gone(() => phone.face.forget()) } };
  const http: Http = (request) => gone(async () => {
    for (let turn = Math.floor(random() * 4); turn > 0; turn -= 1) await tick();
    return net.http(request);
  });
  return { ...build({ phone: mortal, http, clock: net.clock, locks: shared(life), signingKey: net.venue.publicKey, hardness: { N: 2, r: 8, p: 1 } }), life };
}

/** The browser's locks: one holder across all copies, and a page that dies lets go. */
let holders = new Map<string, Promise<unknown>>();
const shared = (life: { isOver: boolean }) => makeLocks({
  request: async (name: string, _: object, work: () => Promise<unknown>) => {
    const before = holders.get(name) ?? Promise.resolve();
    let leave = () => {};
    holders.set(name, before.then(() => new Promise<void>((free) => (leave = free))));
    await before;
    const watch = async () => {
      while (!life.isOver) await tick();
    };
    try {
      let result: unknown;
      await Promise.race([Promise.resolve(work()).then((value) => (result = value)), watch()]);
      return result;
    } finally {
      leave();
    }
  },
} as unknown as LockManager);

type Copy = ReturnType<typeof copyOf>;
const shop = writeTon(`0:${"5a".repeat(32)}`);

async function story(seed: number) {
  const random = dice(seed), pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  holders = new Map();
  const net = new PretendNetwork(), phone = new PretendPhone();
  const account = await net.app(phone, { locks: makeLocks(undefined) }).vault.restore(phraseWords, password);
  net.holdings = new Map([[usdcNear, 1_000_000_000n], [eth, 10n ** 19n]]);
  net.payTon(account.ton.address, 1_000_000_000_000n);
  const fresh = async (): Promise<Copy> => {
    const copy = copyOf(net, phone, random);
    await copy.wallet.use(account);
    return copy;
  };
  const copies = [await fresh(), await fresh()], spends: Spend[] = [
    { from: gram.symbol, amount: some("2", 9), goal: { kind: "send", to: shop, network: "ton", comment: "" }, slippage: 50 },
    { from: gram.symbol, amount: some("3", 9), goal: { kind: "swap", into: usdc }, slippage: 50 },
    { from: "USDC", amount: some("25", 6), goal: { kind: "send", to: friend, network: "base", comment: "" }, slippage: 50 },
    { from: "USDC", amount: some("10", 6), goal: { kind: "swap", into: ether }, slippage: 50 },
  ];
  const ends: { outcome: "went" | "threw" | "died" }[] = [], open: Promise<unknown>[] = [];
  for (let step = 0; step < 24; step += 1) {
    const which = Math.floor(random() * 2), copy = copies[which]!;
    switch (pick(["approve", "approve", "approve", "answers", "silence", "time", "look", "kill", "finish", "wait", "wait"])) {
      case "approve": {
        const spend = pick(spends), end: (typeof ends)[number] = { outcome: "died" };
        ends.push(end);
        open.push(copy.wallet.estimate(spend).then((offer) => copy.wallet.approve(offer, { kind: "face", reason: "x" })).then(() => void (end.outcome = "went"), () => void (end.outcome = "threw")));
        break;
      }
      case "answers":
        net.submit = pick(["accepted", "accepted", "acceptedButSilent", "lost", "refused"]);
        net.tonSubmit = pick(["accepted", "accepted", "acceptedButSilent", "lost", "refused", "busy"]);
        net.isTonStuck = random() < 0.3;
        break;
      case "silence":
        net.silent = new Set([pick(["status", "transactions", "masterchainInfo", "walletStates", "walletInformation", "info", "none"]), pick(["toncenter.com", "free.rpc.fastnear.com", "none", "none"])]);
        break;
      case "time":
        net.now += pick([1, 20, 60, 100, 220, 600]) * 1000;
        break;
      case "look":
        open.push(copy.wallet.refresh().catch(() => undefined));
        break;
      case "kill":
        copy.life.isOver = true;
        copies[which] = await fresh();
        break;
      case "finish":
        net.mine();
        if (random() < 0.5) net.settle();
        break;
      case "wait":
        for (let turn = Math.floor(random() * 60); turn > 0; turn -= 1) await tick();
    }
  }
  for (let turn = 0; turn < 300; turn += 1) await tick();
  // The dust settles: everything answers, and every signature is over.
  Object.assign(net, { submit: "accepted", tonSubmit: "accepted", isTonStuck: false, silent: new Set<string>() });
  net.mine();
  net.now += minutes(10);
  const last = await fresh();
  for (let round = 0; round < 3; round += 1) {
    await last.wallet.refresh();
    net.now += seconds(30);
  }
  return { net, account, moves: await last.wallet.activity(), ends };
}

/** What really ran, by the proof each move keeps. */
function hasRun(net: PretendNetwork, me: string, move: Move): number {
  const leg = move.legs[0]!;
  if (!leg.ton) return move.legs.filter((one) => net.usedNonces.has(one.nonce!)).length;
  const rows = (net as unknown as { tonRows: { account: string; row: never }[] }).tonRows.filter((one) => one.account === readTon(me)!.raw);
  return rows.filter(({ row }) => text(at(row, "in_msg", "message_content", "hash")) === leg.ton!.body && (row as { out_msgs: unknown[] }).out_msgs.length > 0).length;
}

/** 150 stories take 40 seconds. STORIES=600 FIRST=601 tells others. */
const stories = Number(process.env.STORIES ?? 150), first = Number(process.env.FIRST ?? 1);

describe("Sound: once", () => {
  it("over many random stories: each approval pays once at most, nothing runs off the books, and 'never left' is always true", async () => {
    let paid = 0, approvals = 0, dead = 0, killed = 0;
    for (let seed = first; seed < first + stories; seed += 1) {
      const { net, account, moves, ends } = await story(seed), ran = moves.map((move) => hasRun(net, account.ton.address, move));
      const total = net.submitted.length + net.tonPayments.length, went = ends.filter((one) => one.outcome === "went").length, died = ends.filter((one) => one.outcome === "died").length;
      expect(ran.every((times) => times <= 1), `seed ${seed}: one move ran twice`).toBe(true);
      expect(ran.reduce((sum, times) => sum + times, 0), `seed ${seed}: something ran that is not on record`).toBe(total);
      // What threw did not go. What went or was cut off went once at most.
      expect(total, `seed ${seed}: more payments than approvals`).toBeLessThanOrEqual(went + died);
      for (const [index, move] of moves.entries()) {
        if (stateOf(move) === "neverLeft") expect(ran[index], `seed ${seed}: 'never left', and it went`).toBe(0);
        if (stateOf(move) === "done") expect(ran[index], `seed ${seed}: 'done', and it never went`).toBe(1);
      }
      paid += total;
      approvals += ends.length;
      dead += moves.filter((move) => stateOf(move) === "neverLeft").length;
      killed += died;
    }
    process.stderr.write(`once: ${stories} stories from ${first}, ${approvals} approvals, ${killed} cut off, ${paid} payments, ${dead} proven dead\n`);
    expect(Math.min(paid, dead, killed)).toBeGreaterThan(stories / 10);
  }, 900_000);
});
