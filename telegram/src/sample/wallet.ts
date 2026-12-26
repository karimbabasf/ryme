import { add, type Amount, amount, compare, floorTo, isZero, parseAmount, rescale, subtract, toNumber, zero } from "../amount";
import { type Activity, type ActivityStatus, type Approval, type Coin, type Deposit, type SendQuote, type SwapQuote, WalletError, type WalletProblem, type WalletService, type WalletSnapshot } from "../wallet";
import { addressOn, chart, coins as known, history, networksFor, of, paid, password as samplePassword, share, words } from "./data";
import { type PointsCase, samplePoints } from "./points";

export const states = [
  "full", "new", "locked", "key-gone", "left-behind", "unreadable", "unsupported", "empty", "loading", "offline", "offline-cold", "slow", "refused", "no-face",
  "moved", "expired", "checking", "refunded", "held", "never-left", "short", "arrived", "unpriced", "no-price", "costly", "still-checking", "last-may-have-gone", "spent",
  "two-payments", "gram", "not-backed-up", "big", "wait", "face-slow", "moves", "landed", "unlisted", "stuck", "owed", "older", "no-day-chart",
  "offline-empty", "coming", "stranger", "paused", "paused-ends", "paused-all", "silent",
] as const;
export type SampleState = (typeof states)[number];

const later = (seconds: number) => new Date(Date.now() + seconds * 1000);
/** A dollar amount as so many of a coin, cut off at its last decimal. */
const inCoin = (dollars: number, coin: Coin): Amount => {
  const places = Math.min(coin.decimals, 8);
  return floorTo(parseAmount(Math.max(0, dollars / coin.price!).toFixed(places + 2))!, places);
};

const newsOf = ({ kind }: ActivityStatus): string => (kind === "checking" || kind === "moving" ? "under way" : kind === "held" || kind === "short" ? kind : "over");

/** Moves from before the app was opened. */
function underWay(state: SampleState): Activity[] {
  const base = known.find((coin) => coin.id === "usdc")!.networks.find((network) => network.id === "base")!;
  const move = (id: string, what: Activity["what"], status: ActivityStatus, arrived: Amount | null = null): Activity => ({ id, what, date: later(-40), status, arrived, back: null });
  const swap = { kind: "swap", paid: of("250"), from: "usdc", got: of("0.0748"), to: "eth" } as const;
  if (state === "landed") return [move("m1", swap, { kind: "done" })];
  if (state === "coming") return [move("m1", { kind: "received", amount: null, coin: "usdt" }, { kind: "moving", reached: "confirmed" })];
  if (state !== "moves") return [];
  return [
    move("m1", swap, { kind: "moving", reached: "left" }),
    move("m2", { kind: "received", amount: null, coin: "sol" }, { kind: "moving", reached: "found" }),
    move("m3", { kind: "sent", amount: of("120"), coin: "usdc", to: "0x52908400098527886E0F7030069857D2E4169EE7", network: base }, { kind: "checking" }),
  ];
}

/** A pretend wallet for building and testing the screens. A normal build does not contain it. */
export function sampleWallet(state: SampleState, isFast: boolean, { isPaid = false, lasts = 30 } = {}, points: PointsCase = "full", isAsked = true): WalletService & { calls: string[] } {
  const calls: string[] = [];
  let password: string = samplePassword;
  let has = !["new", "key-gone", "left-behind"].includes(state);
  let backedUp = !["not-backed-up", "new", "stuck", "owed", "older", "moves", "empty", "offline-empty"].includes(state);
  let face = state !== "no-face" && state !== "new";
  let next = 100;
  let refusedOnce = false;
  const none = !has || ["empty", "offline-empty", "stranger"].includes(state);
  let past = none ? [] : [...underWay(state), ...(isPaid ? paid : []), ...history];
  let snapshotNow: WalletSnapshot | null = null;
  const tries = { wrong: 0 };
  /** What its owner has seen of each move. */
  const seen = new Map<string, string>();
  const tellers = new Set<(moves: Activity[]) => void>();
  const moving = new Set<string>(state === "coming" ? ["usdt"] : []);
  /** At the wallet's own NEAR address. While the first of it is brought in, more comes. */
  let waiting = state === "arrived" ? of("4.2") : zero;
  let coins: Coin[] = known.map((coin) => {
    const changed: Partial<Coin> = {};
    if (none) Object.assign(changed, { balance: zero, spendable: zero });
    if (state === "gram" && coin.id === "gram") Object.assign(changed, { balance: of("184.25"), spendable: of("184.2") });
    if (state === "unpriced" && coin.id === "sol") Object.assign(changed, { price: null, dayChange: null });
    if (state === "big" && coin.id === "btc") Object.assign(changed, { balance: of("41.06388123"), spendable: of("41.06388123") });
    if (state === "big" && coin.id === "shib") Object.assign(changed, { balance: of("125000000.123456789012345678"), spendable: of("125000000.123456789012345678") });
    return { ...coin, ...changed };
  });
  // Anybody can drop one in. It can only be swapped away.
  if (state === "stranger") coins = [{ ...coins[0]!, id: "nep141:junk.near", symbol: "JUNK", name: "JUNK on NEAR", networks: [], hasChart: false, balance: of("5"), spendable: of("5"), price: 1, dayChange: null, isOffered: false }, ...coins];
  const find = (id: string) => coins.find((coin) => coin.id === id)!;
  const fail = (problem: WalletProblem): never => {
    throw new WalletError(problem);
  };

  const opened = Date.now();
  /** `paused-ends` opens again after eight seconds. */
  const isPaused = () => state === "paused" || (state === "paused-ends" && Date.now() - opened < 8_000);

  const wait = (seconds: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        reject(new DOMException("Called off", "AbortError"));
      };
      if (signal?.aborted) return stop();
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", stop);
        resolve();
      }, isFast ? 30 : seconds * 1000 * (state === "slow" ? 6 : 1));
      signal?.addEventListener("abort", stop, { once: true });
    });

  const { forgetPoints, wasOpened, ...counter } = samplePoints(points, calls, wait, isAsked);

  async function check(approval: Approval, signal?: AbortSignal): Promise<void> {
    calls.push(`approval:${approval.kind}`);
    if (approval.kind === "face") {
      await wait(state === "face-slow" ? 60 : 0.9, signal).catch((error: unknown) => {
        calls.push("approval:aborted");
        throw error;
      });
      if (state === "refused" || state === "wait") fail({ kind: "faceRefused" });
      return;
    }
    await wait(0.4, signal);
    if (approval.password === password) return wasOpened();
    tries.wrong += 1;
    if (state === "wait" || tries.wrong >= 5) fail({ kind: "waitBeforeTrying", until: later(60) });
    fail({ kind: "wrongPassword" });
  }

  const inSight = () => past.filter(({ id, status }) => (seen.get(id) ?? (id.startsWith("a") ? "over" : null)) !== newsOf(status));
  const tell = () => tellers.forEach((teller) => teller(inSight()));
  const record = (what: Activity["what"], status: ActivityStatus = { kind: "checking" }, card?: string): Activity => {
    const activity: Activity = { id: `s${next++}`, what, date: new Date(), status, arrived: null, back: null, ...(card ? { card } : {}) };
    past = [activity, ...past];
    tell();
    return activity;
  };
  const update = (activity: Activity): Activity => {
    past = past.map((old) => (old.id === activity.id ? activity : old));
    tell();
    return activity;
  };
  const change = (id: string, by: Amount) => {
    coins = coins.map((coin) => (coin.id === id ? { ...coin, balance: add(coin.balance, by), spendable: add(coin.spendable, by) } : coin));
  };
  const minus = (a: Amount) => subtract(zero, a);

  function refuseOnce(): void {
    if (refusedOnce) return;
    refusedOnce = true;
    if (state === "moved") fail({ kind: "priceMoved" });
    if (state === "expired") fail({ kind: "quoteExpired" });
    if (state === "still-checking") fail({ kind: "stillChecking", until: later(180) });
    if (state === "last-may-have-gone") fail({ kind: "lastMayHaveGone" });
    if (state === "spent") fail({ kind: "notEnough", have: of("12") });
  }

  function ended(start: Activity): Activity {
    const paid = start.what.kind === "swap" ? start.what.paid : (start.what.amount ?? zero);
    switch (state) {
      case "refunded": return { ...start, status: { kind: "refunded" }, back: paid };
      case "never-left": return { ...start, status: { kind: "neverLeft" }, back: paid };
      case "held": return { ...start, status: { kind: "held", hasFailed: true } };
      default: return { ...start, status: { kind: "done" }, arrived: start.what.kind === "sent" ? share(start.what.amount, 998n, 1000n) : null };
    }
  }

  function settle(activity: Activity): void {
    update(activity);
    const { what, status } = activity;
    if (status.kind === "held") return;
    for (const id of what.kind === "swap" ? [what.from, what.to] : [what.coin]) moving.delete(id);
    if (status.kind !== "done") return;
    if (what.kind === "swap") {
      change(what.from, minus(what.paid));
      change(what.to, what.got);
    } else if (what.amount) change(what.coin, what.kind === "sent" ? minus(what.amount) : what.amount);
  }

  return {
    calls,
    async open() {
      await wait(0.05);
      if (state === "key-gone") return { kind: "keyGone" };
      if (state === "left-behind" && !has) return { kind: "leftBehind" };
      if (state === "unreadable" || state === "unsupported") return { kind: state };
      return { kind: has ? "locked" : "empty" };
    },
    async create(chosen) {
      await wait(0.7);
      if (/^(password|12345678|qwertyui)/i.test(chosen)) fail({ kind: "weakPassword" });
      password = chosen;
      has = true;
      face = state !== "no-face";
    },
    async bringBack() {
      await wait(0.7);
      has = true;
      coins = known;
      past = [...history];
      return { kind: "locked" };
    },
    async restore(typed, chosen, isOldLost) {
      await wait(0.8);
      if (state === "left-behind" && !isOldLost) fail({ kind: "oldWallet" });
      if (typed.join(" ") !== words.join(" ")) fail({ kind: has ? "otherWallet" : "wordsDoNotMatch" });
      face = state !== "no-face";
      password = chosen;
      has = true;
      backedUp = true;
      coins = known;
      past = [...history];
    },
    unlock: (approval) => check(approval),
    lock: () => void calls.push("lock"),
    async backupWords(typed) {
      await check({ kind: "password", password: typed });
      if (face) await check({ kind: "face" });
      return words;
    },
    async markBackedUp() {
      backedUp = true;
    },
    isBackedUp: () => backedUp,
    async changePassword(to, approval) {
      if (approval.kind === "face") fail({ kind: "faceRefused" });
      if (/^(password|12345678|qwertyui)/i.test(to)) fail({ kind: "weakPassword" });
      await check(approval);
      if (face) await check({ kind: "face" });
      password = to;
    },
    isHere: async () => true,
    async coming() {
      return { isMoving: past.some(({ what, status }) => what.kind !== "sent" && newsOf(status) !== "over"), isPayable: state === "not-backed-up" };
    },
    async wasUsed() {
      await wait(0.3);
      return past.length > 0 || coins.some(({ balance }) => !isZero(balance));
    },
    async checkWords(typed) {
      await wait(0.4);
      if (typed.join(" ") !== words.join(" ")) fail({ kind: "otherWallet" });
    },
    async checkPhrase(typed) {
      await wait(0.2);
      if (typed.join(" ") !== words.join(" ")) fail({ kind: "wordsDoNotMatch" });
    },
    async logOut(typed, signal) {
      await check({ kind: "password", password: typed }, signal);
      if (face) await check({ kind: "face" }, signal);
      calls.push("logOut");
      await wait(0.6);
      if (state === "stuck") fail({ kind: "keyTrouble" });
      [has, backedUp, face, past, snapshotNow] = [false, false, false, [], null];
      forgetPoints();
      coins = coins.map((coin) => ({ ...coin, balance: zero, spendable: zero }));
      return state === "older" ? { kind: "leftBehind" } : state === "owed" ? { kind: "empty", isOwed: true } : { kind: "empty" };
    },
    hasFace: () => face,
    async turnOnFace(typed) {
      await check({ kind: "password", password: typed });
      face = true;
    },
    lastSnapshot: () => (state === "offline" || state === "offline-empty" ? { coins, readAt: later(-18 * 60), waitingNear: zero, moving } : snapshotNow),
    async snapshot() {
      if (state === "loading") await new Promise(() => {});
      await wait(0.35);
      if (state.startsWith("offline")) fail({ kind: "offline" });
      // Prices breathe a little, so the digits roll.
      if (snapshotNow) coins = coins.map((coin) => (coin.price === null || coin.price === 1 ? coin : { ...coin, price: coin.price * (1 + Math.sin(Date.now() / 7_000 + coin.price) * 0.0004) }));
      snapshotNow = { coins, readAt: new Date(), waitingNear: waiting, moving: new Set(moving), ...(state === "unlisted" ? { unlisted: ["nep141:a.near", "nep141:b.near"] } : {}) };
      return snapshotNow;
    },
    async chart(id, range) {
      await wait(0.12);
      if (state.startsWith("offline") || (state === "no-day-chart" && range === "1D")) fail({ kind: "offline" });
      return chart(find(id), range);
    },
    async activity(id) {
      await wait(0.08);
      return past
        .filter(({ what }) => (what.kind === "swap" ? what.from === id || what.to === id : what.coin === id))
        .sort((a, b) => b.date.getTime() - a.date.getTime());
    },
    async history() {
      await wait(0.08);
      return [...past].sort((a, b) => b.date.getTime() - a.date.getTime());
    },
    async trail({ id, what, status }) {
      await wait(0.2);
      const at = (seed: string) => [...Array(44)].map((_, i) => "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk"[(seed.charCodeAt(i % seed.length) * (i + 7)) % 44]).join("");
      const near = networksFor("ryme.near")[0]!, isDone = status.kind === "done";
      return {
        marks: !isDone ? [] : [
          { step: "settled" as const, network: near, hash: at(`${id}near`) },
          ...(what.kind === "sent" && what.network.id !== "near" ? [{ step: "paidOut" as const, network: what.network, hash: `0x${at(`${id}out`)}` }] : []),
        ],
        references: [at(`${id}ref`)],
        network: what.kind === "sent" ? what.network : null,
        worth: isDone && what.kind !== "received" ? 903.22 : null,
        cost: isDone && what.kind !== "received" ? 1.84 : null,
      };
    },
    follow(start, onUpdate) {
      let isOver = false;
      void (async () => {
        const was = past.find((one) => one.id === start.id) ?? start;
        if (!["checking", "moving"].includes(was.status.kind)) return onUpdate(was);
        await wait(0.7);
        if (state === "checking" || isOver) return;
        onUpdate(update({ ...start, status: { kind: "moving", reached: "left" } }));
        await wait(2.6);
        const end = ended(start);
        settle(end);
        if (!isOver) onUpdate(end);
      })();
      return () => void (isOver = true);
    },
    moves(onChange) {
      tellers.add(onChange);
      onChange(inSight());
      return () => void tellers.delete(onChange);
    },
    async saw({ id, status }) {
      calls.push(`saw:${status.kind}`);
      seen.set(id, newsOf(status));
      tell();
    },
    async told({ status }) {
      calls.push(`told:${status.kind}`);
    },
    arrivals(deposit, onUpdate) {
      let isOver = false;
      void (async () => {
        if (state !== "arrived" && state !== "short") return;
        await wait(2.2);
        if (isOver) return;
        const least = deposit.minimum ?? of("1");
        const half = share(least, 1n, 4n);
        if (state === "short") {
          return onUpdate(record({ kind: "received", amount: half, coin: deposit.coin }, { kind: "short", missing: subtract(least, half), until: later(86_400) }));
        }
        const found = record({ kind: "received", amount: null, coin: deposit.coin }, { kind: "moving", reached: "found" });
        onUpdate(found);
        await wait(2.2);
        const sure = update({ ...found, status: { kind: "moving", reached: "confirmed" } });
        if (!isOver) onUpdate(sure);
        await wait(2.2);
        const done: Activity = { ...found, what: { kind: "received", amount: of("25"), coin: deposit.coin }, status: { kind: "done" } };
        settle(done);
        if (!isOver) onUpdate(done);
      })();
      return () => void (isOver = true);
    },
    // The sample is one device, and has no book of moves to share.
    async catchUp() {
      return false;
    },
    outages: async () => (state === "paused-all" ? [{ of: "all", way: "both", since: Date.now() - 9e6 }] : isPaused() ? [{ of: { id: "ton", name: "TON" }, way: "both", since: Date.now() - 9e6 }] : []),

    async swapQuote(request, signal): Promise<SwapQuote> {
      await wait(0.35, signal);
      if (state === "no-price") fail({ kind: "noPrice" });
      if (state === "silent") fail({ kind: "silent", service: "NEAR Intents" });
      if (state === "paused-all") fail({ kind: "paused", network: null });
      if (isPaused() && [request.from, request.to].includes("gram")) fail({ kind: "paused", network: "TON", coin: "GRAM" });
      if (state === "costly") fail({ kind: "tooCostly", share: 0.041 });
      const [from, to] = [find(request.from), find(request.to)];
      if (from.price === null || to.price === null) return fail({ kind: "noPrice" });
      const dollars = toNumber(request.pay) * from.price;
      if (dollars < 2) fail({ kind: "belowMinimum", minimum: floorTo(inCoin(2.02, from), 6) });
      if (compare(request.pay, from.spendable) > 0) fail({ kind: "notEnough", have: from.spendable });
      // GRAM goes over its own chain and pays Ryme nothing.
      const ours = request.from === "gram" || request.to === "gram" ? 0 : 0.0025, fee = 0.003 + ours;
      const get = inCoin(dollars * (refusedOnce ? 0.9972 : 1) * (1 - fee), to);
      calls.push(`quote:${next}`);
      return { id: `q${next++}`, request, get, minimum: floorTo(share(get, BigInt(Math.round((1 - request.slippage) * 1000)), 1000n), get.scale), fee: dollars * fee, share: dollars * ours, shareRate: ours, expiresAt: later(lasts) };
    },
    async swap(quote, approval, signal, onGone) {
      await check(approval, signal);
      refuseOnce();
      onGone?.();
      const { request } = quote;
      calls.push(`swap:${quote.id}`);
      moving.add(request.from);
      return record({ kind: "swap", paid: request.pay, from: request.from, got: quote.get, to: request.to }, undefined, quote.card);
    },
    networksFor,
    ownAddresses: () => (state === "new" ? [] : [addressOn("near"), addressOn("ton")]),
    async sendQuote(request, signal): Promise<SendQuote> {
      await wait(0.35, signal);
      if (state === "costly") fail({ kind: "tooCostly", share: 0.041 });
      const coin = find(request.coin);
      if (coin.price === null) return fail({ kind: "noPrice" });
      if (request.address === addressOn("near") || request.address === addressOn("ton")) fail({ kind: "ownAddress" });
      if (toNumber(request.amount) * coin.price < 1) fail({ kind: "belowMinimum", minimum: inCoin(1.01, coin) });
      if (compare(request.amount, coin.balance) > 0) fail({ kind: "notEnough", have: coin.balance });
      if (compare(request.amount, coin.spendable) > 0) fail({ kind: "needsFee", keep: subtract(coin.balance, coin.spendable) });
      const isGram = coin.id === "gram";
      const fee = isGram ? of("0.006") : inCoin(0.42, coin);
      const arrives = isGram ? request.amount : subtract(request.amount, fee);
      return { id: `q${next++}`, request, fee, arrives, minimum: isGram ? arrives : floorTo(share(arrives, 995n, 1000n), 8), payments: state === "two-payments" ? 2 : 1, expiresAt: later(lasts) };
    },
    async send(quote, approval, signal, onGone) {
      await check(approval, signal);
      refuseOnce();
      onGone?.();
      const { request } = quote;
      calls.push(`send:${quote.id}`);
      moving.add(request.coin);
      return record({ kind: "sent", amount: request.amount, coin: request.coin, to: request.address, network: request.network }, undefined, quote.card);
    },
    async deposit(id, network, signal): Promise<Deposit> {
      await wait(0.4, signal);
      const base = { coin: id, network, address: addressOn(network.id), memo: null, minimum: null, came: null };
      if (network.id === "near" || network.id === "ton") {
        return { ...base, minimum: network.id === "near" ? of("0.17") : null, life: { kind: "permanent", waiting: network.id === "near" ? waiting : zero } };
      }
      const coin = find(id);
      return { ...base, memo: network.id === "xrp" || network.id === "stellar" ? "3094418762" : null, minimum: inCoin(2, { ...coin, price: coin.price ?? 1 }), life: { kind: "once", until: later(86_400) } };
    },
    async bringIn(deposit, approval, signal) {
      await check(approval, signal);
      const all = deposit.life.kind === "permanent" ? deposit.life.waiting : zero;
      if (isZero(all)) fail({ kind: "notEnough", have: zero });
      calls.push("bringIn");
      waiting = of("1.5");
      return record({ kind: "received", amount: rescale(all, 24) ?? amount(all.units, all.scale), coin: deposit.coin });
    },
    ...counter,
  };
}
