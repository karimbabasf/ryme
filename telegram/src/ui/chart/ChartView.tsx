import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Candle, candleSpans, type CandleSpan, spanSeconds } from "../../agent/contract";
import { dateFormat, dollars, signedPercent, time, tint } from "../format";
import { glide } from "../glide";
import { t, tn, tp } from "../i18n";
import { CoinIcon } from "../kit/CoinIcon";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import { Segments } from "../kit/Segments";
import { useBack } from "../shell";
import { useStore } from "../store";
import type { CandleChart } from "./candles";
import { drawChart, readable } from "./canvas";
import { fingersOn } from "./fingers";

/** The candles with every gesture on them, and what stands there while there are none. */
export function ChartView({ chart, isBig = false }: { chart: CandleChart; isBig?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), pad = useRef<HTMLDivElement>(null);
  const phase = useStore(chart, (s) => s.phase), axis = useStore(chart, (s) => s.axis), span = useStore(chart, (s) => s.span), hasCandles = useStore(chart, (s) => s.candles.length > 0);
  const held = useStore(chart, (s) => s.held), seen = useStore(chart, (s) => s.seen);
  useEffect(() => {
    const element = canvas.current!, context = element.getContext("2d")!, root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    // The prices have so much room and no more.
    const look = { ground: isBig ? "#ffffff" : "#f4f4f5", isBig, size: root >= 22 ? 13.2 : 11 };
    let size = { width: 0, height: 0 };
    const paint = () => {
      if (size.width > 0) drawChart(context, size, chart, look);
    };
    const fit = () => {
      const { clientWidth: width, clientHeight: height } = element, sharp = Math.min(3, devicePixelRatio || 1);
      size = { width, height };
      element.width = Math.round(width * sharp);
      element.height = Math.round(height * sharp);
      context.setTransform(sharp, 0, 0, sharp, 0, 0);
      chart.fits(width - chart.state.axis);
      paint();
    };
    const unwatch = chart.watch(paint), watch = new ResizeObserver(fit);
    watch.observe(element);
    fit();
    // Numbers drawn before the type is there are in another one, and stay so.
    void document.fonts.load("500 11px Geist").then(paint, () => undefined);
    return () => {
      watch.disconnect();
      unwatch();
    };
  }, [chart, isBig]);
  useEffect(() => {
    if (canvas.current!.clientWidth > 0) chart.fits(canvas.current!.clientWidth - axis);
  }, [chart, axis]);
  useEffect(() => fingersOn(pad.current!, chart), [chart]);
  const spoken = spokenOf(chart, held?.candle ?? null, seen);
  return (
    <div className="candles" data-big={isBig || undefined} data-phase={phase.kind}>
      <canvas ref={canvas} aria-hidden="true" />
      {/* Over the prices and times too: one finger of a pinch often lands there. */}
      <div
        ref={pad} className="candles-pad" data-pulls="" data-testid="candles" role="slider" tabIndex={0} aria-label={t("{coin} candles, {span}", { coin: chart.ask.name, span })} aria-valuenow={held?.candle ?? chart.state.candles.length} aria-valuetext={spoken} hidden={!hasCandles || undefined}
        onBlur={() => chart.release()}
        onKeyDown={(event) => {
          const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
          if (event.key === "Home" || event.key === "End") (chart.release(), chart.reset());
          if (!by) return;
          event.preventDefault();
          chart.step(by);
        }}
      />
      {phase.kind === "loading" && !hasCandles && <span className="candles-wait" role="status" aria-label={t("Loading")}><Cubes size={40} isWorking /></span>}
      {phase.kind === "failed" && (
        <button type="button" className="candles-wait" data-testid="candles-retry" onClick={() => chart.retry()}>
          {t("No candles right now.")}
          <b>{t("Try again")}</b>
        </button>
      )}
    </div>
  );
}

const moment = (date: number): string => dateFormat({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
function spokenOf(chart: CandleChart, held: number | null, seen: readonly [number, number] | null): string {
  const { candles, phase } = chart.state, candle = (held === null ? undefined : candles[held]) ?? candles.at(-1);
  if (!candle) return phase.kind === "failed" ? t("No candles right now.") : t("Loading");
  const values = { time: moment(candle.time), open: dollars(candle.open), high: dollars(candle.high), low: dollars(candle.low), close: dollars(candle.close) };
  return held === null && seen
    ? t("From {start} to {end}. {time}. Open {open}, high {high}, low {low}, close {close}", { start: moment(seen[0]), end: moment(seen[1]), ...values })
    : t("{time}. Open {open}, high {high}, low {low}, close {close}", values);
}

/** Over the last 24 hours, or over the last week on a chart of weeks. */
export function changeOf(candles: readonly Candle[], shown: CandleSpan): number | null {
  const last = candles.at(-1);
  if (!last || candles.length < 2) return null;
  const then = last.time - (shown === "1W" ? spanSeconds["1W"] : 86_400) * 1000, start = candles.findLast(({ time }) => time <= then)?.close;
  return start && start > 0 ? last.close / start - 1 : null;
}

/** What it is, what it costs, and how to see more of it. While a candle is held, its own numbers stand here instead. `today` is the coin's day, the same number as in the list. */
export function ChartHeader({ chart, today, children }: { chart: CandleChart; today: number | null; children: ReactNode }) {
  const { candles, held, phase, shown } = useStore(chart, (s) => s), candle = held ? candles[held.candle] : undefined, last = candles.at(-1);
  const isDay = shown !== "1W" && today !== null, change = isDay ? today : changeOf(candles, shown);
  return (
    <div className="talk-row chart-head">
      {candle ? (
        <HeldCandle candle={candle} span={shown} />
      ) : (
        <>
          <span className="talk-coin"><CoinIcon coin={{ symbol: chart.ask.symbol }} /></span>
          <span className="talk-price">
            <span className="talk-amount" data-testid="chart-price">{last ? dollars(last.close) : "\u00a0"}</span>
            <span className="talk-caption talk-stranger">
              {chart.ask.symbol}{" "}
              {/* A candle of a day ends where the next begins, so by days this is since midnight. */}
              {phase.kind === "old" ? t("from {time}", { time: time(new Date(phase.since)) }) : change !== null && changeLine(<span className={tint(change)}>{signedPercent(change)}</span>, isDay || shown === "1D" ? "day" : shown === "1W" ? "week" : "hours")}
            </span>
          </span>
        </>
      )}
      {children}
    </div>
  );
}

const changeLine = (change: ReactNode, over: "day" | "week" | "hours"): ReactNode =>
  over === "day" ? tn("{change} today", { change }) : over === "week" ? tn("{change} this week", { change }) : tn("{change} in 24 hours", { change });

const longDay = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const, wholeDay = { month: "short", day: "numeric", year: "numeric" } as const;
function HeldCandle({ candle, span }: { candle: Candle; span: CandleSpan }) {
  return (
    <span className="talk-price" data-testid="held-candle">
      <span className="talk-caption">{dateFormat(spanSeconds[span] < 86_400 ? longDay : wholeDay).format(candle.time)}</span>
      <span className={`candle-numbers ${candle.close >= candle.open ? "rise" : "fall"}`}>
        {([["open", t("candle|O"), candle.open], ["high", t("candle|H"), candle.high], ["low", t("candle|L"), candle.low], ["close", t("candle|C"), candle.close]] as const).map(([key, name, value]) => (
          <span key={key}><i>{name}</i> {readable(value)}</span>
        ))}
      </span>
    </span>
  );
}

const spokenSpan = (span: CandleSpan): string => {
  switch (span) {
    case "15m": return tp(15, { one: "{count} minute", other: "{count} minutes" });
    case "1H": return tp(1, { one: "{count} hour", other: "{count} hours" });
    case "4H": return tp(4, { one: "{count} hour", other: "{count} hours" });
    case "1D": return tp(1, { one: "{count} day", other: "{count} days" });
    case "1W": return tp(1, { one: "{count} week", other: "{count} weeks" });
  }
};
export function SpanPicker({ chart }: { chart: CandleChart }) {
  const span = useStore(chart, (s) => s.span);
  return <Segments className="spans" label={t("Length of a candle")} options={candleSpans} value={span} spoken={spokenSpan} onPick={(next) => chart.pick(next)} />;
}

/** Every line on the chart, with the one reason it is there. */
export function DrawingReasons({ chart }: { chart: CandleChart }) {
  const drawings = useStore(chart, (s) => s.drawings);
  return (
    <ol className="reasons">
      {drawings.map(({ id, label, reason }, i) => (
        <li key={id}>
          <span className="reason-number">{i + 1}</span>
          <span className="talk-stranger">
            <b>{label}</b>
            {reason && <span className="dim">{reason}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The whole phone for one chart. */
export function ChartFull({ chart, today, close }: { chart: CandleChart; today: number | null; close: () => void }) {
  const hasDrawings = useStore(chart, (s) => s.drawings.length > 0), [showsWhy, setShowsWhy] = useState(false), page = useRef<HTMLDivElement>(null);
  useBack(close);
  useEffect(() => {
    const frame = document.getElementById("frame"), before = document.activeElement as HTMLElement | null;
    if (frame) frame.inert = true;
    page.current?.focus({ preventScroll: true });
    return () => {
      if (frame) frame.inert = false;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div ref={page} className="chart-full" role="dialog" aria-modal="true" aria-label={t("{coin} chart", { coin: chart.ask.name })} tabIndex={-1} data-glide="chart-full" data-enter="sheet" data-leave="sheet" data-testid="chart-full">
      <ChartHeader chart={chart} today={today}>
        <button type="button" className="round" aria-label={t("Close")} data-testid="chart-close" onClick={close}>
          <Icon name="close" size={20} />
        </button>
      </ChartHeader>
      <ChartView chart={chart} isBig />
      {hasDrawings && (
        <div className="chart-why">
          <button type="button" className="talk-fold-line" aria-expanded={showsWhy} data-testid="chart-why" onClick={() => glide(() => setShowsWhy(!showsWhy))}>
            {t("Why")}
            <Icon name="chevronDown" size={18} />
          </button>
          {showsWhy && <div className="scroller chart-reasons" data-enter="fade" data-enter-wait={90} data-leave="quick"><DrawingReasons chart={chart} /></div>}
        </div>
      )}
      <SpanPicker chart={chart} />
    </div>,
    document.getElementById("sheets")!,
  );
}
