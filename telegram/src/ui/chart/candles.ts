import { type Candle, type CandleSource, type CandleSpan, type ChartAsk, type ChartDrawing, spanSeconds } from "../../agent/contract";
import { reducedMotion } from "../glide";
import { stiffness } from "../motion";
import { Store } from "../store";
import { candleAt, digitsOf, fitting, inSight, kept, latest, leftOf, limitsOf, panned, type Range, type Viewport, zoomed, zooms } from "./scales";

export type Phase = { kind: "loading" } | { kind: "live" } | { kind: "old"; since: number } | { kind: "failed" };

interface ChartState {
  /** The one that is picked. `shown` is the one the candles are of, until the others have come. */
  span: CandleSpan;
  shown: CandleSpan;
  phase: Phase;
  candles: readonly Candle[];
  /** Room for the prices on the right. A coin worth a thousandth of a cent needs more. */
  axis: number;
  drawings: readonly ChartDrawing[];
  /** The candle under a finger that is held. */
  held: { candle: number; y: number } | null;
  /** From when to when, as of the last time it stood still. For those who can't see it. */
  seen: readonly [number, number] | null;
}

type Motion =
  | { kind: "none" | "dragged" }
  /** Let go of while it moved, in points a second. */
  | { kind: "flung"; speed: number }
  /** Back to where it may be, or back to the newest. In places and points a second. */
  | { kind: "settling"; to: Viewport; edgeSpeed: number; zoomSpeed: number };

interface Series {
  candles: readonly Candle[];
  readAt: number;
  /** Nothing older to get. */
  isWhole: boolean;
}

const first = 300, more = 300;
export const pricesOf = ({ shape }: ChartDrawing): number[] => {
  switch (shape.kind) {
    case "level": return [shape.price];
    case "zone": return [shape.low, shape.high];
    case "line": return [shape.from.price, shape.to.price];
    case "marker": return [shape.at.price];
    case "plan": return [shape.entry, shape.stop, shape.target];
  }
};

/**
 * One chart: its candles for every timeframe, what part of them is in sight, and what is drawn over them. The card and the full screen show the same one, so a
 * pan or a zoom in one is there in the other. What changes with every frame is not in its state: only the canvas reads that.
 */
export class CandleChart extends Store<ChartState> {
  readonly ask: ChartAsk;
  view: Viewport = latest(0);
  prices: Range = [0, 1];
  /** From nothing to 1 while new drawings come in. */
  reveal = 1;
  width = 300;
  private readonly source: CandleSource | null;
  private readonly series = new Map<CandleSpan, Series>();
  private readonly painters = new Set<() => void>();
  private motion: Motion = { kind: "none" };
  private frame = 0;
  private last: number | null = null;
  private isLoadingOlder = false;
  private noOlderBefore = 0;
  private watchers = 0;
  private work: AbortController | null = null;

  constructor(ask: ChartAsk, source: CandleSource | null) {
    super({ span: ask.span, shown: ask.span, phase: { kind: "loading" }, candles: [], axis: 56, drawings: ask.drawings.slice(0, 6), held: null, seen: null });
    this.ask = ask;
    this.source = source;
  }

  get newest(): Candle | undefined {
    return this.state.candles.at(-1);
  }
  private get count(): number {
    return this.state.candles.length;
  }

  // Candles

  /** While it is on the page. `paint` is called once for every frame that looks different. */
  watch(paint: () => void): () => void {
    this.painters.add(paint);
    this.watchers += 1;
    if (this.watchers === 1) this.run();
    this.wake();
    return () => {
      this.painters.delete(paint);
      this.watchers -= 1;
      if (this.watchers === 0) this.close();
    };
  }
  close(): void {
    this.work?.abort();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.last = null;
    if (this.motion.kind !== "none") {
      this.motion = { kind: "none" };
      this.view = kept(this.view, this.count, this.width);
    }
    this.reveal = 1;
  }

  private run(): void {
    this.work?.abort();
    void this.keepFresh((this.work = new AbortController()).signal);
  }
  private async keepFresh(signal: AbortSignal): Promise<void> {
    if (!this.source) return this.set({ phase: { kind: "failed" } });
    const { span } = this.state;
    while (!signal.aborted) {
      await this.load(span, this.source, signal);
      // The newest candle is still open. On a long one a minute changes little.
      const wait = this.state.phase.kind === "live" ? (span === "15m" ? 10_000 : 20_000) : 5_000;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
    }
  }
  private async load(span: CandleSpan, source: CandleSource, signal: AbortSignal): Promise<void> {
    const known = this.series.get(span)?.candles ?? [], newest = known.at(-1);
    // Enough to close a gap after the app was away.
    const missed = newest ? Math.max(2, Math.trunc((Date.now() - newest.time) / 1000 / spanSeconds[span]) + 2) : first;
    const fresh = await source.candles(this.ask, span, null, Math.min(missed, first), signal).catch(() => null);
    if (signal.aborted || span !== this.state.span) return;
    const start = fresh?.[0]?.time;
    if (!fresh || start === undefined) {
      this.set(known.length === 0 ? { candles: [], phase: { kind: "failed" } } : { phase: { kind: "old", since: this.series.get(span)!.readAt } });
      return this.wake();
    }
    // A gap too long to close in one go: start over.
    const candles = [...(missed > first ? [] : known.filter(({ time }) => time < start)), ...fresh];
    this.series.set(span, { candles, readAt: Date.now(), isWhole: this.series.get(span)?.isWhole ?? false });
    this.show(candles, known.length === 0);
  }

  private show(now: readonly Candle[], isFirst: boolean): void {
    const isAtEnd = this.view.edge >= this.count, added = now.length - this.count, newest = now.at(-1);
    this.set({ candles: now, shown: this.state.span, phase: { kind: "live" }, axis: newest && digitsOf(newest.close) > 5 ? 76 : 56 });
    if (isFirst) {
      this.view = latest(now.length, this.view.spacing);
      return this.fit(true);
    }
    // A new candle pushes the others on, unless somebody is looking further back.
    if (added !== 0 && isAtEnd) this.view = { ...this.view, edge: this.view.edge + added };
    this.fit();
  }

  pick(next: CandleSpan): void {
    if (next === this.state.span) return;
    this.motion = { kind: "none" };
    const known = this.series.get(next)?.candles ?? [];
    // What was there stays, dimmed, until the other one has come.
    if (known.length === 0) this.set({ span: next, held: null, phase: { kind: "loading" } });
    else {
      this.set({ span: next, held: null, candles: known, shown: next, phase: { kind: "live" } });
      this.view = latest(known.length);
      this.fit(true);
    }
    if (this.watchers > 0) this.run();
  }
  retry(): void {
    this.set({ phase: { kind: "loading" } });
    this.run();
  }

  private async loadOlder(): Promise<void> {
    const { source } = this, { shown, span, candles } = this.state, oldest = candles[0]?.time;
    if (!source || this.isLoadingOlder || shown !== span || this.noOlderBefore > Date.now() || this.series.get(span)?.isWhole !== false || oldest === undefined || leftOf(this.view, this.width) >= 60) return;
    this.isLoadingOlder = true;
    const older = await source.candles(this.ask, span, oldest, more).catch(() => null);
    this.isLoadingOlder = false;
    // Not again with every frame when nobody answers.
    if (!older) return void (this.noOlderBefore = Date.now() + 4_000);
    const before = older.filter(({ time }) => time < oldest), known = this.series.get(span)!;
    this.series.set(span, { ...known, isWhole: before.length === 0, candles: [...before, ...known.candles] });
    if (span !== this.state.span || before.length === 0) return;
    // They come in on the left, and what is in sight stays where it is.
    const { held } = this.state, by = before.length;
    this.view = { ...this.view, edge: this.view.edge + by };
    if (this.motion.kind === "settling") this.motion = { ...this.motion, to: { ...this.motion.to, edge: this.motion.to.edge + by } };
    this.set({ candles: [...before, ...this.state.candles], held: held && { ...held, candle: held.candle + by } });
    this.fit();
  }

  // Drawings

  /** The whole set, so an empty one wipes the chart clean. */
  draw(next: readonly ChartDrawing[]): void {
    this.set({ drawings: next.slice(0, 6) });
    this.reveal = reducedMotion() ? 1 : 0;
    this.fit();
    this.wake();
  }

  // Fingers

  fits(width: number): void {
    if (width <= 0 || width === this.width) return;
    const isAtEnd = this.view.edge >= this.count;
    this.width = width;
    if (!isAtEnd) this.view = kept(this.view, this.count, width);
    this.fit(true);
  }
  grab(): void {
    this.motion = { kind: "dragged" };
    if (this.state.held) this.set({ held: null });
  }
  drag(by: number): void {
    const { view, width } = this, [low, high] = limitsOf(view, this.count, width), over = Math.max(view.edge - high, low - view.edge, 0) * view.spacing;
    // Past the end it gets harder to pull.
    this.view = panned(view, by * (1 - Math.min(over / (width * 0.5), 0.95)) ** 2);
    this.changed();
  }
  letGo(speed: number): void {
    const home = kept(this.view, this.count, this.width);
    if (home !== this.view) return this.settle(home);
    this.motion = Math.abs(speed) > 80 ? { kind: "flung", speed } : { kind: "none" };
    if (this.motion.kind === "none") this.stand();
    this.wake();
  }
  /** Returns false at either end of the zoom. */
  zoom(scale: number, x: number): boolean {
    this.motion = { kind: "dragged" };
    this.view = kept(zoomed(this.view, scale, Math.min(x, this.width), this.width), this.count, this.width);
    this.changed();
    return this.view.spacing > zooms.least && this.view.spacing < zooms.most;
  }
  /** Back to the newest candle and the usual size. */
  reset(): void {
    this.settle(latest(this.count));
  }
  hold(x: number, y: number): void {
    this.motion = { kind: "none" };
    const candle = candleAt(this.view, x, this.width, this.count), { held } = this.state;
    if (candle === null || (held?.candle === candle && held.y === y)) return;
    this.set({ held: { candle, y } });
    this.wake();
  }
  release(): void {
    if (!this.state.held) return;
    this.set({ held: null });
    this.wake();
  }
  /** For who has no finger on it: one candle on or back. */
  step(by: number): void {
    if (this.count === 0) return;
    const now = this.state.held?.candle ?? this.count - 1;
    this.set({ held: { candle: Math.min(Math.max(now + by, 0), this.count - 1), y: -1 } });
    this.wake();
  }

  // Frames

  private changed(): void {
    this.fit();
    this.wake();
    void this.loadOlder();
  }
  private get target(): Range | null {
    return fitting(this.state.candles, inSight(this.view, this.width, this.count), this.state.drawings.flatMap(pricesOf));
  }
  /** The prices follow what is in sight. Softly, or a tall candle at the edge makes the whole chart jump. */
  private fit(isAtOnce = false): void {
    const { target } = this;
    if (target && (isAtOnce || reducedMotion())) {
      this.prices = target;
      this.stand();
    }
    this.wake();
  }
  private settle(to: Viewport): void {
    if (reducedMotion()) {
      this.view = to;
      this.motion = { kind: "none" };
      this.changed();
      return this.stand();
    }
    this.motion = { kind: "settling", to, edgeSpeed: 0, zoomSpeed: 0 };
    this.wake();
  }
  private stand(): void {
    const [from, to] = inSight(this.view, this.width, this.count), { candles, seen } = this.state;
    const now = to > from ? ([candles[from]!.time, candles[to - 1]!.time] as const) : null;
    if (now?.[0] !== seen?.[0] || now?.[1] !== seen?.[1]) this.set({ seen: now });
  }

  private wake(): void {
    if (this.frame !== 0 || this.watchers === 0) return;
    const step = (now: number) => {
      const seconds = Math.min(Math.max((now - (this.last ?? now - 16)) / 1000, 0), 1 / 30);
      this.last = now;
      const isMoving = this.move(seconds);
      this.frame = isMoving ? requestAnimationFrame(step) : 0;
      for (const paint of this.painters) paint();
      if (isMoving) return;
      this.last = null;
      this.stand();
    };
    this.frame = requestAnimationFrame(step);
  }
  /** Moves everything that moves by itself. False once nothing does. */
  private move(seconds: number): boolean {
    const { motion } = this;
    let isMoving = false;
    if (motion.kind === "flung") {
      // As a scroll view slows down.
      const speed = motion.speed * 0.998 ** (seconds * 1000);
      this.view = panned(this.view, speed * seconds);
      const home = kept(this.view, this.count, this.width);
      if (home !== this.view) this.motion = { kind: "settling", to: home, edgeSpeed: -speed / this.view.spacing, zoomSpeed: 0 };
      else this.motion = Math.abs(speed) > 10 ? { kind: "flung", speed } : { kind: "none" };
      void this.loadOlder();
      isMoving = true;
    } else if (motion.kind === "settling") {
      const { to } = motion, edge = spring(this.view.edge, to.edge, motion.edgeSpeed, seconds), zoom = spring(this.view.spacing, to.spacing, motion.zoomSpeed, seconds);
      const isThere = Math.abs(edge.value - to.edge) * this.view.spacing < 0.3 && Math.abs(zoom.value - to.spacing) < 0.01;
      this.view = isThere ? to : { edge: edge.value, spacing: zoom.value };
      this.motion = isThere ? { kind: "none" } : { ...motion, edgeSpeed: edge.speed, zoomSpeed: zoom.speed };
      isMoving = true;
    }
    const { target, prices: [low, high] } = this;
    if (target && (target[0] !== low || target[1] !== high)) {
      const share = 1 - Math.exp(-seconds / 0.06), next = [low + (target[0] - low) * share, high + (target[1] - high) * share] as const;
      const isThere = Math.abs(next[0] - target[0]) + Math.abs(next[1] - target[1]) < (target[1] - target[0]) * 0.001;
      this.prices = isThere || next[0] >= next[1] ? target : next;
      isMoving = true;
    }
    if (this.reveal < 1) {
      this.reveal = Math.min(1, this.reveal + seconds / 0.45);
      isMoving = true;
    }
    return isMoving;
  }
}

/** The app's one spring, worked out exactly for one frame. */
function spring(value: number, to: number, speed: number, seconds: number): { value: number; speed: number } {
  const away = value - to, push = speed + stiffness * away, fade = Math.exp(-stiffness * seconds);
  return { value: to + (away + push * seconds) * fade, speed: (speed - stiffness * push * seconds) * fade };
}
