import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ChartRange, PricePoint } from "../../wallet";
import { dateFormat, dollars, signedPercent } from "../format";
import { reducedMotion } from "../glide";
import { count, heights } from "./heights";
import { draw, springSpan, stiffness } from "../motion";
import { t } from "../i18n";
import { pick } from "../shell";

const usual = 122;
/** Room above and below the line for its own width and the dot. */
const pad = 8;

export const spokenRange = (range: ChartRange): string =>
  ({ "1H": t("Past hour"), "1D": t("Past day"), "1W": t("Past week"), "1M": t("Past month"), "1Y": t("Past year") })[range];
const within = (range: ChartRange): string =>
  ({ "1H": t("past hour"), "1D": t("past day"), "1W": t("past week"), "1M": t("past month"), "1Y": t("past year") })[range];

/** From the start of the range to the point under the finger, or to now. */
export function changeOver(points: PricePoint[] | undefined, at: PricePoint | null): number | null {
  const first = points?.[0]?.price;
  const last = (at ?? points?.at(-1))?.price;
  return first && last ? last / first - 1 : null;
}

const formats: Record<ChartRange, Intl.DateTimeFormatOptions> = {
  "1H": { hour: "numeric", minute: "2-digit" },
  "1D": { hour: "numeric", minute: "2-digit" },
  "1W": { weekday: "short", hour: "numeric", minute: "2-digit" },
  "1M": { month: "short", day: "numeric" },
  "1Y": { month: "short", day: "numeric", year: "numeric" },
};
export const chartTime = (range: ChartRange, date: Date): string => dateFormat(formats[range]).format(date);

const yOf = (level: number, height: number) => pad + (1 - level) * (height - pad * 2);

/** A soft curve through every sample: the middle of each pair is on the line, the sample itself bends it. */
function curve(levels: number[], width: number, height: number): string {
  const x = (i: number) => (i / (count - 1)) * width;
  const y = (i: number) => yOf(levels[i]!, height);
  let path = `M0 ${y(0).toFixed(1)}`;
  for (let i = 1; i < count - 1; i++) {
    const middle = (y(i) + y(i + 1)) / 2;
    path += `Q${x(i).toFixed(1)} ${y(i).toFixed(1)} ${((x(i) + x(i + 1)) / 2).toFixed(1)} ${middle.toFixed(1)}`;
  }
  return `${path}L${width.toFixed(1)} ${y(count - 1).toFixed(1)}`;
}

interface Props {
  name: string;
  range: ChartRange;
  /** The share of the price that the whole height stands for at the very least, so that a dollar coin does not look like a crash. */
  least: number;
  points: PricePoint[] | null;
  tint: string;
  failed: boolean;
  retry: () => void;
  scrub: PricePoint | null;
  /** Less on a card in the chat. */
  height?: number;
  onScrub: (point: PricePoint | null) => void;
}

/** The price line. It draws in once, then bends to each new range. Drag sideways to read a price. */
export function PriceChart({ name, range, least, points, tint, failed, retry, scrub, height = usual, onScrub }: Props) {
  // The one on Home stays under the card in the chat, and two with one name would share it.
  const id = useId().replace(/\W/g, "");
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  const lines = useRef<(SVGPathElement | null)[]>([]);
  const area = useRef<SVGPathElement>(null);
  const shown = useRef<number[] | null>(null);
  const frame = useRef(0);
  // The card's inside on a phone. Reading it here would lay the page out twice in the frame that opens the card.
  const [width, setWidth] = useState(() => Math.min(innerWidth, 480) - 80);
  const [touched, setFinger] = useState<number | null>(null);
  // Under a new line the finger has read nothing yet.
  const finger = scrub ? touched : null;

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!points || width === 0) return;
    const goal = heights(points, least);
    const paint = (levels: number[]) => {
      shown.current = levels;
      const path = curve(levels, width, height);
      for (const line of lines.current) line?.setAttribute("d", path);
      area.current?.setAttribute("d", `${path}V${height}H0Z`);
      if (dot.current) dot.current.style.transform = `translate(${width}px, ${yOf(levels[count - 1]!, height)}px)`;
    };
    const from = shown.current;
    if (!from) {
      paint(goal);
      if (!reducedMotion()) drawIn(plot.current!, dot.current!, goal, width, height);
      return;
    }
    if (reducedMotion()) return paint(goal);
    // One spring for the whole line. A new range takes over from the shape that is on screen.
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const t = (now - start) / 1000;
      const left = t >= springSpan ? 0 : (1 + stiffness * t) * Math.exp(-stiffness * t);
      paint(goal.map((level, i) => level + (from[i]! - level) * left));
      if (left > 0) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [points, width, least, height]);

  const read = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !points || points.length < 2) return;
    const share = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setFinger(share);
    onScrub(points[Math.round(share * (points.length - 1))]!);
  };
  const release = () => {
    setFinger(null);
    onScrub(null);
  };
  const drag = useSidewaysDrag(read, release);

  const step = (by: number) => {
    if (!points) return;
    const last = points.length - 1;
    const now = scrub ? points.indexOf(scrub) : last;
    const next = Math.min(last, Math.max(0, now + by));
    setFinger(next / last);
    onScrub(points[next]!);
  };

  if (failed) {
    return (
      <button type="button" className="chart chart-failed" onClick={retry}>
        {t("Can't load the chart. Tap to try again.")}
      </button>
    );
  }
  const x = finger === null ? 0 : finger * width;
  const level = finger === null ? 0 : levelAt(shown.current, finger);
  return (
    <div
      ref={box}
      className={`chart ${tint}`}
      data-testid="chart"
      data-ready={points !== null || undefined}
      data-reading={finger !== null || undefined}
      role="slider"
      tabIndex={0}
      aria-label={t("{coin} price chart, {range}", { coin: name, range: within(range) })}
      aria-valuemin={0}
      aria-valuemax={(points?.length ?? 1) - 1}
      aria-valuenow={scrub && points ? points.indexOf(scrub) : (points?.length ?? 1) - 1}
      aria-valuetext={summary(points, scrub, range)}
      onBlur={release}
      onKeyDown={(event) => {
        const by = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -8 : event.key === "ArrowRight" || event.key === "ArrowUp" ? 8 : 0;
        if (by === 0) return;
        event.preventDefault();
        step(by);
      }}
      {...drag}
    >
      <div ref={plot} className="plot">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <defs>
            <linearGradient id={`fade-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.13" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <clipPath id={`read-${id}`}>
              <rect x={-9} y={-9} height={height + 18} width={finger === null ? width + 18 : x + 9} />
            </clipPath>
          </defs>
          <path ref={area} className="chart-area" style={{ fill: `url(#fade-${id})` }} />
          <path className="chart-rest" ref={(p) => void (lines.current[0] = p)} />
          <path className="chart-line" clipPath={`url(#read-${id})`} ref={(p) => void (lines.current[1] = p)} />
        </svg>
      </div>
      <span ref={dot} className="chart-dot" />
      {finger !== null && (
        <>
          <span className="chart-hair" style={{ transform: `translateX(${x}px)` }} />
          <span className="chart-dot reading" style={{ transform: `translate(${x}px, ${yOf(level, height)}px)` }} />
        </>
      )}
    </div>
  );
}

function levelAt(levels: number[] | null, share: number): number {
  if (!levels) return 0;
  const spot = share * (count - 1);
  const left = Math.min(Math.floor(spot), count - 2);
  return levels[left]! + (levels[left + 1]! - levels[left]!) * (spot - left);
}

/** The line appears behind its own dot. */
function drawIn(plot: HTMLElement, dot: HTMLElement, levels: number[], width: number, height: number): void {
  const right = [100, 0].map((left) => `inset(-9px ${left}% -9px -9px)`);
  plot.animate({ clipPath: right }, { ...draw, fill: "backwards" });
  const way = levels.map((level, i) => `translate(${((i / (count - 1)) * width).toFixed(1)}px, ${yOf(level, height).toFixed(1)}px)`);
  dot.animate({ transform: way }, { ...draw, fill: "backwards" });
}

function summary(points: PricePoint[] | null, scrub: PricePoint | null, range: ChartRange): string {
  if (!points) return t("Loading");
  if (scrub) return `${chartTime(range, scrub.date)}, ${dollars(scrub.price)}`;
  const prices = points.map((p) => p.price);
  return t("{change}. Low {low}, high {high}", { change: signedPercent(changeOver(points, null) ?? 0), low: dollars(Math.min(...prices)), high: dollars(Math.max(...prices)) });
}

/** Starts only when the finger moves sideways, so the page still scrolls from on top of the chart. */
function useSidewaysDrag(read: (x: number) => void, release: () => void) {
  const start = useRef<{ id: number; x: number; y: number; isOn: boolean } | null>(null);
  useEffect(() => () => void (start.current = null), []);
  const end = () => {
    if (start.current?.isOn) {
      pick();
      release();
    }
    start.current = null;
  };
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, isOn: false };
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      const now = start.current;
      if (!now || now.id !== event.pointerId) return;
      if (!now.isOn) {
        const x = Math.abs(event.clientX - now.x);
        if (x < 4 || x <= Math.abs(event.clientY - now.y)) return;
        now.isOn = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        pick();
      }
      read(event.clientX);
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}
