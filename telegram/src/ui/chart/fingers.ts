import { pick, tap, warned } from "../shell";
import type { CandleChart } from "./candles";

/** Shorter than this, a slow careful drag is taken for a hold. */
const holds = 250;
const slips = 8;
const twice = 300;

interface Finger {
  x: number;
  y: number;
}

/**
 * Every gesture of the chart: a sideways drag, a pinch, a hold for one candle, two taps to go back. An up or down drag is the chat's, and the browser's own
 * (`touch-action: pan-y`). Once the chart has a finger, the page does not go along with it.
 */
export function fingersOn(pad: HTMLElement, chart: CandleChart): () => void {
  const fingers = new Map<number, Finger>();
  let mode: "none" | "waiting" | "pan" | "pinch" | "hold" = "none";
  let timer: ReturnType<typeof setTimeout> | undefined, start: Finger = { x: 0, y: 0 }, tapped = 0, hasMoved = false, isAtEnd = false;
  /** The last places of the finger, to know how fast it was let go of. */
  let trail: { x: number; at: number }[] = [];

  const inPad = (event: PointerEvent): Finger => {
    const { left, top } = pad.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const pair = () => {
    const [a, b] = [...fingers.values()] as [Finger, Finger];
    return { apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), middle: (a.x + b.x) / 2 };
  };
  const speed = () => {
    const now = performance.now(), some = trail.filter(({ at }) => now - at < 100), [first, last] = [some[0], some.at(-1)];
    return first && last && last.at > first.at ? ((last.x - first.x) / (last.at - first.at)) * 1000 : 0;
  };

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const place = inPad(event);
    fingers.set(event.pointerId, place);
    clearTimeout(timer);
    if (fingers.size === 2 && mode !== "hold") {
      mode = "pinch";
      hasMoved = true;
      isAtEnd = false;
      chart.grab();
      for (const id of fingers.keys()) pad.setPointerCapture(id);
      return;
    }
    if (fingers.size > 1) return;
    mode = "waiting";
    hasMoved = false;
    start = place;
    trail = [];
    timer = setTimeout(() => {
      mode = "hold";
      hasMoved = true;
      tap();
      pad.setPointerCapture(event.pointerId);
      chart.hold(start.x, start.y);
    }, holds);
  };
  const move = (event: PointerEvent) => {
    const was = fingers.get(event.pointerId);
    if (!was) return;
    const before = mode === "pinch" ? pair() : null, place = inPad(event);
    fingers.set(event.pointerId, place);
    if (mode === "waiting") {
      const [dx, dy] = [Math.abs(place.x - start.x), Math.abs(place.y - start.y)];
      if (Math.max(dx, dy) < slips) return;
      clearTimeout(timer);
      hasMoved = true;
      if (dx <= dy) return void (mode = "none");
      mode = "pan";
      pad.setPointerCapture(event.pointerId);
      chart.grab();
      return chart.drag(place.x - start.x);
    }
    if (mode === "pan") {
      trail.push({ x: place.x, at: performance.now() });
      if (trail.length > 8) trail.shift();
      chart.drag(place.x - was.x);
    } else if (mode === "pinch" && before) {
      const now = pair();
      chart.drag(now.middle - before.middle);
      const goesOn = chart.zoom(now.apart / before.apart, now.middle);
      if (!goesOn && !isAtEnd) warned();
      isAtEnd = !goesOn;
    } else if (mode === "hold") {
      const last = chart.state.held?.candle;
      chart.hold(place.x, place.y);
      if (chart.state.held?.candle !== last) pick();
    }
  };
  const up = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId)) return;
    clearTimeout(timer);
    if (mode === "pinch" && fingers.size === 1) {
      // The other finger goes on with the drag.
      mode = "pan";
      trail = [];
      return;
    }
    if (fingers.size > 0) return;
    if (mode === "pan") chart.letGo(event.type === "pointercancel" ? 0 : speed());
    else if (mode === "pinch") chart.letGo(0);
    else if (mode === "hold") chart.release();
    else if (!hasMoved && event.type === "pointerup") {
      const now = performance.now();
      if (now - tapped < twice) {
        tap();
        chart.reset();
        tapped = 0;
      } else tapped = now;
    }
    mode = "none";
  };
  /** On a Mac two fingers on the trackpad do what one does on the glass. */
  const wheel = (event: WheelEvent) => {
    const { left } = pad.getBoundingClientRect();
    if (event.ctrlKey) {
      event.preventDefault();
      chart.zoom(Math.exp(-event.deltaY / 100), event.clientX - left);
    } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      event.preventDefault();
      chart.grab();
      chart.drag(-event.deltaX);
    } else return;
    clearTimeout(timer);
    timer = setTimeout(() => chart.letGo(0), 120);
  };
  const stay = (event: TouchEvent) => {
    if (event.cancelable && (event.touches.length > 1 || mode === "pan" || mode === "pinch" || mode === "hold")) event.preventDefault();
  };
  const menu = (event: Event) => event.preventDefault();

  pad.addEventListener("pointerdown", down);
  pad.addEventListener("pointermove", move);
  pad.addEventListener("pointerup", up);
  pad.addEventListener("pointercancel", up);
  pad.addEventListener("wheel", wheel, { passive: false });
  pad.addEventListener("touchstart", stay, { passive: false });
  pad.addEventListener("touchmove", stay, { passive: false });
  pad.addEventListener("contextmenu", menu);
  return () => {
    clearTimeout(timer);
    pad.removeEventListener("pointerdown", down);
    pad.removeEventListener("pointermove", move);
    pad.removeEventListener("pointerup", up);
    pad.removeEventListener("pointercancel", up);
    pad.removeEventListener("wheel", wheel);
    pad.removeEventListener("touchstart", stay);
    pad.removeEventListener("touchmove", stay);
    pad.removeEventListener("contextmenu", menu);
    chart.release();
  };
}
