import { flushSync } from "react-dom";
import { type Amount, amount, compare, floorTo, isZero, part, toNumber } from "../../amount";
import type { Activity, Approval, Coin, CoinId, SwapQuote, SwapRequest, WalletProblem } from "../../wallet";
import { Approving } from "../approving";
import { fieldText, readAmount, typeAmount, type Unread } from "../format";
import { glide } from "../glide";
import type { WalletModel } from "../model";
import { explained, stopsSwap } from "../outages";
import { isCalledOff, problemOf } from "../problems";
import { renewed } from "../renewed";
import { pick, succeeded, warned } from "../shell";
import { Store } from "../store";
import { stand } from "../words";

export const slippages = [0.005, 0.01, 0.02] as const;

interface SwapState {
  to: CoinId | null;
  /** What the field shows. Typed text is read exactly; Max shows eight decimals of an exact amount. */
  text: string;
  /** Why what was pasted last changed nothing. */
  unread: Unread | null;
  pay: Amount;
  slippage: SwapRequest["slippage"];
  quote: SwapQuote | null;
  problem: WalletProblem | null;
  /** They said yes to it once as it stands. Before that nothing tried to move money, and no word is said about where it is. */
  hasTried: boolean;
  isQuoting: boolean;
  /** The quote the person was looking at when the price moved. */
  moved: SwapQuote | null;
  tracked: Activity | null;
  isOpen: boolean;
}

/**
 * What pays once the coins trade places: what would have come in, by the live price, else by the coins' prices, as far as there is of it. Cut down to cents for a
 * dollar coin and to eight decimals at most for the others. Null when nothing says what it is worth.
 */
export function flipped(from: Coin, to: Coin, pay: Amount, live: SwapQuote | null): Amount | null {
  const scale = to.isDollar ? 2 : Math.min(to.decimals, 8), [paid, got] = [exactPrice(from.price), exactPrice(to.price)];
  const worth = live ? floorTo(live.get, scale) : paid && got && got.units > 0n ? { units: (pay.units * paid.units * 10n ** BigInt(scale + got.scale)) / (got.units * 10n ** BigInt(pay.scale + paid.scale)), scale } : null;
  if (!worth) return null;
  return floorTo(compare(worth, to.spendable) < 0 ? worth : to.spendable, scale);
}
/** A price as the shortest decimal that is that number, "0.0005" and not 0.000500000000000000010408. */
function exactPrice(price: number | null): Amount | null {
  if (price === null || !Number.isFinite(price) || price < 0) return null;
  const [digits = "", power = "0"] = String(price).split("e"), [whole = "", part = ""] = digits.split("."), scale = part.length - Number(power);
  return scale >= 0 ? { units: BigInt(whole + part), scale } : { units: BigInt(whole + part) * 10n ** BigInt(-scale), scale: 0 };
}

const same = (a: SwapRequest, b: SwapRequest): boolean =>
  a.from === b.from && a.to === b.to && a.slippage === b.slippage && compare(a.pay, b.pay) === 0;

/** How long after a problem that passes without anybody's doing the price is asked for again, in milliseconds. */
const passes: Partial<Record<WalletProblem["kind"], number>> = { paused: 20_000, noPrice: 15_000, silent: 5_000, offline: 5_000, noNetwork: 3_000 };

export class SwapModel extends Store<SwapState> {
  readonly from: CoinId;
  /** The coin as it was when the swap opened, for when all of it is gone from the list. */
  readonly coin: Coin;
  /** Whose card it came from. Back goes there. */
  readonly opened: CoinId;
  readonly approving = new Approving();
  private readonly wallet: WalletModel;
  private asking: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unfollow: (() => void) | null = null;
  private readonly unwatch: () => void;
  private isLeft = false;
  private outages = 0;
  /** What the price on screen was asked for. It comes back in the engine's own spelling, with fewer decimals for one. */
  private asked: SwapRequest | null = null;

  constructor(wallet: WalletModel, coin: Coin, to: CoinId | null = null, opened = coin.id) {
    const other = coin.symbol === "BTC" ? "ETH" : "BTC";
    const usual = wallet.read?.coins.find((c) => c.symbol === other && c.isOffered)?.id ?? null;
    super({ to: to ?? usual, text: "", unread: null, pay: amount(0n, 0), slippage: 0.005, quote: null, problem: null, hasTried: false, isQuoting: false, moved: null, tracked: null, isOpen: false });
    this.wallet = wallet;
    this.from = coin.id;
    this.coin = coin;
    this.opened = opened;
    // Who waits for more of it, or went to get some, finds the price here when they are back.
    this.unwatch = wallet.subscribe(() => {
      const { problem, pay } = this.state;
      // The status page says so before the next quiet question would.
      if (problem?.kind === "paused" && wallet.state.outages.length === 0 && this.outages > 0) this.ask(0, true);
      this.outages = wallet.state.outages.length;
      if (problem?.kind === "notEnough" && compare(this.balance, problem.have) > 0 && compare(this.balance, pay) >= 0) this.retry();
    });
  }

  /**
   * The open card travels to the side its coin is on. The other side has no card to come from: a closed row has none to see.
   * The choice of what to get keeps its own ground either way.
   */
  get grounds(): { pay: string | undefined; get: string } {
    const card = `card-${this.opened}`;
    return this.opened === this.from ? { pay: card, get: "pick" } : { pay: undefined, get: card };
  }

  get balance(): Amount {
    return (this.wallet.coin(this.from) ?? this.coin).spendable;
  }

  /** What the form asks for now. Null when there is nothing to ask. */
  get request(): SwapRequest | null {
    const { to, pay, slippage, tracked } = this.state;
    return tracked || !to || isZero(pay) ? null : { from: this.from, to, pay, slippage };
  }

  /** The price on screen belongs to what is typed on screen. Confirm works only then. How old it may be is the engine's to say. */
  get isReady(): boolean {
    const { quote, isQuoting } = this.state;
    const now = this.request;
    return quote !== null && !isQuoting && now !== null && !isZero(this.balance) && this.asked !== null && same(this.asked, now);
  }

  type(raw: string): void {
    const { text, unread } = typeAmount(raw, this.state.text, this.coin.decimals, this.coin.symbol);
    if (text !== this.state.text) this.change({ text, pay: readAmount(text) });
    else if (unread !== this.state.unread) this.set({ unread });
  }

  /** Whole percents only. 100 is everything that can leave, down to the last unit. */
  take(percent: number): void {
    const pay = part({ n: BigInt(percent), d: 100n }, this.balance, this.coin.decimals);
    this.change({ text: fieldText(pay), pay });
  }

  get percent(): number {
    const all = toNumber(this.balance);
    return all > 0 ? Math.min(100, Math.max(0, Math.floor((toNumber(this.state.pay) / all) * 100 + 1e-9))) : 0;
  }

  choose(to: CoinId): void {
    pick();
    // The tile is on the new coin before the page turns, so it travels from the row that was tapped.
    flushSync(() => this.change({ to }));
    this.wallet.show({ at: "swap", picking: false });
  }

  slip(slippage: SwapRequest["slippage"]): void {
    pick();
    this.change({ slippage });
  }

  fold(isOpen: boolean): void {
    glide(() => this.set({ isOpen }));
  }

  /** Back to the form after the money came back, for as much as did. The balance may not have heard of it yet, and then the price waits for that. */
  startWith(pay: Amount): void {
    this.change({ text: fieldText(pay), pay });
  }

  /** Any edit calls off an approval that is waiting: it was for something else. */
  change(patch: Partial<SwapState>): void {
    this.approving.callOff();
    const to = patch.to ?? this.state.to, { problem, hasTried } = this.state;
    // A service that is silent is not less so after the next key. Its words stay until the next answer, or the card would jump with every one.
    const stays = !hasTried && patch.to === undefined && problem !== null && passes[problem.kind] !== undefined;
    this.set({ unread: null, ...patch, problem: stays ? problem : null, hasTried: false, moved: null, quote: this.state.quote?.request.to === to ? this.state.quote : null });
    this.ask(250);
  }

  retry(): void {
    this.set({ problem: null });
    this.ask(0);
  }
  /** No more prices by themselves. For a card in a chat that nobody looks at. */
  rest(): void {
    this.asking?.abort();
    clearTimeout(this.timer);
    if (this.state.isQuoting) this.set({ isQuoting: false });
  }

  /** `quietly` while the price on screen still holds: the new one only takes its place. */
  private ask(wait: number, quietly = false): void {
    this.asking?.abort();
    clearTimeout(this.timer);
    const request = this.request;
    if (!request) return this.set({ quote: null, problem: null, isQuoting: false });
    if (compare(request.pay, this.balance) > 0) {
      return this.set({ problem: { kind: "notEnough", have: this.balance }, isQuoting: false, moved: null });
    }
    const mine = new AbortController();
    this.asking = mine;
    if (!quietly) this.set({ isQuoting: true });
    this.timer = setTimeout(() => void this.fetchQuote(request, mine, quietly), wait);
  }

  private async fetchQuote(request: SwapRequest, mine: AbortController, quietly: boolean): Promise<void> {
    try {
      const fresh = await this.wallet.service.swapQuote(request, mine.signal);
      if (mine.signal.aborted) return;
      if (quietly && this.approving.isHolding) return this.freshenIn(1_000);
      const old = this.state.quote, next = quietly && old ? renewed(old, fresh, ({ get }) => get) : fresh;
      this.asked = request;
      const change = (patch: Partial<SwapState>) => this.set({ isQuoting: false, problem: null, ...patch });
      if (next === "worse") glide(() => change({ quote: fresh, moved: old }));
      // What comes new on the page fades in: the first price with its line, and one that takes the place of what was wrong.
      else if (!old || this.state.problem) glide(() => change({ quote: next }));
      else change({ quote: next });
      this.freshenIn(Math.max(1_000, fresh.expiresAt.getTime() - Date.now() - 4_000));
    } catch (error) {
      if (mine.signal.aborted || isCalledOff(error)) return;
      if (quietly && this.approving.isHolding) return this.freshenIn(1_000);
      this.fail(problemOf(error));
    }
  }

  /** A fresh price comes before the old one runs out, but never under an approval or the password sheet. */
  private freshenIn(wait: number): void {
    this.timer = setTimeout(() => (this.approving.isHolding ? this.freshenIn(1_000) : this.ask(0, true)), wait);
  }

  /** No sheet stays over it, or nobody could read it. And no price that comes by itself wipes it away: it stays until it is answered. */
  private fail(trouble: WalletProblem): void {
    const from = this.wallet.coin(this.from) ?? this.coin, to = this.state.to ? this.wallet.coin(this.state.to) : undefined;
    const problem = explained(trouble, stopsSwap(this.wallet.state.outages, from, to), from, to);
    this.asking?.abort();
    clearTimeout(this.timer);
    const change = () => this.set({ quote: null, problem, isQuoting: false, moved: null });
    // The same answer to a quiet question moves nothing.
    if (this.state.problem?.kind === problem.kind && !this.state.isQuoting) change();
    else glide(change);
    // What passes by itself is asked about by itself. Not after a yes: that answer stays until somebody has read it.
    const again = this.state.hasTried ? undefined : passes[problem.kind];
    if (again !== undefined) this.timer = setTimeout(() => this.ask(0, true), again);
  }

  /** Null when it was sent or called off. Face and password problems go back to the one who asked. */
  async submit(approval: Approval, card?: string, instead: readonly string[] = []): Promise<WalletProblem | null> {
    const { quote } = this.state;
    if (!quote || !this.isReady) return { kind: "quoteExpired" };
    const answer = await this.approving.run(approval, (how, signal, onGone) => this.wallet.service.swap(card ? { ...quote, card, instead } : quote, how, signal, onGone));
    if (answer.kind === "calledOff") return null;
    if (answer.kind === "sent") {
      this.track(answer.result);
      return null;
    }
    const { problem } = answer;
    this.set({ hasTried: true });
    switch (problem.kind) {
      case "faceRefused":
      case "wrongPassword":
      case "waitBeforeTrying":
        return problem;
      case "priceMoved":
      case "quoteExpired":
        warned();
        this.set({ moved: quote });
        this.ask(0);
        return null;
      default:
        warned();
        this.fail(problem);
        return problem;
    }
  }

  dropMoved(): void {
    this.approving.callOff();
    glide(() => this.set({ moved: null }));
  }

  private track(activity: Activity): void {
    this.asking?.abort();
    clearTimeout(this.timer);
    // Nobody is here to see it any more. Home has it.
    if (this.isLeft) return;
    glide(() => this.set({ tracked: activity, moved: null, isQuoting: false }));
    this.unfollow = this.wallet.service.follow(activity, (next) => {
      const was = this.state.tracked!;
      if (stand(was) === stand(next)) this.set({ tracked: next });
      else glide(() => this.set({ tracked: next }));
      if (next.status.kind === "done" && was.status.kind !== "done") succeeded();
      if (next.status.kind !== "checking") void this.wallet.refresh();
    });
  }

  /** Leaving the page. A move that was signed goes on and shows in Activity. */
  close(): void {
    this.isLeft = true;
    this.approving.callOff();
    this.asking?.abort();
    clearTimeout(this.timer);
    this.unwatch();
    this.unfollow?.();
  }
}
