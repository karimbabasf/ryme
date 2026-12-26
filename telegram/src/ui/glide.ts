import { flushSync } from "react-dom";
import { arriving, drift, leaving, springSpan, stiffness, still } from "./motion";

/**
 * Moves the page from one shape to the next on the app's one spring.
 *
 * `glide(change)` looks at the page, makes the change, looks again, and lets every part that exists on both sides
 * travel from where it was seen to where it now belongs. A glide that starts during another one takes over each part
 * where it is, with the speed it has. Everything runs as Web Animations on `transform`, `opacity` and, for cards, the
 * size of an empty box, so text and corners are never stretched.
 *
 * - `data-glide="key"`: one thing on both sides. It moves.
 * - `data-glide-as="box"`: a card's ground. Its edges travel.
 * - `data-glide-as="size"`: an icon or a number that also grows or shrinks, evenly.
 * - `data-glide-as="cross"`: like `size`, for a text that grows out of another one while that one fades.
 * - `data-glide-as="source"`: the text it grows out of. It does not travel itself.
 * - `data-enter`: fades in when it is new. `rise` and `drop` also move. `sheet` comes up from below the screen.
 * - `data-enter-wait`: milliseconds, when the usual wait is not right.
 * - `data-leave`: fades out when it is gone. `up` and `down` also move. `sheet` goes down. `quick` is gone before anything comes.
 * - `data-ride="key"`: whatever enters or leaves goes along with that part, so it never crosses what moves beside it.
 * - `data-within="key"`: shows only inside that card while the card's edges travel.
 */
export function glide(change: () => void): void {
  const before = look();
  stillAt = performance.now() + springSpan * 1000;
  flushSync(change);
  if (reducedMotion()) {
    stopAll();
    root().animate({ opacity: [0, 1] }, still);
    return;
  }
  play(before);
}

let stillAt = 0;
/** Resolves when nothing travels. New prices wait for it: digits that roll on the way look redrawn, and cost a frame. */
export async function settled(): Promise<void> {
  for (let left = stillAt - performance.now(); left > 0; left = stillAt - performance.now()) {
    await new Promise((resolve) => setTimeout(resolve, left));
  }
}

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Distance left to the goal, and how fast that changes. Pixels and pixels per second, or shares for a scale. */
interface Offset {
  from: number;
  speed: number;
}

interface Flight {
  animation: Animation;
  x: Offset;
  y: Offset;
  width: Offset;
  height: Offset;
}

interface Mark {
  element: HTMLElement;
  rect: DOMRect;
  speed: { x: number; y: number; width: number; height: number };
}

interface Gone {
  element: HTMLElement;
  rect: DOMRect;
  opacity: string;
  /** What it was seen through: it stays inside while it fades. */
  room: DOMRect | null;
  isOnPage: boolean;
}

interface Look {
  marks: Map<string, Mark>;
  entered: Set<Element>;
  leavers: Gone[];
}

const frames = 24;
/** Closer together at the start, where the spring bends most. */
const offset = Array.from({ length: frames + 1 }, (_, i) => (i / frames) ** 1.5);
const times = offset.map((share) => share * springSpan);
const decay = times.map((t) => Math.exp(-stiffness * t));
const none: Offset = { from: 0, speed: 0 };

const sample = (o: Offset, i: number): number =>
  i === frames ? 0 : (o.from + (o.speed + stiffness * o.from) * times[i]!) * decay[i]!;

function speedAt(o: Offset, t: number): number {
  const pull = o.speed + stiffness * o.from;
  return (pull - stiffness * (o.from + pull * t)) * Math.exp(-stiffness * t);
}

/** The same curve for a part that moves outside a glide: the page of the chat, for one. */
export { offset as springOffset, sample as springSample, speedAt as springSpeed };

const flights = new Map<HTMLElement, Flight>();
const arrivals = new Map<HTMLElement, Animation[]>();

const root = () => document.getElementById("root")!;

let ghosts: HTMLElement | null = null;
function ghostLayer(): HTMLElement {
  if (ghosts?.isConnected) return ghosts;
  ghosts = document.createElement("div");
  ghosts.className = "ghosts";
  ghosts.inert = true;
  ghosts.setAttribute("aria-hidden", "true");
  document.body.append(ghosts);
  return ghosts;
}

/** One clipped room for everything that left through the same opening. */
function ghostRoom(rooms: Map<string, HTMLElement>, rect: DOMRect | null): HTMLElement {
  if (!rect) return ghostLayer();
  const key = `${rect.left} ${rect.top} ${rect.width} ${rect.height}`;
  let room = rooms.get(key);
  if (!room) {
    room = document.createElement("div");
    room.className = "ghost-room";
    Object.assign(room.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    ghostLayer().append(room);
    rooms.set(key, room);
  }
  return room;
}

/** The same coin can be on the page and in the list behind it. Those are two things. */
const scoped = (element: Element, key: string) => (element.closest(".page") ? `page/${key}` : key);
const keyOf = (element: HTMLElement) => scoped(element, element.dataset.glide!);
/** What `data-ride` and `data-within` name. A part that left has lost its page, so its key was read before. */
const named = (key: string | undefined, isOnPage: boolean) => (key === undefined ? "" : isOnPage ? `page/${key}` : key);

const moverAbove = (element: Element) => element.parentElement?.closest<HTMLElement>("[data-glide]") ?? null;

function look(): Look {
  const marks = new Map<string, Mark>();
  const speeds = new Map<HTMLElement, { x: number; y: number }>();
  for (const element of root().querySelectorAll<HTMLElement>("[data-glide]")) {
    if (isAway(element)) continue;
    const above = moverAbove(element);
    const carried = (above && speeds.get(above)) || { x: 0, y: 0 };
    const flight = flights.get(element);
    const t = flight ? Number(flight.animation.currentTime ?? 0) / 1000 : 0;
    const own = flight
      ? { x: speedAt(flight.x, t), y: speedAt(flight.y, t), width: speedAt(flight.width, t), height: speedAt(flight.height, t) }
      : { x: 0, y: 0, width: 0, height: 0 };
    const speed = { ...own, x: own.x + carried.x, y: own.y + carried.y };
    speeds.set(element, speed);
    marks.set(keyOf(element), { element, rect: element.getBoundingClientRect(), speed });
  }
  const leavers: Gone[] = [];
  for (const element of root().querySelectorAll<HTMLElement>("[data-leave]")) {
    const rect = element.getBoundingClientRect();
    if (!isSeen(rect) || isAway(element)) continue;
    const room = element.closest(".scroller")?.getBoundingClientRect() ?? null;
    leavers.push({ element, rect, opacity: getComputedStyle(element).opacity, room, isOnPage: element.closest(".page") !== null });
  }
  return { marks, entered: new Set(root().querySelectorAll("[data-enter]")), leavers };
}

/** On the tab that is not in front. It is laid out, but nobody sees it come or go. */
const isAway = (element: Element) => element.closest("[data-away]") !== null;
const isSeen = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;

/** A sheet comes up with everything already on it. */
function comesWithSheet(element: Element, before: Look): boolean {
  const sheet = element.closest('[data-enter="sheet"]');
  return sheet !== null && !before.entered.has(sheet);
}

function stopAll(): void {
  for (const flight of flights.values()) flight.animation.cancel();
  flights.clear();
}

/** The edges of a card on their way, for what must stay inside it. */
interface Edges {
  rect: DOMRect;
  x: Offset;
  y: Offset;
  width: Offset;
  height: Offset;
}

function play(before: Look): void {
  stopAll();
  const movers = [...root().querySelectorAll<HTMLElement>("[data-glide]")].map((element) => ({ element, rect: element.getBoundingClientRect() }));
  const entering = [...root().querySelectorAll<HTMLElement>("[data-enter]")]
    .filter((element) => !before.entered.has(element) && element.dataset.enter !== "sheet" && !comesWithSheet(element, before))
    .map((element) => ({ element, rect: element.getBoundingClientRect() }));
  const keys = new Set(movers.map(({ element }) => keyOf(element)));
  const moved = new Map<HTMLElement, { x: Offset; y: Offset }>();
  const rides = new Map<string, Offset>();
  const cards = new Map<string, Edges>();

  for (const { element, rect } of movers) {
    const was = before.marks.get(keyOf(element));
    const above = moverAbove(element);
    const carried = (above && moved.get(above)) || { x: none, y: none };
    const style = element.dataset.glideAs;
    if (style === "source") continue;
    if (!was) {
      if (element.dataset.enter !== "sheet") continue;
      const y = { from: innerHeight - rect.top, speed: 0 };
      moved.set(element, { x: none, y });
      fly(element, none, y, none, none, "place");
      continue;
    }
    const scaled = style === "size" || style === "cross";
    const totalX = { from: was.rect.left - rect.left, speed: was.speed.x };
    const totalY = { from: was.rect.top - rect.top, speed: was.speed.y };
    if (element.dataset.glideEdge === "end") totalX.from = was.rect.right - rect.right;
    const x = { from: totalX.from - carried.x.from, speed: totalX.speed - carried.x.speed };
    const y = { from: totalY.from - carried.y.from, speed: totalY.speed - carried.y.speed };
    moved.set(element, { x: totalX, y: totalY });
    rides.set(keyOf(element), totalY);
    const width = { from: was.rect.width - rect.width, speed: was.speed.width };
    const height = { from: was.rect.height - rect.height, speed: was.speed.height };
    if (style === "box") {
      cards.set(keyOf(element), { rect, x: totalX, y: totalY, width, height });
      fly(element, x, y, width, height, "box");
    } else if (scaled) {
      const share = style === "cross" ? rect.height : rect.width;
      const grow = style === "cross" ? height : width;
      fly(element, x, y, none, { from: grow.from / share, speed: grow.speed / share }, "size");
      if (style === "cross" && was.element !== element) arrive(element, [element.animate({ opacity: [0, 1] }, leaving)]);
    } else {
      fly(element, x, y, none, none, "place");
    }
  }

  for (const { element, rect } of entering) {
    const key = element.dataset.glide && keyOf(element);
    const isOnPage = element.closest(".page") !== null;
    // What travels was never away.
    if (key && element.dataset.glideAs !== "source" && before.marks.has(key)) continue;
    const wait = Number(element.dataset.enterWait ?? arriving.wait);
    const started = [element.animate({ opacity: [0, 1] }, { duration: arriving.duration, easing: arriving.easing, delay: wait, fill: "backwards" })];
    const above = moverAbove(element);
    const carried = (above && moved.get(above)?.y) || none;
    // Most parts that ride already sit inside what they ride with.
    const ride = rides.get(named(element.dataset.ride, isOnPage));
    const way = element.dataset.enter;
    const shift: Offset = { from: way === "rise" ? drift : way === "drop" ? -drift : 0, speed: 0 };
    if (ride && ride !== carried) started.push(slide(element, (i) => sample(ride, i) - sample(carried, i)));
    else if (shift.from !== 0) started.push(slide(element, (i) => sample(shift, i), wait));
    const card = cards.get(named(element.dataset.within, isOnPage));
    if (card) started.push(clip(element, rect, card, (i) => sample(carried, i)));
    arrive(element, started);
  }

  ghost(before.leavers, keys, cards, before.marks, rides);
}

/** Up and down only, along the spring. */
function slide(element: HTMLElement, y: (i: number) => number, delay = 0, fill: FillMode = "backwards"): Animation {
  return element.animate({ transform: times.map((_, i) => `translateY(${y(i).toFixed(2)}px)`), offset }, { duration: springSpan * 1000, delay, fill });
}

function arrive(element: HTMLElement, started: Animation[]): void {
  arrivals.set(element, started);
  void Promise.allSettled(started.map((a) => a.finished)).then(() => {
    if (arrivals.get(element) === started) arrivals.delete(element);
  });
}

const isStill = (o: Offset, limit: number) => Math.abs(o.from) < limit && Math.abs(o.speed) < limit * 20;

function fly(element: HTMLElement, x: Offset, y: Offset, width: Offset, height: Offset, as: "place" | "box" | "size"): void {
  const limit = as === "size" ? 0.004 : 0.4;
  if (isStill(x, 0.4) && isStill(y, 0.4) && isStill(width, limit) && isStill(height, limit)) return;
  const transform = times.map((_, i) => {
    const move = `translate3d(${sample(x, i).toFixed(2)}px, ${sample(y, i).toFixed(2)}px, 0)`;
    return as === "size" ? `${move} scale(${(1 + sample(height, i)).toFixed(4)})` : move;
  });
  const keyframes: PropertyIndexedKeyframes = { transform, offset };
  if (as === "box") {
    const { offsetWidth, offsetHeight } = element;
    keyframes.width = times.map((_, i) => `${(offsetWidth + sample(width, i)).toFixed(2)}px`);
    keyframes.height = times.map((_, i) => `${(offsetHeight + sample(height, i)).toFixed(2)}px`);
  }
  const animation = element.animate(keyframes, { duration: springSpan * 1000 });
  const inPixels = (o: Offset, size: number): Offset => ({ from: o.from * size, speed: o.speed * size });
  const flight: Flight = {
    animation,
    x,
    y,
    width: as === "size" ? inPixels(height, element.offsetWidth) : width,
    height: as === "size" ? inPixels(height, element.offsetHeight) : height,
  };
  flights.set(element, flight);
  animation.onfinish = () => {
    if (flights.get(element) === flight) flights.delete(element);
  };
}

/** Keeps `element`, which moves by `y`, inside the card while the card's edges travel. */
function clip(element: HTMLElement, rect: DOMRect, card: Edges, y: (i: number) => number): Animation {
  const inset = times.map((_, i) => {
    const top = card.rect.top + sample(card.y, i) - rect.top - y(i);
    const bottom = rect.height - (top + card.rect.height + sample(card.height, i));
    return `inset(${Math.max(0, top).toFixed(1)}px 0px ${Math.max(0, bottom).toFixed(1)}px 0px)`;
  });
  return element.animate({ clipPath: inset, offset }, { duration: springSpan * 1000 });
}

/** React is done with these nodes. They fade where they were last seen, then go. */
function ghost(leavers: Gone[], keys: Set<string>, cards: Map<string, Edges>, marks: Map<string, Mark>, rides: Map<string, Offset>): void {
  const gone = leavers.filter(({ element }) => !element.isConnected);
  const promoted = new Set(gone.filter(({ element, isOnPage }) => cards.has(named(element.dataset.within, isOnPage))).map((g) => g.element));
  const elements = new Set(gone.map((g) => g.element));
  const rooms = new Map<string, HTMLElement>();
  for (const { element, rect, opacity, room, isOnPage } of gone) {
    const mine = element.dataset.glide && named(element.dataset.glide, isOnPage);
    const isText = element.dataset.glideAs === "cross" || element.dataset.glideAs === "source";
    if (mine && keys.has(mine) && !isText) continue;
    let above = element.parentElement?.closest<HTMLElement>("[data-leave]") ?? null;
    while (above && !elements.has(above)) above = above.parentElement?.closest<HTMLElement>("[data-leave]") ?? null;
    if (above && !promoted.has(element)) continue;
    for (const old of arrivals.get(element) ?? []) old.cancel();
    arrivals.delete(element);
    for (const part of element.querySelectorAll<HTMLElement>("[data-glide]")) {
      if (part.dataset.glideAs !== "source" && keys.has(named(part.dataset.glide, isOnPage))) part.style.visibility = "hidden";
    }
    for (const part of [element, ...element.querySelectorAll<HTMLElement>("[data-testid], [id]")]) part.removeAttribute("data-testid");
    const left = rect.left - (room?.left ?? 0);
    const top = rect.top - (room?.top ?? 0);
    Object.assign(element.style, {
      position: "absolute", boxSizing: "border-box", margin: "0", transform: "none", transition: "none",
      left: `${left}px`, top: `${top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    });
    ghostRoom(rooms, room).append(element);
    const way = element.dataset.leave;
    const done = () => {
      const holder = element.parentElement;
      element.remove();
      if (holder && holder !== ghosts && !holder.firstChild) holder.remove();
    };
    if (way === "sheet") {
      const fall = { from: rect.top - innerHeight, speed: (mine && marks.get(mine)?.speed.y) || 0 };
      const sink = slide(element, (i) => innerHeight - rect.top + sample(fall, i), 0, "forwards");
      sink.onfinish = done;
      continue;
    }
    const ride = rides.get(named(element.dataset.ride, isOnPage));
    const shift = way === "up" ? -drift : way === "down" ? drift : 0;
    const path = (i: number) => (ride ? sample(ride, i) - ride.from : 0) + shift * Math.min(1, (times[i]! * 1000) / leaving.duration);
    if (ride || shift) slide(element, path, 0, "forwards");
    const card = cards.get(named(element.dataset.within, isOnPage));
    if (card) clip(element, rect, card, path);
    const fade = element.animate({ opacity: [opacity, "0"] }, { ...leaving, ...(way === "quick" && { duration: 60 }), fill: "forwards" });
    fade.onfinish = done;
  }
}
