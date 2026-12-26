import { type Amount, amount, zero } from "../amount";
import type { Phone } from "../telegram/phone";
import {
  type Activity,
  type Approval,
  type ChartRange,
  type CoinId,
  type Coming,
  type Deposit,
  type Network,
  type Outage,
  type PointsAsk,
  PointsError,
  type PointsState,
  type PricePoint,
  type SendQuote,
  type SendRequest,
  type SwapQuote,
  type SwapRequest,
  type Trail,
  type WalletDoor,
  WalletError,
  type WalletService,
  type WalletSnapshot,
} from "../wallet";
import { isOpen, type Move, newsIn, stateOf, type Wish } from "./activity";
import type { BookSync } from "./book";
import { hasHoles } from "./balances";
import { type Clock, days, hours, minutes, type Moment, moment, seconds, since } from "./clock";
import { coin as coinNamed } from "./coins";
import { called, type Http } from "./http";
import { at, type Json, list, stableText, text, tryParse } from "./json";
import { isNetwork, networksOf } from "./networks";
import { costOf, feeOf, type Offer, shareOf } from "./offer";
import { Opens } from "./opens";
import { askOutages } from "./outages";
import type { PointsServer, Told } from "./points";
import { shortPlace, showError, showMove, showNetwork, showSheet, spoken, touches } from "./show";
import { cleanComment, type Goal } from "./spend";
import type { MoveStore } from "./store";
import { type Account, pointsName, toldName, type Unlock, VaultError } from "./vault";
import { isSame, type Wallet } from "./wallet";

/** How long a price stays on screen before it is asked again. */
const priceLife = seconds(30);
/** How long a quote can still be approved. The approval holds it to what was on screen, however old that is. */
const quoteLife = minutes(10);
/** How often Home asks while money is on its way, and while none is. */
const liveTurn = seconds(4), quietTurn = seconds(15);
/**
 * Addresses nobody has paid yet. There can be many, and each stays open for days. Somebody who was just shown one is
 * waiting for money at it, so a fresh one is asked about more often.
 */
const unpaidTurn = minutes(1), freshTurn = seconds(10), freshFor = hours(3);

type Shown = Pick<SwapQuote, "id" | "request" | "minimum" | "card" | "instead"> | Pick<SendQuote, "id" | "request" | "minimum" | "card" | "instead">;

export interface ServiceParts {
  readonly phone: Phone;
  readonly wallet: Wallet;
  readonly store: MoveStore;
  readonly clock: Clock;
  /** Gets the TON library on its way, so that it is there when GRAM leaves. */
  readonly warmUp: () => void;
  readonly http: Http;
  /** Ryme's own server, ".../functions/v1". Null where there is none, and then nothing is ever sent. */
  readonly server: string | null;
  /** What Telegram signed about who is asking. */
  readonly who: () => string | null;
}

/** The engine behind the screens. It turns the words and numbers of one side into the other's. */
export class LiveWallet implements WalletService {
  private readonly parts: ServiceParts;
  private isFaceOn = false;
  private shown: WalletSnapshot | null = null;
  private waitingNear: Amount = amount(0n, 24);
  /** What each quote on screen was made from. */
  private readonly offers = new Map<string, { offer: Offer; shown: Shown }>();
  /** One approval per quote. A second tap gets the first one's answer. */
  private readonly approvals = new Map<string, { move: Promise<Move>; stop: AbortController }>();
  private bringing: { move: Promise<Move>; stop: AbortController } | null = null;
  private catchingUp: Promise<void> | null = null;
  private askedUnpaid: Moment | null = null;
  private askedFresh: Moment | null = null;
  /** Moves somebody follows. They are asked about there, so nobody else has to. */
  private readonly followed = new Map<string, number>();
  /** Everybody who shows `moves`. */
  private readonly tellers = new Set<() => Promise<void>>();
  /** From one log out to the next. What was asked for in an earlier one comes too late. */
  private stay = {};
  private counter: PointsServer | null = null;
  /** How often points were turned off. An answer from before the last time sets no reminder. */
  private noes = 0;
  /** The open wallet's book of moves, which its other devices read and write too (book.ts). Loaded the first time it is asked for. */
  private book: Promise<BookSync> | null = null;
  private readonly opens: Opens;
  private closed: { found: readonly Outage[]; asked: Moment; read: Moment } | null = null;
  onLoggedOut?: () => void;

  constructor(parts: ServiceParts) {
    this.parts = parts;
    this.opens = new Opens({ url: parts.server, http: parts.http, clock: parts.clock, notes: parts.phone.notes });
  }

  // The key

  async open(): Promise<WalletDoor> {
    const { phone, wallet, store } = this.parts;
    if (!phone.secrets) return { kind: "unsupported" };
    // Whoever was here before, the phone says anew who is. Nothing of an earlier wallet goes on beside it.
    this.lock();
    this.forget();
    try {
      const state = await wallet.vault.state();
      if (state.kind !== "ready") {
        // No wallet is here to remind anybody of, also when a log out could not say so.
        this.parts.phone.messages.backUp(false);
        this.parts.phone.messages.pointsFullAt(null);
        return state;
      }
      if (!state.isMarked) {
        // The loss first. The other way round, a stop in between would forget it and leave the mark that says all is well.
        await store.noteLoss();
        await wallet.vault.mark(state.account.id);
      }
      await this.use(state.account);
      const sheet = wallet.lastBalances();
      this.shown = sheet && showSheet(sheet, this.waitingNear, await store.all(state.account.id).catch(() => []));
      return { kind: "locked" };
    } catch {
      return { kind: "unreadable" };
    }
  }

  async bringBack(): Promise<WalletDoor> {
    // Whatever went wrong, opening again says what there is.
    await this.parts.wallet.vault.bringBack().catch(() => undefined);
    return this.open();
  }

  private async use(account: Account, isNew = false, isTyped = false): Promise<void> {
    await this.parts.wallet.use(account, isNew);
    this.isFaceOn = account.usesFace && (await this.parts.phone.face.isKept().catch(() => false));
    void this.catchUp(true);
    this.parts.phone.messages.backUp(!this.isBackedUp(), isTyped);
  }

  create(password: string, isOldLost?: boolean): Promise<void> {
    return this.asking(async () => this.use(await this.parts.wallet.vault.create(password, isOldLost), true));
  }

  restore(words: string[], password: string, isOldLost?: boolean): Promise<void> {
    return this.asking(async () => {
      await this.use(await this.parts.wallet.vault.restore(words, password, isOldLost), false, true);
      this.shown = null;
    });
  }

  unlock(approval: Approval): Promise<void> {
    return this.asking(() => this.opening(approval, "Open your wallet", (unlock) => this.parts.wallet.vault.check(this.id, unlock)));
  }

  /** Whose wallet this copy of the app shows. Everything that is asked of the vault is for that one, and the vault refuses where it holds another. */
  private get id(): string {
    return this.parts.wallet.account.id;
  }

  async isHere(): Promise<boolean> {
    try {
      return await this.parts.wallet.vault.isHere(this.id);
    } catch (error) {
      // Not through `asking`: that one has whoever shows the wallet ask exactly this.
      throw showError(error, zero);
    }
  }

  /** Calls off every approval that is still waiting. One that was signed and written down goes on and shows in its coin. */
  lock(): void {
    this.offers.clear();
    for (const { stop } of this.approvals.values()) stop.abort();
    this.bringing?.stop.abort();
  }

  backupWords(password: string): Promise<string[]> {
    return this.asking(async () => this.parts.wallet.vault.words(this.id, password));
  }

  markBackedUp(): Promise<void> {
    return this.asking(async () => {
      await this.parts.wallet.vault.markBackedUp(this.id);
      this.parts.phone.messages.backUp(false);
    });
  }

  isBackedUp(): boolean {
    return this.parts.wallet.isBackedUp;
  }

  changePassword(to: string, approval: Approval): Promise<void> {
    return this.asking(async () => {
      // A password chosen with a face would show the 12 words to that face one step later.
      if (approval.kind === "face") throw new WalletError({ kind: "faceRefused" });
      await this.parts.wallet.vault.setPassword(this.id, to, approval.password);
    });
  }

  hasFace(): boolean {
    return this.isFaceOn;
  }

  wasUsed(): Promise<boolean> {
    return this.parts.wallet.isUntouched().then((isUntouched) => !isUntouched, () => true);
  }

  coming(): Promise<Coming> {
    return this.asking(async () => {
      // What was sent goes on without this wallet. Everything else ends in it.
      const open = (await this.parts.wallet.activity()).filter((move) => move.kind !== "send" && isOpen(move, this.parts.clock.now()));
      const isSeen = (move: Move) => newsIn(stateOf(move)) !== null;
      return { isMoving: open.some(isSeen), isPayable: open.some((move) => !isSeen(move)) };
    });
  }

  checkWords(words: string[]): Promise<void> {
    return this.asking(async () => this.parts.wallet.vault.checkWords(this.id, words));
  }

  checkPhrase(words: string[]): Promise<void> {
    return this.asking(() => this.parts.wallet.vault.checkPhrase(words));
  }

  logOut(password: string, signal?: AbortSignal): Promise<WalletDoor> {
    return this.asking(async () => {
      const { vault } = this.parts.wallet, { id } = this;
      let isGoing = false;
      // What waits for a face or a price is not signed any more. What was signed goes on, and is on record under this wallet's account.
      this.lock();
      const go = () => {
        isGoing = true;
        this.lock();
        this.forget();
      };
      const isAll = await vault.erase(id, password, signal, go).catch((error: unknown) => {
        if (isGoing) return false;
        // One that was logged out of in another copy of the app has nothing left here to see to, and no lock to pass.
        if (!isNotHere(error)) throw error;
        go();
        return true;
      });
      // Whatever came of it, the phone is looked at again, as the next start will. That is what is told.
      const door = await this.open();
      if (door.kind === "locked" && this.id === id) throw new WalletError({ kind: "keyTrouble" });
      return door.kind === "empty" && !isAll ? { kind: "empty", isOwed: true } : door;
    });
  }

  private forget(): void {
    this.stay = {};
    void this.book?.then((book) => book.stop(), () => undefined);
    this.shown = this.bringing = this.catchingUp = this.counter = this.book = null;
    this.waitingNear = amount(0n, 24);
    this.isFaceOn = false;
    this.parts.wallet.leave();
  }

  turnOnFace(password: string): Promise<void> {
    return this.asking(async () => {
      await this.parts.wallet.vault.enrolFace(this.id, password);
      this.isFaceOn = true;
    });
  }

  // What is held

  lastSnapshot(): WalletSnapshot | null {
    return this.shown;
  }

  snapshot(): Promise<WalletSnapshot> {
    return this.asking(async () => {
      const { wallet, warmUp } = this.parts, { stay } = this;
      void this.keepUp();
      // A balance that still grows is what would keep somebody from noticing that the key behind it is gone.
      const isHere = wallet.vault.isHere(this.id).catch(() => null);
      const [sheet, waiting] = await Promise.all([wallet.balances(), wallet.waitingNear().catch(() => null)]), moves = await wallet.activity().catch(() => []);
      if ((await isHere) === false) throw new VaultError({ kind: "noWallet" });
      // Half a read would count a coin with no price as nothing.
      if ((hasHoles(sheet) && this.shown) || stay !== this.stay) throw new WalletError({ kind: "offline" });
      if (waiting) this.waitingNear = waiting;
      this.shown = showSheet(sheet, this.waitingNear, moves);
      warmUp();
      return this.shown;
    });
  }

  chart(coin: CoinId, range: ChartRange): Promise<PricePoint[]> {
    return this.asking(async () => {
      const entry = coinNamed(coin);
      if (!entry) throw new WalletError({ kind: "noPrice" });
      return (await this.parts.wallet.chart(entry, range)).map(({ time, price }) => ({ date: new Date(time), price }));
    });
  }

  async activity(coin: CoinId): Promise<Activity[]> {
    return (await this.history()).filter((one) => touches(one, coin));
  }

  history(): Promise<Activity[]> {
    return this.asking(async () =>
      (await this.parts.wallet.activity())
        .map(showMove)
        .filter((one) => one !== null)
        .sort((a, b) => b.date.getTime() - a.date.getTime()),
    );
  }

  trail(activity: Activity): Promise<Trail | null> {
    return this.asking(async () => {
      const trail = await this.parts.wallet.trail(activity.id);
      return trail && { ...trail, marks: trail.marks.map((mark) => ({ ...mark, network: showNetwork(mark.network) })), network: trail.network && showNetwork(trail.network) };
    });
  }

  follow(activity: Activity, onUpdate: (next: Activity) => void): () => void {
    return this.watch((move) => move.id === activity.id, onUpdate);
  }

  arrivals(deposit: Deposit, onUpdate: (next: Activity) => void): () => void {
    return this.watch((move) => move.kind === "deposit" && move.legs[0]!.address === deposit.address && stateOf(move) !== "expired", onUpdate);
  }

  private watch(isIt: (move: Move) => boolean, onUpdate: (next: Activity) => void): () => void {
    let stop = () => {}, isWanted = true;
    void (async () => {
      const move = (await this.parts.wallet.activity().catch(() => [])).find(isIt);
      if (!move || !isWanted) return;
      const unfollow = this.parts.wallet.follow(move, (next) => {
        const shown = showMove(next);
        if (shown) onUpdate(shown);
        void this.tell();
      });
      this.followed.set(move.id, (this.followed.get(move.id) ?? 0) + 1);
      stop = () => {
        unfollow();
        const left = this.followed.get(move.id)! - 1;
        if (left > 0) this.followed.set(move.id, left);
        else this.followed.delete(move.id);
      };
    })();
    return () => {
      isWanted = false;
      stop();
      stop = () => {};
    };
  }

  moves(onChange: (moves: Activity[]) => void): () => void {
    const { wallet, clock } = this.parts;
    let isWanted = true, last = null as Move[] | null;
    /** Moves of other devices that were open while somebody looked here. */
    const watched = new Set<string>();
    const tell = async () => {
      const found = (await wallet.activity()).filter((move) => {
        const news = newsIn(stateOf(move));
        if (news === null || news === move.seen) return false;
        // Whoever made it on another device saw there how it went, and the iPhone app never writes down that they did. Without this every
        // move of the iPhone would stand on Home until somebody swiped it away.
        if (move.elsewhere && news !== "over") watched.add(move.id);
        return !move.elsewhere || watched.has(move.id);
      });
      if (!isWanted || (last && isSame(found, last))) return;
      last = found;
      onChange(found.map((move) => showMove(move)!).sort((a, b) => b.date.getTime() - a.date.getTime()));
    };
    this.tellers.add(tell);
    void (async () => {
      // What this phone knows is shown before anybody is asked: there may be no network.
      while (isWanted) {
        await tell().catch(() => undefined);
        await this.keepUp();
        await tell().catch(() => undefined);
        if (isWanted) await clock.pause(last?.some((move) => newsIn(stateOf(move)) === "underWay") ? liveTurn : quietTurn);
      }
    })();
    return () => {
      isWanted = false;
      this.tellers.delete(tell);
    };
  }

  saw(activity: Activity): Promise<void> {
    return this.asking(async () => {
      const { kind } = activity.status;
      // Only what was on screen has been seen. It may have moved on since.
      const news = newsIn(kind === "refunded" ? "returned" : kind);
      if (news === null) return;
      await this.parts.store.change(activity.id, (move) => {
        move.seen = news;
        // Its owner knows how it went, so there is nothing left to warn about.
        if (news === "over") delete move.isUntold;
      });
      await this.tell();
    });
  }

  told(activity: Activity): Promise<void> {
    return this.asking(async () => {
      if (activity.status.kind !== "checking") await this.parts.store.change(activity.id, (move) => void delete move.isUntold);
    });
  }

  private tell(): Promise<unknown> {
    return Promise.allSettled([...this.tellers].map((tell) => tell()));
  }

  /** Asks what became of everything still open, beside the balance and never in its way. One round at a time. */
  private keepUp(): Promise<void> {
    if (this.catchingUp) return this.catchingUp;
    const { wallet, clock } = this.parts, isDue = (last: Moment | null, turn: number) => last === null || since(last, clock) >= turn;
    const asksUnpaid = isDue(this.askedUnpaid, unpaidTurn), asksFresh = isDue(this.askedFresh, freshTurn), now = clock.now();
    if (asksUnpaid) this.askedUnpaid = moment(clock);
    if (asksFresh) this.askedFresh = moment(clock);
    const isAsked = (move: Move) => {
      if (this.followed.has(move.id)) return false;
      if (newsIn(stateOf(move)) !== null) return true;
      return asksUnpaid || (asksFresh && now - move.date < freshFor);
    };
    this.catchingUp = wallet
      .refresh(isAsked)
      .then(() => undefined, () => undefined)
      .finally(() => (this.catchingUp = null));
    return this.catchingUp;
  }

  /** Asked twice a minute at most. After no answer the last one stands for a few minutes, and then nothing is said. */
  async outages(): Promise<readonly Outage[]> {
    const { http, clock } = this.parts, last = this.closed;
    if (last && since(last.asked, clock) < seconds(30)) return last.found;
    const found = await askOutages(http), isOld = !last || since(last.read, clock) > minutes(5), now = moment(clock);
    this.closed = found ? { found, asked: now, read: now } : { found: isOld ? [] : last.found, asked: now, read: last?.read ?? now };
    return this.closed.found;
  }

  // Moving money

  swapQuote(request: SwapRequest, signal?: AbortSignal): Promise<SwapQuote> {
    return this.asking(async () => {
      const into = coinNamed(request.to);
      if (!into) throw new WalletError({ kind: "noPrice" });
      const offer = await this.estimate(request.from, request.pay, { kind: "swap", into }, Math.round(request.slippage * 10_000), signal), ours = shareOf(offer);
      return this.keep(offer, {
        id: offer.id,
        request: { from: request.from, to: request.to, pay: offer.pays.amount, slippage: request.slippage },
        get: offer.gets.amount,
        minimum: offer.atLeast,
        fee: costOf(offer),
        share: ours?.share ?? null,
        shareRate: ours?.rate ?? null,
        expiresAt: this.in(priceLife),
      });
    }, request.from);
  }

  swap(quote: SwapQuote, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity> {
    return this.asking(() => this.approve(quote, approval, ({ pays, gets }) => `Swap ${spoken(pays)} into ${gets.symbol}`, signal, onGone), quote.request.from);
  }

  networksFor(address: string): Network[] {
    return networksOf(address).map((id) => showNetwork(id));
  }

  sendQuote(request: SendRequest, signal?: AbortSignal): Promise<SendQuote> {
    return this.asking(async () => {
      const { id } = request.network, comment = cleanComment(request.comment);
      if (!isNetwork(id)) throw new WalletError({ kind: "cannotSendThere" });
      const offer = await this.estimate(request.coin, request.amount, { kind: "send", to: request.address, network: id, comment }, 50, signal);
      return this.keep(offer, {
        id: offer.id,
        request: {
          coin: request.coin,
          network: request.network,
          address: offer.payment?.to ?? offer.legs[0]!.quote.request.recipient,
          amount: offer.pays.amount,
          ...(comment === "" ? {} : { comment }),
        },
        fee: feeOf(offer),
        arrives: offer.gets.amount,
        minimum: offer.atLeast,
        payments: offer.payment ? 1 : offer.legs.length,
        expiresAt: this.in(priceLife),
      });
    }, request.coin);
  }

  send(quote: SendQuote, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity> {
    return this.asking(() => this.approve(quote, approval, ({ pays }) => `Send ${spoken(pays)} to ${shortPlace(quote.request.address)}`, signal, onGone), quote.request.coin);
  }

  private estimate(from: CoinId, typed: Amount, goal: Goal, slippage: number, signal?: AbortSignal): Promise<Offer> {
    const held = this.shown?.coins.find((coin) => coin.id === from);
    if (!held) throw new WalletError({ kind: "notEnough", have: zero });
    return this.parts.wallet.estimate({ from, amount: typed, goal, slippage }, signal);
  }

  private keep<T extends Shown>(offer: Offer, shown: T): T {
    for (const [id, { offer: old }] of this.offers) if (since(old.made, this.parts.clock) > quoteLife) this.offers.delete(id);
    this.offers.set(offer.id, { offer, shown });
    return shown;
  }

  private async approve(quote: Shown, approval: Approval, reason: (offer: Offer) => string, signal?: AbortSignal, onGone?: () => void): Promise<Activity> {
    let first = this.approvals.get(quote.id);
    if (!first) {
      const kept = this.offers.get(quote.id);
      // What is approved is the quote as it was given out, to the last field.
      const isIt = kept && isSame(kept.shown.request, quote.request) && isSame(kept.shown.minimum, quote.minimum);
      if (!isIt || since(kept.offer.made, this.parts.clock) > quoteLife) throw new WalletError({ kind: "quoteExpired" });
      const { offer } = kept, stop = new AbortController(), { card, instead = [] } = quote, wish: Wish | null = card === undefined ? null : { card, instead };
      const move = this.opening(approval, reason(offer), async (unlock) => {
        return this.parts.wallet.approve(offer, unlock, stop.signal, this.gone(onGone), wish, this.looking());
      });
      first = { move, stop };
      this.approvals.set(quote.id, first);
      // Nothing was sent, so the same quote may be approved again.
      move.catch(() => this.approvals.delete(quote.id));
    }
    // Whoever gives up on this call gives up on the approval. The engine stops listening once the move is written down.
    const move = await heeding(signal, first.stop, first.move);
    void this.tell();
    return shownOf(move);
  }

  /** Home shows it from here on, whoever waits for the answer. */
  private gone = (onGone?: () => void) => (): void => {
    void this.tell();
    onGone?.();
  };

  // Receiving

  deposit(coin: CoinId, network: Network, signal?: AbortSignal): Promise<Deposit> {
    return this.asking(async () => {
      const entry = coinNamed(coin);
      if (!entry || !isNetwork(network.id)) throw new WalletError({ kind: "cannotSendThere" });
      const { wallet } = this.parts, found = await wallet.receive(entry, network.id, signal);
      const life: Deposit["life"] =
        found.expires !== null
          ? { kind: "once", until: new Date(found.expires) }
          : { kind: "permanent", waiting: found.waiting ?? amount(0n, entry.assets[0]!.decimals) };
      called(signal);
      // Its own address has no end and no move on record, so the bot hears of it when it is shown.
      if (life.kind === "permanent") this.parts.phone.messages.want({ kind: network.id === "ton" ? "gramIn" : "nearIn", address: found.address });
      return { coin, network, address: found.address, memo: found.memo, minimum: found.minimum, came: found.came, life };
    });
  }

  bringIn(_deposit: Deposit, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity> {
    return this.asking(async () => {
      const { wallet, clock } = this.parts;
      if (!this.bringing) {
        const stop = new AbortController();
        const move = this.opening(approval, "Bring your NEAR into your balance", async (unlock) => {
          await this.looking()();
          return wallet.bringInNear(unlock, stop.signal, this.gone(onGone));
        });
        const mine = (this.bringing = { move, stop });
        move.catch(() => undefined).finally(() => this.bringing === mine && (this.bringing = null));
      }
      try {
        const move = await heeding(signal, this.bringing.stop, this.bringing.move);
        void this.tell();
        return shownOf(move);
      } catch (error) {
        // One is under way from before, so this shows how that one is doing.
        const open = (await wallet.activity().catch(() => [])).find((one) => one.kind === "nearDeposit" && isOpen(one, clock.now()));
        const problem = showError(error, zero);
        if (open && problem instanceof WalletError && problem.problem.kind === "alreadySent") return shownOf(open);
        throw error;
      }
    });
  }

  // The book of moves

  async catchUp(isDue?: boolean): Promise<boolean> {
    const isNew = await this.shelf().then((book) => book.catchUp(isDue), () => false);
    if (isNew) void this.tell();
    return isNew;
  }

  /**
   * Before money moves: what the other devices wrote, so that a payment they may have made already counts here too. Two and a half
   * seconds at most for all looks of one approval together, and without an answer it goes on as it would have without the book.
   */
  private looking(): () => Promise<unknown> {
    let left = 2_000;
    return async () => {
      // One after a first look that took it all still gets half a second: what the first one asked for may just have come.
      left = Math.max(left, 500);
      const began = performance.now();
      await Promise.race([this.shelf().then((book) => book.pull()).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, left))]);
      left -= performance.now() - began;
    };
  }

  /** The book, made the first time it is asked for. A part of the app that could not be fetched is asked for again next time. */
  private shelf(): Promise<BookSync> {
    if (this.book) return this.book;
    const made = (this.book = import("./book").then((book) => new book.BookSync(this.parts, this.id)));
    made.catch(() => this.book === made && (this.book = null));
    return made;
  }

  // Points

  get hasPoints(): boolean {
    return this.parts.server !== null;
  }

  noteOpening(): Promise<void> {
    return this.opens.tell();
  }

  async points(ask: PointsAsk): Promise<PointsState> {
    const { server: url, wallet, http, clock, who, phone } = this.parts, { stay, noes } = this;
    if (url === null) throw new PointsError("closed");
    try {
      const { id } = this, { PointsServer, countable } = await import("./points"), pass = await wallet.vault.points(id);
      if (!pass) throw new PointsError("locked");
      const moves = (await wallet.activity()).flatMap(countable);
      if (stay === this.stay) {
        const state = await (this.counter ??= new PointsServer({ url, http, clock, who })).ask(ask, pass, moves, this.toldMoves(id));
        if (stay === this.stay) {
          // They fill in a day. Once they are full there is nothing to tell somebody who is looking at them.
          const left = state.dripped === null ? 0 : days(1) - seconds(state.dripped);
          if (left > 0 && noes === this.noes) phone.messages.pointsFullAt(clock.now() + left);
          return state;
        }
      }
    } catch (error) {
      if (isNotHere(error)) this.onLoggedOut?.();
      if (error instanceof PointsError) throw error;
    }
    // Nobody answered, the phone did not say, or it was asked for somebody who has logged out since.
    throw new PointsError("offline");
  }

  private toldMoves(id: string): Told {
    return { read: async () => asTexts(await this.note(toldName, id)), write: (told) => this.keepNote(toldName, id, told) };
  }

  pointsNote(): Promise<string | null> {
    return this.asking(async () => {
      const { id } = this, { notes } = this.parts.phone, kept = text(await this.note(pointsName, id));
      // What an earlier version counted on the phone. The server counts the same swaps again.
      if (kept === null && at(tryParse((await notes.get(pointsName)) ?? ""), "account") === id) await notes.remove(pointsName);
      // No yes, no reminder: said again here, in case the no was given without a connection.
      if (kept === null) this.parts.phone.messages.pointsFullAt(null);
      return kept;
    });
  }

  notePoints(points: string | null): Promise<void> {
    if (points === null) {
      this.noes += 1;
      this.parts.phone.messages.pointsFullAt(null);
    }
    return this.asking(async () => (points === null ? this.parts.phone.notes.remove(pointsName) : this.keepNote(pointsName, this.id, points)));
  }

  ownAddresses(): string[] {
    try {
      const { id, ton } = this.parts.wallet.account;
      return [id, ton.address];
    } catch {
      return [];
    }
  }

  async chatKey(): Promise<CryptoKey | null> {
    return this.asking(async () => (await this.parts.wallet.vault.points(this.id))?.key.chatKey() ?? null);
  }

  /** What was written down for that wallet. Another one's is nobody's, and so is a note that was cut short. */
  private async note(name: string, id: string): Promise<Json | undefined> {
    const kept = tryParse((await this.parts.phone.notes.get(name)) ?? "");
    return at(kept, "account") === id ? at(kept, "kept") : undefined;
  }
  private async keepNote(name: string, id: string, kept: Json): Promise<void> {
    // Another copy of the app may have logged out since. Then nothing about the wallet is put back.
    if (await this.parts.wallet.vault.isHere(id)) await this.parts.phone.notes.set(name, stableText({ account: id, kept }));
  }

  // Words

  /**
   * Runs `work` with what the person gave to open the key. A face that changed does not come back by itself: somebody with
   * the phone's passcode can add one, so the owner turns it on again in Settings.
   */
  private async opening<T>(approval: Approval, reason: string, work: (unlock: Unlock) => Promise<T>): Promise<T> {
    try {
      return await work(approval.kind === "face" ? { kind: "face", reason } : approval);
    } catch (error) {
      if (error instanceof VaultError && error.trouble.kind === "faceChanged") this.isFaceOn = false;
      throw error;
    }
  }

  private async asking<T>(work: () => Promise<T>, from?: CoinId): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isNotHere(error)) this.onLoggedOut?.();
      throw showError(error, this.shown?.coins.find((coin) => coin.id === from)?.spendable ?? zero);
    }
  }

  private in(milliseconds: number): Date {
    return new Date(this.parts.clock.now() + milliseconds);
  }
}

/** Refused because the phone holds another wallet than the one that was asked for, or none. */
const isNotHere = (error: unknown): boolean => error instanceof VaultError && error.trouble.kind === "noWallet";

const asTexts = (kept: Json | undefined): string[] => (list(kept) ?? []).filter((one) => typeof one === "string");

function shownOf(move: Move): Activity {
  const shown = showMove(move);
  if (!shown) throw new WalletError({ kind: "notTrusted" });
  return shown;
}

/** Waits for the move, and calls it off when the one who waits does. */
async function heeding(signal: AbortSignal | undefined, stop: AbortController, move: Promise<Move>): Promise<Move> {
  const callOff = () => stop.abort();
  if (signal?.aborted) callOff();
  signal?.addEventListener("abort", callOff, { once: true });
  try {
    return await move;
  } finally {
    signal?.removeEventListener("abort", callOff);
  }
}
