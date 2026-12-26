import type { AgentCard, CardId, CardOutcome } from "../../../agent/contract";
import type { Amount } from "../../../amount";
import type { Activity, Approval, WalletProblem } from "../../../wallet";
import type { Approving } from "../../approving";
import { glide } from "../../glide";
import { Store } from "../../store";
import { isAboutAddress, isAboutAmount, isBack } from "../../words";

/** What a swap and a send of this app have in common. */
interface Move {
  readonly state: { readonly quote: { readonly expiresAt: Date } | null; readonly problem: WalletProblem | null; readonly tracked: Activity | null; readonly isQuoting: boolean };
  readonly approving: Approving;
  readonly request: unknown;
  readonly subscribe: (heard: () => void) => () => void;
  rest(): void;
  close(): void;
}

interface CardState<M> {
  move: M | null;
  isDeclined: boolean;
  /** A newer card took its place. Nothing can be approved here any more. */
  isReplaced: boolean;
  /** The price on the card ran out and nobody asked for another. */
  isOld: boolean;
  /** Nobody touched it for a while, so it stops asking for prices. */
  isResting: boolean;
  /** Goes up with every change inside `move`, so that whoever draws the card looks at one thing. */
  beat: number;
}

/** Whoever has to know what became of a card, and what was changed on it by hand. */
export interface Listener {
  noted(outcome: CardOutcome, on: CardId): void;
  changed(card: AgentCard, on: CardId): void;
}

/** How long a card goes on asking for prices after the last touch. The sample wallet can make it short. */
export const patience = { ms: 180_000 };

/**
 * A move that the agent filled in. The numbers, the price and the approval are those of the swap page and the send page: there is no second way to pay. This
 * adds what a card in a chat needs: a no, a newer card that takes its place, and a price that stops asking when nobody looks.
 */
export abstract class MoneyCard<M extends Move> extends Store<CardState<M>> {
  readonly id: CardId;
  /** The older cards it took the place of. All of them together pay once. */
  readonly replaces: readonly CardId[];
  listener: Listener | null = null;
  /** Its owner was sent to Activity from here. After that the button tries again. */
  hasLooked = false;
  /** Somebody works on it, so it asks for prices also when there are newer answers. */
  private isAwake = false;
  private isSeen = false;
  private isLast = false;
  private isOn = false;
  private isChanging = false;
  private hasToldOfFailure = false;
  /** A part of it got through before somebody tried again with the rest. */
  private isPartlyDone = false;
  private told: string | null = null;
  private quoted: object | null = null;
  private tiring: ReturnType<typeof setTimeout> | undefined;
  private aging: ReturnType<typeof setTimeout> | undefined;
  private unhear: (() => void)[] = [];

  constructor(id: CardId, replaces: readonly CardId[]) {
    super({ move: null, isDeclined: false, isReplaced: false, isOld: false, isResting: false, beat: 0 });
    this.id = id;
    this.replaces = replaces;
  }

  /** What is on it right now, with what was changed by hand. */
  protected abstract get card(): AgentCard;
  /** Asks for a price, for what is on it now. */
  protected abstract ask(): void;
  /** Ready but for how old the price is. */
  protected abstract get isPriced(): boolean;
  protected abstract pay(move: M, approval: Approval): Promise<WalletProblem | null>;
  /** The same once more, for as much as came back. */
  protected abstract anew(move: M, rest: Amount | null): M;

  get move(): M | null {
    return this.state.move;
  }
  get tracked(): Activity | null {
    return this.move?.state.tracked ?? null;
  }
  get problem(): WalletProblem | null {
    return this.move?.state.problem ?? null;
  }
  /** Something went wrong that another amount or another address does not mend. */
  private get isStuck(): boolean {
    const { problem } = this;
    return problem !== null && !isAboutAmount(problem) && !isAboutAddress(problem);
  }
  /** From the tap on: from the signature on the money goes, and the answer can take half a minute. */
  get isUnderWay(): boolean {
    return this.move?.approving.state.isUnderWay === true;
  }
  /** Also while it is being approved. */
  get wasApproved(): boolean {
    return this.isPartlyDone || this.tracked !== null || this.isUnderWay;
  }
  get isOpen(): boolean {
    return !this.tracked && !this.state.isDeclined && !this.state.isReplaced;
  }
  /** Replaced, and no approval of it is on its way or has gone through. */
  get isClosed(): boolean {
    return this.state.isReplaced && !this.tracked && !this.isUnderWay;
  }
  /** The price on screen is for exactly what is on it, and can be agreed to. */
  get isReady(): boolean {
    return this.isOpen && this.isPriced && !this.state.isOld;
  }
  /** Only a tap gets a price now. */
  get isWaiting(): boolean {
    return this.move?.request != null && (this.state.isOld || (this.state.isResting && !this.move.state.quote));
  }

  /** Puts a move on the card and listens to it. */
  protected take(move: M): void {
    this.unhear.forEach((stop) => stop());
    if (this.move && this.move !== move) this.move.close();
    this.state = { ...this.state, move };
    this.quoted = move.state.quote;
    const heard = () => this.heard(move);
    this.unhear = [move.subscribe(heard), move.approving.subscribe(heard)];
    this.told ??= this.draftKey;
    this.heard(move);
  }

  private get draftKey(): string {
    return JSON.stringify(this.card, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value));
  }

  /** Several changes that are one to the person: who listens hears of the last one only. */
  protected together(change: () => void): void {
    this.isChanging = true;
    change();
    this.isChanging = false;
    if (this.move) this.heard(this.move);
  }

  private heard(move: M): void {
    if (this.move !== move || this.isChanging) return;
    const { quote, tracked } = move.state;
    if (quote !== this.quoted) {
      this.quoted = quote;
      this.age();
    }
    const now = this.draftKey;
    if (!tracked && this.told !== null && now !== this.told) {
      this.told = now;
      // What was being approved is not on the card any more.
      move.approving.callOff();
      this.touch();
      this.listener?.changed(this.card, this.id);
    }
    // `SwapModel` asks again by itself when money comes in, also for a card that nobody looks at any more.
    if (move.state.isQuoting && !this.asks && !move.approving.isHolding) move.rest();
    this.fail(tracked ? isBack(tracked) : this.isStuck);
    this.set({ beat: this.state.beat + 1 });
  }
  /** No price at all, or the money came back. Said once. */
  protected fail(hasFailed: boolean): void {
    if (hasFailed && !this.hasToldOfFailure) this.listener?.noted({ kind: "failed" }, this.id);
    this.hasToldOfFailure = hasFailed;
  }

  /** Waits for this price to run out. The next one takes its place before that while the card still asks. */
  private age(): void {
    clearTimeout(this.aging);
    const quote = this.move?.state.quote;
    if (this.state.isOld) this.state = { ...this.state, isOld: false };
    if (!quote) return;
    const look = () => {
      // Under the face or the password nothing on it changes. How old a price may be then is the engine's to say.
      if (this.move?.approving.isHolding) this.aging = setTimeout(look, 1_000);
      else if (!this.tracked) this.set({ isOld: true });
    };
    this.aging = setTimeout(look, Math.max(0, quote.expiresAt.getTime() - Date.now()));
  }

  // Who looks at it

  /** It is on the page. Only the newest answer asks for prices by itself. */
  see(isLast: boolean): void {
    this.isSeen = true;
    this.isLast = isLast;
    this.tire();
    this.look();
  }
  /** Nobody is asked for their face over a move they walked away from. */
  leave(): void {
    this.isSeen = false;
    this.move?.approving.callOff();
    clearTimeout(this.tiring);
    this.look();
  }
  /** Out of the chat for good. */
  close(): void {
    this.leave();
    clearTimeout(this.aging);
    this.unhear.forEach((stop) => stop());
    this.move?.close();
  }

  private tire(): void {
    clearTimeout(this.tiring);
    if (this.isSeen && !this.state.isResting) this.tiring = setTimeout(() => this.tired(), patience.ms);
  }
  tired(): void {
    this.isAwake = false;
    this.set({ isResting: true });
    this.look();
  }

  protected get asks(): boolean {
    return this.isOpen && this.isSeen && (this.isLast || this.isAwake) && !this.state.isResting;
  }
  protected look(): void {
    const isOn = this.asks && this.move !== null;
    if (isOn === this.isOn) return;
    this.isOn = isOn;
    // What went wrong stays until it is answered. The next price would wipe it away.
    if (isOn && !this.isStuck) this.ask();
    else if (!isOn && !this.move?.approving.isHolding) this.move?.rest();
  }

  /** Somebody changed something, so it is worth asking again. */
  touch(): void {
    this.isAwake = true;
    this.hasLooked = false;
    if (this.state.isResting || this.state.isOld) this.set({ isResting: false, isOld: false });
    this.tire();
    this.look();
  }
  renew(): void {
    this.touch();
    this.ask();
  }

  replaced(isReplaced: boolean): void {
    if (isReplaced === this.state.isReplaced) return;
    // An approval that isn't signed yet is called off.
    if (isReplaced) this.move?.approving.callOff();
    this.set({ isReplaced });
    this.look();
  }

  // Their answer

  /** Nothing while it is being approved. Nobody can say yet whether the money has gone. */
  decline(): void {
    if (this.isUnderWay || !this.isOpen) return;
    glide(() => this.set({ isDeclined: true }));
    this.look();
    this.listener?.noted({ kind: "declined" }, this.id);
  }

  /** The card says what went wrong, apart from the face and the password, which go back to the one who asked. */
  async approve(approval: Approval): Promise<WalletProblem | null> {
    const { move } = this;
    if (!move || !this.isReady) return { kind: "noPrice" };
    this.touch();
    const problem = await this.pay(move, approval), sent = move.state.tracked;
    if (sent) {
      this.listener?.noted({ kind: "approved", activity: sent.id }, this.id);
      return null;
    }
    return problem;
  }

  again(): void {
    const { move, tracked } = this;
    if (!move || !tracked) return;
    this.isPartlyDone ||= tracked.arrived !== null;
    const next = this.anew(move, restOf(tracked));
    glide(() => this.take(next));
    this.isOn = false;
    this.renew();
  }
}

/** What another try is about: as much as came back. Null for all of it. */
const restOf = ({ arrived, back }: Activity): Amount | null => (arrived !== null || (back?.units ?? 0n) > 0n ? (back ?? { units: 0n, scale: 0 }) : null);
