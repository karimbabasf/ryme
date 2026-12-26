import { isZero, toNumber } from "../amount";
import { minutes, type Moment, moment, realClock, seconds, since } from "../engine/clock";
import type { Activity, Coin, CoinId, Coming, Outage, WalletDoor, WalletProblem, WalletService, WalletSnapshot } from "../wallet";
import { AgentSeat } from "./agent/seat";
import { Approving } from "./approving";
import { amountOf, dollarsAndCents, fieldText, movedBy, valueOf, worth } from "./format";
import { glide, settled } from "./glide";
import { isDue, setDue } from "./guide/due";
import { t } from "./i18n";
import { PointsModel } from "./points/model";
import { problemOf } from "./problems";
import { pick, sight, succeeded, tap } from "./shell";
import { Store } from "./store";
import { flipped, SwapModel } from "./swap/model";
import { isOver, restOf, stand } from "./words";

export type Stage =
  | { at: "list" }
  | { at: "coin"; id: CoinId; shows: "chart" | "activity" }
  | { at: "swap"; picking: boolean };

export type Tab = "wallet" | "agent" | "activity" | "points";

/** What lies over the one page. */
export type Page =
  | { at: "send"; coin: CoinId | null }
  | { at: "receive"; coin: CoinId | null }
  /** One move, followed until it ends. */
  | { at: "move"; move: Activity }
  | { at: "settings" }
  /** The 12 words are read in there, and live only as long as the page is in sight. */
  | { at: "backup"; from: Page }
  | { at: "password" }
  /** What the agent may do, and what it remembers. */
  | { at: "agent" }
  | { at: "terms" }
  | { at: "language" };

/** What decides how many questions logging out takes. */
export interface Care {
  readonly isSaved: boolean;
  readonly wasUsed: boolean;
  /** What would still end in it. Only where the second question names the money. */
  readonly coming?: Coming;
}

export interface WalletState {
  /**
   * Null until the phone's storage has answered. `without`: past `leftBehind`, with the old key still in the phone. `older`: logged out, and
   * a key of an earlier login is still here.
   */
  door: WalletDoor["kind"] | "open" | "without" | "older" | null;
  /** Logged out a moment ago, and something with no key in it is still there. */
  isOwed: boolean;
  snapshot: WalletSnapshot | null;
  /** What Home shows. It holds still while another tab is in front, so a price under the agent or the activity draws nothing nobody sees. */
  home: WalletSnapshot | null;
  isStale: boolean;
  /** What NEAR Intents has closed right now. */
  outages: readonly Outage[];
  activity: Readonly<Record<CoinId, Activity[]>>;
  /** On its way, or ended and not seen yet. Home shows these above the coins. */
  moves: readonly Activity[];
  /** Everything that ever moved money here, newest first. Null until the first look. */
  history: Activity[] | null;
  tab: Tab;
  stage: Stage;
  page: Page | null;
  swap: SwapModel | null;
  isBackedUp: boolean;
  hasFace: boolean;
  /**
   * Whether this wallet is still in the phone: another copy of the app may have logged out while this one was put away. Null until the phone has
   * said so, false when it did not say. An address of the wallet is on the page with a true and with nothing else.
   */
  isHere: boolean | null;
  /** From Settings. Face ID waits for a tap then, or it would open again in front of the same face. */
  isLockedByHand: boolean;
  /** A field of the chat or the activity search has the keyboard. Only the bar under the pages reads it, so a keyboard draws neither the chat nor Home again. */
  isTyping: boolean;
  /** The guide through the app lies over it, or will once there is something to point at. */
  guide: boolean;
}

const nothing: WalletState = {
  door: null, isOwed: false, snapshot: null, home: null, isStale: false,
    outages: [], activity: {}, moves: [], history: null, tab: "wallet", stage: { at: "list" }, page: null, swap: null, isBackedUp: true, hasFace: false, isHere: true, isLockedByHand: false, isTyping: false, guide: false,
};

/** How long the app may be out of sight before it asks again who is looking. */
export const lockAfter = minutes(5);
/** How long a look at an empty wallet may take. One that takes longer is not sure to be empty. */
const lookFor = seconds(5);

export class WalletModel extends Store<WalletState> {
  /** By two clocks: one can be set back, the other stops while the phone sleeps. */
  private leftAt: Moment | null = null;
  /** The read under way. A log out forgets it, and then it lands nowhere. */
  private reading: { done: Promise<void> } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unwatch: (() => void) | null = null;
  private latest: readonly Activity[] = [];
  /** From one log out to the next. What was asked for in an earlier one is not this wallet's. */
  private stay = {};
  /** Who asked the phone last whether the wallet is still here. An older answer is about a moment that is over. */
  private asked: object | null = null;
  /** The look at the history that counts. An older one that comes late does not. */
  private looking: object | null = null;
  readonly service: WalletService;
  readonly agent = new AgentSeat();
  readonly points: PointsModel;

  constructor(service: WalletService) {
    super(nothing);
    this.service = service;
    this.points = new PointsModel(service);
    service.onLoggedOut = () => void this.makeSure();
  }

  /** `isOpen` is for the sample wallet: straight in, without the lock. */
  async open(isOpen = false, look = () => this.service.open()): Promise<void> {
    let door: WalletDoor["kind"];
    try {
      door = (await look()).kind;
    } catch {
      door = "unreadable";
    }
    if (isOpen && door === "locked") return this.enter();
    glide(() => this.set({ door, isOwed: false, ...this.keys() }));
    if (door === "locked") this.lookAgain();
  }

  /** Telegram asks, and hands over the key that an earlier login left in this phone. */
  bringBack(): Promise<void> {
    return this.open(false, () => this.service.bringBack());
  }
  /** It can't come back now, or it is somebody else's. What is left are 12 words or a new wallet, each after one more yes. */
  goWithout(isGoing = true): void {
    glide(() => this.set({ door: isGoing ? "without" : "leftBehind" }));
  }

  /** What is held and what moves. Also behind the lock, so that it is there the moment the wallet opens. */
  private lookAgain(): void {
    this.unwatch ??= this.service.moves((moves) => void this.take(moves));
    void this.refresh();
  }

  private keys() {
    return { isBackedUp: this.service.isBackedUp(), hasFace: this.service.hasFace() };
  }
  /** After a step that changes what the wallet knows about its own key. */
  noteKeys(): void {
    this.set(this.keys());
  }

  /** `isNew`: a wallet that was just made here or brought here. Its owner gets the guide. */
  enter(isNew = false): void {
    if (isNew) setDue(true);
    glide(() => this.set({ door: "open", stage: { at: "list" }, page: null, isHere: true, isLockedByHand: false, guide: isNew || isDue(), ...this.keys() }));
    this.lookAgain();
    void this.points.load().then(() => {
      this.points.noteOpening();
      // Only after a yes on the way in. See there.
      return this.points.sayHello();
    });
  }

  lock(): void {
    this.service.lock();
    this.dropSwap();
    clearTimeout(this.timer);
    glide(() => this.set({ door: "locked", tab: "wallet", stage: { at: "list" }, page: null, swap: null }));
  }

  /** At once and with no movement, so that nothing of the wallet shows while Settings would slide away. */
  lockNow(): void {
    this.service.lock();
    this.dropSwap();
    clearTimeout(this.timer);
    this.set({ door: "locked", tab: "wallet", stage: { at: "list" }, page: null, swap: null, isLockedByHand: true });
  }

  /** Once more, from Settings. */
  startGuide(): void {
    tap();
    this.dropSwap();
    glide(() => this.set({ guide: true, tab: "wallet", stage: { at: "list" }, page: null, swap: null }));
  }
  /** Seen to its end, or skipped. Home is as it was, or `page` lies over it. */
  endGuide(page: Page | null = null): void {
    setDue(false);
    tap();
    this.dropSwap();
    glide(() => this.set({ guide: false, stage: { at: "list" }, swap: null, page, ...this.keys() }));
  }

  async care(): Promise<Care> {
    const isSaved = this.service.isBackedUp(), wasUsed = !isSaved && (await this.wasUsed());
    if (isSaved || !wasUsed) return { isSaved, wasUsed };
    // Asked right now: the last balance knows nothing of an address from a second ago. What can't be read is no word that nothing comes.
    return { isSaved, wasUsed, coming: await this.service.coming().catch(() => ({ isMoving: false, isPayable: true })) };
  }
  /** What is on screen can say yes. Only a look at everything, right now, can say no. */
  private wasUsed(): Promise<boolean> {
    const { snapshot, isStale, moves } = this.state;
    const isEmpty = snapshot !== null && !isStale && held(snapshot).length === 0 && isZero(snapshot.waitingNear) && !snapshot.unlisted?.length && moves.length === 0;
    if (!isEmpty) return Promise.resolve(true);
    return Promise.race([this.service.wasUsed(), new Promise<boolean>((resolve) => setTimeout(() => resolve(true), lookFor))]);
  }

  /** Takes the wallet off this phone and goes to the door that is there then. What went wrong comes back, and then it is still here. */
  async logOut(password: string, signal?: AbortSignal): Promise<WalletProblem | null> {
    let door: WalletDoor;
    try {
      door = await this.service.logOut(password, signal);
    } catch (error) {
      return problemOf(error);
    }
    // It was logged out of in another copy of the app, and the next wallet is here already. That one has its own lock screen.
    if (door.kind === "locked") await this.openAnew();
    else this.forget({ door: door.kind === "leftBehind" ? "older" : door.kind, isOwed: door.kind === "empty" && door.isOwed === true });
    return null;
  }

  /** Nothing of a wallet that is not here any more stays, on screen or in here. */
  private forget(next: Partial<WalletState> = {}): void {
    this.unwatch?.();
    this.unwatch = this.reading = this.asked = this.looking = null;
    this.stay = {};
    this.latest = [];
    clearTimeout(this.timer);
    this.dropSwap();
    setDue(false);
    glide(() => this.set({ ...nothing, ...next }));
    this.points.forget();
    void this.agent.forget().catch(() => undefined);
  }
  private openAnew(): Promise<void> {
    this.forget();
    return this.open();
  }

  /** Asks the phone whether this wallet is still in it. If not, the phone says anew what there is. */
  async makeSure(): Promise<void> {
    const { door, isHere } = this.state;
    if (door !== "open" && door !== "locked") return;
    const mine = (this.asked = {});
    if (isHere === false) this.set({ isHere: null });
    const found = await this.service.isHere().catch(() => null);
    if (this.asked !== mine) return;
    if (found === false) return this.openAnew();
    this.set({ isHere: found ?? false });
  }

  /** The app went out of sight. A Face ID prompt over the app is not that. */
  left(): void {
    this.leftAt ??= moment(realClock);
    Approving.leave();
    this.unwatch?.();
    this.unwatch = this.asked = null;
    clearTimeout(this.timer);
    // Gone from the page before it is put away, so that it is not on it when the app comes back either.
    this.set({ isHere: null });
  }
  /** Money may have come while the app was away, and the next look is seconds off. */
  returned(): void {
    const { leftAt, state } = this;
    this.leftAt = null;
    if (state.door !== "open" && state.door !== "locked") return;
    // Whoever comes back is somebody new, so the face is asked by itself again.
    if (state.isLockedByHand) this.set({ isLockedByHand: false });
    if (state.door === "open" && leftAt && since(leftAt, realClock) >= lockAfter) this.lock();
    else if (state.door === "open") this.points.noteOpening();
    this.lookAgain();
    void this.makeSure();
  }

  /** The page of one move. Too little came: the address, and how much more, are on the page that showed it. */
  look(move: Activity): void {
    this.go(move.status.kind === "short" && move.what.kind === "received" ? { at: "receive", coin: move.what.coin } : { at: "move", move });
  }

  /** At once, as everywhere on iPhone. Two pages that fade show through each other. */
  turn(tab: Tab): void {
    const { state } = this;
    if (tab === state.tab) {
      // A second tap on the wallet closes the coin that is open.
      if (tab === "wallet" && state.stage.at !== "list") this.show({ at: "list" });
      return;
    }
    pick();
    this.set({ tab });
    this.catchUp();
  }

  /** The only way the page changes shape. */
  show(stage: Stage): void {
    const now = this.state;
    if (stage.at !== "swap") this.dropSwap();
    if (stage.at === "coin" && now.stage.at === "list") tap();
    glide(() => this.set({ stage, swap: stage.at === "swap" ? now.swap : null }));
    if (stage.at === "coin") void this.loadActivity(stage.id);
  }

  /**
   * With none of a coin to pay with, a swap is the way to get it: the biggest one held pays. From another tab no coin is named: the
   * biggest one pays, and with nothing to swap it is the way to get something.
   */
  startSwap(id?: CoinId): void {
    if (id === undefined) {
      const first = held(this.read).find((one) => one.isOffered);
      return first ? this.openSwap(new SwapModel(this, first)) : this.go({ at: "receive", coin: null });
    }
    const coin = this.coin(id);
    if (!coin) return;
    const payer = isZero(coin.balance) ? held(this.read).find((one) => one.isOffered && one.id !== id && !isZero(one.spendable)) : undefined;
    this.openSwap(payer ? new SwapModel(this, payer, id, id) : new SwapModel(this, coin));
  }
  /** The same two coins once more, also while the balance has not heard yet that the money is back. */
  swapAgain({ from, coin, opened, state }: SwapModel): void {
    const swap = new SwapModel(this, this.coin(from) ?? coin, state.to, opened);
    this.openSwap(swap);
    swap.startWith((state.tracked && restOf(state.tracked)) ?? state.pay);
  }
  /** What would come in goes out: the coins trade places, for about the same money, as far as there is of the other one. The slippage stays. */
  flipSwap(): void {
    const old = this.state.swap, to = this.flipsTo;
    if (!old || !to) return;
    pick();
    const pay = flipped(this.coin(old.from) ?? old.coin, to, old.state.pay, old.isReady ? old.state.quote : null);
    const next = new SwapModel(this, to, old.from);
    next.change({ slippage: old.state.slippage, ...(pay && !isZero(pay) ? { text: fieldText(pay), pay } : {}) });
    this.dropSwap();
    glide(() => this.set({ stage: { at: "swap", picking: false }, swap: next }));
  }
  get canFlipSwap(): boolean {
    return this.flipsTo !== null;
  }
  /** The coin to get, when it is held and both can be swapped. Never while an approval is under way or after it went: a flip calls off nothing that is signed. */
  private get flipsTo(): Coin | null {
    const swap = this.state.swap, to = swap?.state.to ? this.coin(swap.state.to) : undefined;
    if (!swap || !to || swap.approving.isHolding || swap.state.tracked) return null;
    return to.isOffered && !isZero(to.spendable) && this.coin(swap.from)?.isOffered ? to : null;
  }
  private openSwap(swap: SwapModel): void {
    this.dropSwap();
    tap();
    glide(() => this.set({ tab: "wallet", stage: { at: "swap", picking: false }, swap }));
  }

  /** From a swap, a send or a card that says to look there first. The newest move is its first line. */
  seeActivity(): void {
    tap();
    this.dropSwap();
    glide(() => this.set({ tab: "activity", page: null, swap: null, stage: this.state.stage.at === "swap" ? { at: "list" } : this.state.stage, ...this.keys() }));
  }

  go(page: Page | null): void {
    if (page) tap();
    glide(() => this.set({ page, ...this.keys() }));
  }

  private dropSwap(): void {
    this.state.swap?.close();
  }

  /** Home comes back as it would have been, and follows each new read only while it is in front. */
  override set(patch: Partial<WalletState>): void {
    const next = { ...this.state, ...patch };
    super.set(next.tab === "wallet" && next.home !== next.snapshot ? { ...patch, home: next.snapshot } : patch);
  }

  /** What was read last, also before this start. What moves has to have a name then too. */
  get read(): WalletSnapshot | null {
    return this.state.snapshot ?? this.service.lastSnapshot();
  }
  coin(id: CoinId): Coin | undefined {
    return this.read?.coins.find((coin) => coin.id === id);
  }
  readonly find = (id: CoinId) => this.coin(id);

  /** A read already on its way is the one to wait for: pull to refresh lets the list go back up when the new numbers are in. */
  refresh(): Promise<void> {
    if (this.reading) return this.reading.done;
    const mine: { done: Promise<void> } = { done: Promise.resolve() };
    this.reading = mine;
    mine.done = this.readNow(mine);
    return mine.done;
  }

  private async lookForOutages(): Promise<void> {
    const outages = await this.service.outages();
    if (JSON.stringify(outages) !== JSON.stringify(this.state.outages)) this.set({ outages });
  }

  private async readNow(mine: object): Promise<void> {
    clearTimeout(this.timer);
    void this.lookForOutages();
    const fresh = await this.service.snapshot().catch(() => null);
    await settled();
    if (this.reading !== mine) return;
    this.reading = null;
    this.settle(fresh ? { snapshot: fresh, isStale: false } : { snapshot: this.state.snapshot ?? this.service.lastSnapshot(), isStale: true });
    void this.loadHistory();
    this.catchUp();
    const { stage } = this.state;
    // A move on its way changes the list that is open.
    if (stage.at === "coin") void this.loadActivity(stage.id);
    clearTimeout(this.timer);
    if (this.state.door === "open" && !sight.state.isAway) {
      this.timer = setTimeout(() => void this.refresh(), this.state.isStale ? 5_000 : 15_000);
    }
  }

  /** The page with the coins is what somebody looks at right now. */
  private get isInSight(): boolean {
    const { door, tab, stage, page } = this.state;
    return door === "open" && tab === "wallet" && stage.at !== "swap" && !page && !sight.state.isAway;
  }

  /** While Home or Activity is in sight, the moves of the wallet's other devices come in too. The engine asks at most every 30 seconds. */
  private catchUp(): void {
    const { door, tab, page } = this.state;
    if (door !== "open" || page || sight.state.isAway || (tab !== "activity" && !this.isInSight)) return;
    void this.service.catchUp().then((isNew) => void (isNew && this.loadHistory()));
  }

  /** A first read, a lost network or a new order moves rows, so that glides. A new price only rolls its digits. */
  private settle(next: Pick<WalletState, "snapshot" | "isStale">): void {
    const { snapshot, isStale } = this.state;
    const order = (of: WalletSnapshot | null) => listed(of).map((coin) => coin.id).join();
    const moves = !snapshot || isStale !== next.isStale || order(snapshot) !== order(next.snapshot);
    if (this.isInSight && moves) glide(() => this.set(next));
    else this.set(next);
  }

  /** The engine's news about what moves. Cards come, change and go on Home. */
  private async take(moves: readonly Activity[]): Promise<void> {
    this.latest = moves;
    void this.loadHistory();
    await settled();
    // A newer list came while this one waited, and it was or will be shown.
    if (this.latest !== moves) return;
    const before = new Map(this.state.moves.map((move) => [move.id, move]));
    if (this.isInSight && moves.map(stand).join() !== this.state.moves.map(stand).join()) glide(() => this.set({ moves }));
    else this.set({ moves });
    const ended = moves.filter((move) => isOver(move) && before.has(move.id) && !isOver(before.get(move.id)!));
    if (this.isInSight && ended.some((move) => move.status.kind === "done")) succeeded();
    if (ended.length > 0) void this.refresh();
  }

  /** Its owner knows how it is, or does not want to see it now. Only something new to say brings it back. */
  saw(move: Activity): void {
    const moves = this.state.moves.filter((one) => one.id !== move.id);
    if (moves.length !== this.state.moves.length) {
      if (this.isInSight) glide(() => this.set({ moves }));
      else this.set({ moves });
    }
    void this.service.saw(move).catch(() => undefined);
  }

  private async loadHistory(): Promise<void> {
    const mine = (this.looking = {});
    const history = await this.service.history().catch(() => null);
    await settled();
    if (!history || this.looking !== mine) return;
    const { door, tab, page, history: before } = this.state, isSeen = door === "open" && tab === "activity" && !page && !sight.state.isAway;
    // The same moves read again are no change, and draw nothing.
    if (before && isSame(history, before)) return;
    if (isSeen && before && history.map(stand).join() !== before.map(stand).join()) glide(() => this.set({ history }));
    else this.set({ history });
    // What has just ended, the points server counts from here. Nobody waits for that.
    if (history.some((move) => isOver(move) && before?.some((one) => one.id === move.id && !isOver(one)))) void this.points.countMoves();
  }

  async loadActivity(coin: CoinId): Promise<void> {
    const { stay } = this;
    try {
      const found = await this.service.activity(coin);
      if (stay !== this.stay) return;
      const { stage } = this.state;
      const shown = stage.at === "coin" && stage.id === coin && stage.shows === "activity";
      const change = () => this.set({ activity: { ...this.state.activity, [coin]: found } });
      if (shown && this.state.activity[coin]?.length !== found.length) glide(change);
      else change();
    } catch {
      /* The list that is already there stays. */
    }
  }
}

/** Biggest first. */
export function held(snapshot: WalletSnapshot | null): Coin[] {
  return (snapshot?.coins ?? []).filter((coin) => !isZero(coin.balance)).sort((a, b) => (valueOf(b) ?? 0) - (valueOf(a) ?? 0));
}

/** Every coin to choose from: what you hold first. */
export function offered(snapshot: WalletSnapshot | null): Coin[] {
  const own = held(snapshot);
  return [...own, ...(snapshot?.coins ?? []).filter((coin) => isZero(coin.balance))].filter((coin) => coin.isOffered);
}

/** Always on the list, held or not, as on iPhone. GRAM is here because this app lives on TON. The pickers have every coin. */
const usual = ["BTC", "ETH", "SOL", "USDC", "USDT", "NEAR", "GRAM"];

/**
 * What is held, then a coin that is all on its way, because its activity is the one place that says where the money is, and the
 * one that is open. Then the usual ones: opening a coin you don't hold is the way to get it.
 */
export function listed(snapshot: WalletSnapshot | null, open: CoinId | null = null): Coin[] {
  if (!snapshot) return [];
  const others = snapshot.coins.filter((coin) => isZero(coin.balance)), moving = others.filter(({ id }) => snapshot.moving.has(id));
  const rest = usual.flatMap((symbol) => others.filter((coin) => coin.symbol === symbol && !moving.includes(coin)));
  const opened = others.filter((coin) => coin.id === open && !moving.includes(coin) && !rest.includes(coin));
  return [...held(snapshot), ...moving, ...opened, ...rest];
}

export interface Total {
  /** Null when nothing held has a price, because that is not the same as nothing. */
  value: number | null;
  /** In dollars since this time yesterday. Null when no price says. */
  change: number | null;
  unpriced: Coin[];
}

export function total(snapshot: WalletSnapshot): Total {
  const own = held(snapshot);
  const unpriced = own.filter((coin) => coin.price === null);
  if (own.length > 0 && unpriced.length === own.length) return { value: null, change: null, unpriced };
  let value = 0;
  let change: number | null = null;
  for (const coin of own) {
    if (coin.price === null) continue;
    value += valueOf(coin) ?? 0;
    if (coin.dayChange !== null) change = (change ?? 0) + movedBy(coin.price, coin.dayChange) * toNumber(coin.balance);
  }
  return { value, change, unpriced };
}

/**
 * What somebody without the 12 words loses: the money by its number, or by its name where nothing has a price. `isAll` is false when the number
 * leaves something out, be it without a price or without a name. Each `what` is said only after "You'd lose", so it is written for that place.
 */
export function loss(snapshot: WalletSnapshot | null): { what: string; isAll: boolean } {
  if (!snapshot) return { what: t("this wallet"), isAll: true };
  const own = held(snapshot), { value, unpriced } = total(snapshot), { waitingNear, unlisted = [] } = snapshot;
  const near = snapshot.coins.find((coin) => coin.symbol === "NEAR" && coin.isOffered), outside = isZero(waitingNear) ? 0 : near ? worth(near, waitingNear) : null;
  const dollars = (value ?? 0) + (outside ?? 0);
  if (dollars >= 0.01) return { what: dollarsAndCents(dollars), isAll: unpriced.length + unlisted.length === 0 && outside !== null };
  // Nobody knows what a coin without a price is worth, so that one is named before any dust.
  const first = unpriced[0] ?? own[0], isMore = own.length + unlisted.length > (first ? 1 : 0) || !isZero(waitingNear);
  if (!first) return { what: isMore ? t("this wallet and everything in it") : t("this wallet"), isAll: true };
  const amount = amountOf(first, first.balance);
  return { what: isMore ? t("this wallet, with your {amount} and everything else in it", { amount }) : t("your {amount}", { amount }), isAll: true };
}

/** Plain data the same all the way down: what was read again, with nothing new in it. */
function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return a.getTime() === (b as Date).getTime();
  // Anything else that keeps its insides out of sight is never taken for the same.
  if (Object.getPrototypeOf(a) !== Object.prototype && !Array.isArray(a)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => isSame((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
