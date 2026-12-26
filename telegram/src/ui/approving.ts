import { called } from "../engine/http";
import { prompt } from "../telegram/phone";
import type { Approval, WalletProblem } from "../wallet";
import { isCalledOff, problemOf } from "./problems";
import { Store } from "./store";

export type Answer<Result> = { kind: "sent"; result: Result } | { kind: "problem"; problem: WalletProblem } | { kind: "calledOff" };

interface ApprovingState {
  isUnderWay: boolean;
  /** What the wait is for: the last look and the price, then the face, then the way out. The button says it, so nobody waits for a face that is not asked for. */
  phase: "price" | "face" | "going";
  /** Signed and written down. It goes, whatever the screen does now. */
  isGone: boolean;
  /** The password is being asked for. */
  isAsking: boolean;
}

interface Turn {
  readonly stop: AbortController;
  readonly isMoney: boolean;
  /** Resolves when it has come to an end, whichever. */
  readonly over: Promise<unknown>;
}

/**
 * The approval under way, and the way to call it off. It can be called off until the key has signed. After that the
 * move is real, and its activity comes back like any other. One at a time, in the whole app.
 */
export class Approving extends Store<ApprovingState> {
  private static last: Turn | null = null;
  private static now: Approving | null = null;
  static {
    prompt.onTurn = () => Approving.now?.set({ phase: prompt.isUp ? "face" : "going" });
  }
  private stop: AbortController | null = null;
  private readonly isMoney: boolean;

  /** Opening the wallet is approved too, and moves nothing. */
  constructor(isMoney = true) {
    super({ isUnderWay: false, phase: "price", isGone: false, isAsking: false });
    this.isMoney = isMoney;
  }

  /** What is on screen is being said yes to, so nothing may take its place. */
  get isHolding(): boolean {
    return this.state.isUnderWay || this.state.isAsking;
  }

  async run<Result>(approval: Approval, move: (approval: Approval, signal: AbortSignal, onGone: () => void) => Promise<Result>): Promise<Answer<Result>> {
    const before = Approving.last, stop = new AbortController();
    if (before && !before.stop.signal.aborted) return { kind: "calledOff" };
    this.stop = stop;
    this.set({ isUnderWay: true, phase: this.isMoney ? "price" : "face", isGone: false });
    Approving.now = this;
    const free = () => {
      if (Approving.last?.stop === stop) Approving.last = null;
    };
    const go = async () => {
      called(stop.signal);
      return move(approval, stop.signal, () => {
        // From here on the engine keeps a second move of the coin back, and says why.
        free();
        if (this.stop === stop) this.set({ isGone: true, phase: "going" });
      });
    };
    // One that was called off may still wait for a service. It signs nothing any more, and this tap must not be lost to it.
    const work = before ? before.over.then(go) : go();
    Approving.last = { stop, isMoney: this.isMoney, over: work.then(() => undefined, () => undefined) };
    try {
      const result = await work;
      // A move that went is told also to one who gave up on it.
      return stop.signal.aborted && !this.isMoney ? { kind: "calledOff" } : { kind: "sent", result };
    } catch (error) {
      if (stop.signal.aborted || isCalledOff(error)) return { kind: "calledOff" };
      return { kind: "problem", problem: problemOf(error) };
    } finally {
      free();
      if (this.stop === stop) {
        this.stop = null;
        if (Approving.now === this) Approving.now = null;
        this.set({ isUnderWay: false, isGone: false });
      }
    }
  }

  /** The app went out of sight, and nobody looks at what was going to be paid. Not so under the Face ID prompt, which lies over the page. */
  static leave(): void {
    if (Approving.last?.isMoney && !prompt.isUp) Approving.last.stop.abort();
  }

  callOff(): void {
    this.stop?.abort();
  }
}
