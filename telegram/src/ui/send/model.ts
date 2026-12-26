import { type Amount, amount, compare, isZero } from "../../amount";
import { readPaymentCode } from "../../engine";
import type { Activity, Approval, Coin, CoinId, Network, SendQuote, SendRequest, WalletProblem } from "../../wallet";
import { Approving } from "../approving";
import { fieldText, readAmount, typeAmount, type Unread } from "../format";
import { glide } from "../glide";
import { offered, type WalletModel } from "../model";
import { explained, stopsSend } from "../outages";
import { isCalledOff, problemOf } from "../problems";
import { renewed } from "../renewed";
import { pick, succeeded, warned } from "../shell";
import { Store } from "../store";
import { restOf, stand } from "../words";
import { fromHere, imitatedBy, paid } from "../kit/lookalike";

interface SendState {
  step: "edit" | "coin" | "review";
  coin: CoinId;
  address: string;
  /** Where this address could live, before the coin has its say. */
  found: Network[];
  /** Somebody they paid, whose address this one only looks like. Then it goes nowhere, like one that is none. */
  imitated: string | null;
  /** The code asked for a memo that can't go along, so nothing goes to its address. */
  hasMemo: boolean;
  /** The network a scanned code named. */
  named: string | null;
  network: Network | null;
  comment: string;
  text: string;
  /** Why what was pasted last changed nothing. */
  unread: Unread | null;
  pay: Amount;
  quote: SendQuote | null;
  problem: WalletProblem | null;
  /** They said yes to it once as it stands. Before that nothing tried to move money, and no word is said about where it is. */
  hasTried: boolean;
  /** The numbers on the review are newer than the ones you were reading. */
  isNew: boolean;
  isQuoting: boolean;
  tracked: Activity | null;
}

const nothing: Amount = amount(0n, 0);
const sameRequest = (a: SendRequest, b: SendRequest): boolean =>
  a.coin === b.coin && a.network.id === b.network.id && a.address === b.address && (a.comment ?? "") === (b.comment ?? "") && compare(a.amount, b.amount) === 0;

export class SendModel extends Store<SendState> {
  readonly approving = new Approving();
  private readonly wallet: WalletModel;
  private asking: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unfollow: (() => void) | null = null;
  private isLeft = false;
  /** What the quote was asked for. It comes back in the engine's own spelling: small letters, fewer decimals, a clean comment. */
  private asked: SendRequest | null = null;
  /** Whoever has got something from this phone, by the history it was read from. */
  private known: { history: readonly Activity[] | null; paid: readonly string[]; here: readonly string[] } = { history: null, paid: [], here: [] };
  private readonly unwatch: () => void;

  constructor(wallet: WalletModel, coin: CoinId) {
    super({ step: "edit", coin, address: "", found: [], imitated: null, hasMemo: false, named: null, network: null, comment: "", text: "", unread: null, pay: nothing, quote: null, problem: null, hasTried: false, isNew: false, isQuoting: false, tracked: null });
    this.wallet = wallet;
    this.knowPaid();
    this.unwatch = wallet.subscribe(() => this.knowPaid());
  }

  /** It can be known a moment after the address was typed, or after the next page has opened. */
  private knowPaid(): void {
    const { history } = this.wallet.state, { address, imitated, step, tracked } = this.state;
    if (history === this.known.history) return;
    this.known = { history, paid: paid(history ?? []), here: paid(fromHere(history ?? [])) };
    if (tracked || imitated !== null || this.imitatedBy(address) === null) return;
    if (step === "review") this.goTo("edit");
    this.readAddress(address);
  }
  private imitatedBy(address: string): string | null {
    return imitatedBy(address, this.known.paid, this.known.here);
  }

  get coin(): Coin {
    return this.wallet.coin(this.state.coin)!;
  }

  /** Networks that fit the address, the coin and this app. More than one is asked, never guessed. */
  choices(coin: Coin = this.coin, found: Network[] = this.state.found): Network[] {
    return coin.networks.filter((network) => network.canSend && found.some((other) => other.id === network.id));
  }

  /** What is held and fits the address. With nothing like that beside the chosen one, whatever else fits. Never an empty list. */
  get pickable(): Coin[] {
    const { coin: chosen, found } = this.state, all = offered(this.wallet.read);
    const fits = all.filter((coin) => this.choices(coin, found).length > 0), pool = fits.length > 0 ? fits : all;
    const own = pool.filter((coin) => !isZero(coin.balance) && coin.id !== chosen);
    return pool.filter((coin) => own.length === 0 || coin.id === chosen || own.includes(coin));
  }

  get request(): SendRequest | null {
    const { coin, network, address, pay, comment } = this.state;
    if (!network || !address || isZero(pay) || isZero(this.coin.balance)) return null;
    const words = network.takesComment ? comment.trim() : "";
    return { coin, network, address, amount: pay, ...(words ? { comment: words } : {}) };
  }

  /** What the review shows is what the form still asks for. How old its price may be is the engine's to say. */
  get isReady(): boolean {
    const { quote, isQuoting, problem } = this.state;
    const now = this.request;
    return quote !== null && now !== null && !isQuoting && problem === null && this.asked !== null && sameRequest(this.asked, now);
  }

  /** Any edit calls off an approval that is waiting, and drops the quote it was for. */
  change(patch: Partial<SendState>): void {
    this.stop();
    this.set({ problem: null, unread: null, hasTried: false, quote: null, isQuoting: false, isNew: false, ...patch });
  }
  private stop(): void {
    this.approving.callOff();
    this.rest();
  }
  /** No more prices by themselves. */
  rest(): void {
    this.asking?.abort();
    clearTimeout(this.timer);
    if (this.state.isQuoting) this.set({ isQuoting: false });
  }

  readAddress(raw: string): void {
    const code = readPaymentCode(raw), isNext = code.address !== this.state.address;
    const named = code.network ?? (isNext ? null : this.state.named), imitated = this.imitatedBy(code.address), hasMemo = code.hasMemo ?? (isNext ? false : this.state.hasMemo);
    const found = code.address && imitated === null && !hasMemo ? this.wallet.service.networksFor(code.address).filter((network) => named === null || network.id === named) : [];
    // What an exchange wants beside the money is as much a part of the code as the address. It says whose money it is, so it
    // never stays for the next address, and neither does the network that was picked for this one.
    this.change({ address: code.address, named, found, imitated, hasMemo, network: this.settle(this.coin, found, isNext ? null : this.state.network), ...(isNext || code.comment ? { comment: code.comment ?? "" } : {}) });
  }

  private settle(coin: Coin, found: Network[], now = this.state.network): Network | null {
    const choices = this.choices(coin, found);
    return choices.find((network) => network.id === now?.id) ?? (choices.length === 1 ? choices[0]! : null);
  }

  pickNetwork(network: Network): void {
    pick();
    this.change({ network });
  }
  askNetwork(): void {
    this.change({ network: null });
  }
  pickCoin(id: CoinId): void {
    pick();
    const coin = this.wallet.coin(id)!;
    const isOther = id !== this.state.coin;
    glide(() => this.change({ step: "edit", coin: id, network: this.settle(coin, this.state.found), ...(isOther ? { text: "", pay: nothing } : {}) }));
  }
  write(comment: string): void {
    this.change({ comment: comment.slice(0, 120) });
  }
  type(raw: string): void {
    const { text, unread } = typeAmount(raw, this.state.text, this.coin.decimals, this.coin.symbol);
    if (text !== this.state.text) this.change({ text, pay: readAmount(text) });
    else if (unread !== this.state.unread) this.set({ unread });
  }
  max(): void {
    pick();
    const pay = this.coin.spendable;
    this.change({ text: fieldText(pay), pay });
  }

  goTo(step: SendState["step"]): void {
    if (step !== "review") this.stop();
    glide(() => this.set({ step, isQuoting: false, ...(step === "edit" ? { quote: null, problem: null, isNew: false } : {}) }));
  }

  /** Back to the form after the money came back, for as much as did. */
  again(): void {
    const rest = this.state.tracked && restOf(this.state.tracked);
    this.unfollow?.();
    glide(() => this.change({ step: "edit", tracked: null, ...(rest ? { text: fieldText(rest), pay: rest } : {}) }));
  }

  /** `quietly` for a card that asks by itself after each letter: nothing to feel when it doesn't work. */
  async review(quietly = false): Promise<void> {
    const request = this.request;
    if (!request) return;
    const quote = await this.ask(request, quietly);
    if (quote) glide(() => this.set({ quote, step: "review", isNew: false }));
  }

  /** `quietly` while the numbers on the review still hold: new ones only take their place. */
  private async ask(request: SendRequest, quietly = false): Promise<SendQuote | null> {
    this.asking?.abort();
    clearTimeout(this.timer);
    const mine = new AbortController();
    this.asking = mine;
    this.set(quietly ? { problem: null } : { isQuoting: true, problem: null });
    try {
      const quote = await this.wallet.service.sendQuote(request, mine.signal);
      if (mine.signal.aborted) return null;
      if (quietly && this.approving.isHolding) return this.freshenIn(1_000);
      this.asked = request;
      this.set({ isQuoting: false });
      this.freshenIn(Math.max(1_000, quote.expiresAt.getTime() - Date.now() - 4_000));
      return quote;
    } catch (error) {
      if (mine.signal.aborted || isCalledOff(error)) return null;
      if (quietly && this.approving.isHolding) return this.freshenIn(1_000);
      if (!quietly) warned();
      this.set({ isQuoting: false, problem: this.explain(problemOf(error)) });
      return null;
    }
  }

  /** The review stays true while somebody reads it, and stays as it is under an approval or the password sheet. */
  private freshenIn(wait: number): null {
    this.timer = setTimeout(() => {
      if (this.state.step !== "review" || this.state.tracked) return;
      if (this.approving.isHolding) this.freshenIn(1_000);
      else void this.renew(false, true);
    }, wait);
    return null;
  }
  private async renew(isNew: boolean, quietly = false): Promise<void> {
    const request = this.request, old = this.state.quote;
    const fresh = request && (await this.ask(request, quietly));
    if (!fresh) return;
    const next = quietly && old ? renewed(old, fresh, ({ arrives }) => arrives, ({ fee }) => fee) : fresh;
    if (next === "worse") this.set({ quote: fresh, isNew: true });
    else this.set({ quote: next, isNew: next === fresh ? isNew : this.state.isNew });
  }

  async submit(approval: Approval, card?: string, instead: readonly string[] = []): Promise<WalletProblem | null> {
    const { quote } = this.state;
    if (!quote || !this.isReady) return { kind: "quoteExpired" };
    const answer = await this.approving.run(approval, (how, signal, onGone) => this.wallet.service.send(card ? { ...quote, card, instead } : quote, how, signal, onGone));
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
        void this.renew(true);
        return problem;
      default:
        warned();
        // It stays until it is answered. The next price would wipe it away.
        this.rest();
        this.set({ problem: this.explain(problem) });
        return problem;
    }
  }
  private explain(problem: WalletProblem): WalletProblem {
    return explained(problem, stopsSend(this.wallet.state.outages, this.coin, this.state.network));
  }

  private track(activity: Activity): void {
    this.stop();
    // Nobody is here to see it any more. Home has it.
    if (this.isLeft) return;
    glide(() => this.set({ tracked: activity }));
    this.unfollow = this.wallet.service.follow(activity, (next) => {
      const was = this.state.tracked!;
      if (stand(was) === stand(next)) this.set({ tracked: next });
      else glide(() => this.set({ tracked: next }));
      if (next.status.kind === "done" && was.status.kind !== "done") succeeded();
      if (next.status.kind !== "checking") void this.wallet.refresh();
    });
  }

  close(): void {
    this.isLeft = true;
    this.stop();
    this.unwatch();
    this.unfollow?.();
  }
}

