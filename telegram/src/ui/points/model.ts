import { type Moment, moment, realClock, since } from "../../engine/clock";
import { type PointsAsk, PointsError, type PointsState, type PointsTrouble, type WalletService } from "../../wallet";
import { glide } from "../glide";
import { Store } from "../store";
import { dripOf, extraOf, full, smallest } from "./units";

interface PointsShown {
  /** Their yes. Nothing leaves the phone before it, and nothing after a no. Null until the phone has said. */
  isOn: boolean | null;
  state: PointsState | null;
  trouble: Exclude<PointsTrouble, "closed" | "nothing"> | null;
  isAsking: boolean;
  /** Tasks being counted again right now, and those that were, so a count of nothing is said as well. */
  checking: readonly string[];
  checked: readonly string[];
  /** When the state came, by this phone's clocks. Null for one from an earlier start, whose drip nobody knows any more. */
  came: Moment | null;
}

/** What the phone keeps between two starts. */
interface Kept {
  isOn: true;
  state: PointsState | null;
  cameAt: number;
}

const nothing: PointsShown = { isOn: null, state: null, trouble: null, isAsking: false, checking: [], checked: [], came: null };
/** Long enough to see that something was looked at. */
const least = 500;

/** The points of the wallet on this phone, as the server counts them. */
export class PointsModel extends Store<PointsShown> {
  private readonly service: WalletService;
  private loading: Promise<void> | null = null;
  /** The read under way. A yes, a no and a log out forget it, and then it lands nowhere. */
  private reading: object | null = null;
  private cameAt: number | null = null;
  /** A yes the server hasn't heard yet. It is told right after it was given or with whatever is asked next, and never because the app was opened. */
  private isNew = false;
  /** Answers can overtake each other. One to an older question never replaces one to a newer. */
  private questions = 0;
  private answered = 0;

  constructor(service: WalletService) {
    super(nothing);
    this.service = service;
  }

  /** Whether there is anybody to count. */
  get isOpen(): boolean {
    return this.service.hasPoints;
  }

  /** Never rejects. A phone that did not answer is asked again the next time, and until then nobody has said yes. */
  load(): Promise<void> {
    if (this.state.isOn !== null) return Promise.resolve();
    return (this.loading ??= this.read());
  }
  private async read(): Promise<void> {
    const mine = (this.reading = {}), text = await this.service.pointsNote().catch(() => undefined);
    if (this.reading !== mine) return;
    this.loading = null;
    if (text === undefined) return;
    const kept = readKept(text);
    this.cameAt = kept?.cameAt ?? null;
    this.set({ isOn: kept !== null, state: kept?.state ?? null });
  }

  private get later(): number {
    const { came } = this.state;
    return came ? since(came, realClock) / 1000 : 0;
  }
  get drip(): number {
    const { state, came } = this.state;
    return state && came ? dripOf(state, this.later) : 0;
  }
  get extra(): number {
    return extraOf(this.state.state);
  }
  get ready(): number {
    return this.drip + this.extra;
  }

  /**
   * The yellow dot on the tab. Something always drips, so only a full one counts, or something earned. Nobody is asked for it: after a new start it
   * goes by what was known last and by the phone's own clock, which is good enough for a dot.
   */
  get hasNews(): boolean {
    const { isOn, state, came } = this.state;
    if (!isOn || !state) return false;
    return this.extra >= smallest || dripOf(state, came ? this.later : this.cameAt === null ? 0 : (Date.now() - this.cameAt) / 1000) >= full;
  }

  turn(isOn: boolean): void {
    this.reading = this.loading = null;
    this.isNew = isOn;
    // Off is off: what was shown goes too. The server keeps what it counted, so turning it on again brings the points back.
    if (!isOn) [this.answered, this.cameAt] = [this.questions, null];
    this.set({ ...(isOn ? {} : nothing), isOn });
    this.keep();
  }

  /** Logging out takes everything about the wallet along, also the yes. The phone's copy goes with the wallet itself. */
  forget(): void {
    this.reading = this.loading = this.cameAt = null;
    this.isNew = false;
    this.answered = this.questions;
    this.set(nothing);
  }

  // Asking

  /** Somebody opened the app. Only where they said yes, and it says nothing about who. */
  noteOpening(): void {
    if (this.state.isOn && this.isOpen) void this.service.noteOpening().catch(() => undefined);
  }

  /** Right after the yes, so the drip runs from then on. Any other time it does nothing. */
  async sayHello(): Promise<void> {
    if (this.isNew) await this.ask({ kind: "hello" });
  }
  /** A move has just ended. */
  async countMoves(): Promise<void> {
    await this.ask({ kind: "hello" });
  }
  /** The page is open. */
  async visit(): Promise<void> {
    await this.load();
    await this.ask({ kind: "visit" });
  }
  /** Counted on the server from here on, and shown once the cubes have landed. Null when nothing was claimed. */
  claim(): Promise<PointsState | null> {
    return this.ask({ kind: "claim" }, false);
  }

  async check(task: string): Promise<void> {
    if (!this.state.isOn || this.state.checking.includes(task)) return;
    this.set({ checking: [...this.state.checking, task] });
    const [found] = await Promise.all([this.ask({ kind: "check", task }, false), new Promise((resolve) => setTimeout(resolve, least))]);
    glide(() => {
      this.set({ checking: this.state.checking.filter((one) => one !== task) });
      if (!found || !this.state.isOn) return;
      this.set({ checked: [...this.state.checked, task] });
      this.show(found);
    });
  }

  show(state: PointsState): void {
    this.cameAt = Date.now();
    this.set({ state, came: moment(realClock) });
    this.keep();
  }

  private keep(): void {
    const { isOn, state } = this.state, kept: Kept | null = isOn ? { isOn, state, cameAt: this.cameAt ?? 0 } : null;
    void this.service.notePoints(kept && JSON.stringify(kept)).catch(() => undefined);
  }

  private async ask(ask: PointsAsk, shows = true): Promise<PointsState | null> {
    if (!this.state.isOn || !this.isOpen) return null;
    this.isNew = false;
    const mine = (this.questions += 1), isWanted = () => this.state.isOn === true && mine > this.answered;
    this.set({ isAsking: true });
    try {
      const fresh = await this.service.points(ask);
      // Turned off while the answer was on its way.
      if (!isWanted()) return null;
      this.answered = mine;
      this.set({ trouble: null });
      if (shows) this.show(fresh);
      return fresh;
    } catch (error) {
      if (!isWanted()) return null;
      const trouble = error instanceof PointsError ? error.trouble : "offline";
      this.set({ trouble: trouble === "nothing" ? null : trouble === "closed" ? "offline" : trouble });
      return null;
    } finally {
      if (mine === this.questions) this.set({ isAsking: false });
    }
  }
}

/** A note that can't be read is no yes. */
function readKept(text: string | null): Kept | null {
  try {
    const kept = JSON.parse(text ?? "") as Partial<Kept> | null;
    return kept?.isOn === true ? { isOn: true, state: isState(kept.state) ? kept.state : null, cameAt: Number(kept.cameAt) || 0 } : null;
  } catch {
    return null;
  }
}

const isState = (value: unknown): value is PointsState => {
  const state = value as PointsState | null | undefined;
  return !!state && [state.balance, state.fromSwaps, state.fromTasks, state.swapped].every(Number.isFinite) && Array.isArray(state.tasks);
};
