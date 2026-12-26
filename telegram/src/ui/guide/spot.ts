import { reducedMotion } from "../glide";
import { springSpan, stiffness } from "../motion";
import { type Edge, offsetAt, speedAt } from "../tabs/puck";

/** A box on the screen with its corners, in pixels. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  radius: number;
}

/** How far the ring stands off the part, and what lies between the ring and the card. */
const off = 8, gap = 12;

/** Where a part comes to rest, also while it still glides there: its place in the layout, less what is scrolled away. */
function restOf(part: HTMLElement): { left: number; top: number; width: number; height: number } {
  let left = 0, top = 0;
  for (let at: HTMLElement | null = part; at; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  for (let at = part.parentElement; at; at = at.parentElement) {
    left -= at.scrollLeft;
    top -= at.scrollTop;
  }
  return { left, top, width: part.offsetWidth, height: part.offsetHeight };
}

/** The ring around a part: its own shape a step larger, or a circle that has all of it inside. */
export function ringAround(part: HTMLElement, isRound: boolean): Box {
  const { left, top, width, height } = restOf(part);
  if (isRound) {
    const radius = height / 2 + off, x = left + width / 2, y = top + height / 2;
    return { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius, radius };
  }
  const corner = parseFloat(getComputedStyle(part).borderTopLeftRadius) || 0;
  return { left: left - off, top: top - off, right: left + width + off, bottom: top + height + off, radius: Math.min(corner + off, height / 2 + off) };
}

/**
 * Where the card goes: over the tab bar, so that its buttons stay under the thumb from one stop to the next. Where the ring is in its way it goes down to
 * the edge, or right above the ring. With no room anywhere it takes the larger side, and the card scrolls inside.
 */
export function placeOf(ring: Box | null, height: number, view: { top: number; bottom: number; end: number }): { top: number; bottom: number } {
  const over = (bottom: number) => ({ top: Math.max(view.top, bottom - height), bottom });
  const isFree = ({ top, bottom }: { top: number; bottom: number }) => bottom - top >= height - 0.5 && (!ring || top >= ring.bottom + gap - 0.5 || bottom <= ring.top - gap + 0.5);
  const places = [over(view.bottom), over(view.end), ...(ring ? [over(ring.top - gap)] : [])];
  const free = places.find(isFree);
  if (free || !ring) return free ?? over(view.end);
  const above = ring.top - gap - view.top, below = view.end - ring.bottom - gap;
  return above > below ? { top: view.top, bottom: ring.top - gap } : { top: ring.bottom + gap, bottom: view.end };
}

/** Numbers that go to their goals on the app's one spring. A new goal takes over from where they are, with the speed they have. */
export class Springs<Name extends string> {
  private ways = new Map<Name, { goal: number; edge: Edge; at: number }>();

  /** `from` is where it comes from the first time. */
  aim(name: Name, goal: number, now: number, from = goal): void {
    const way = this.ways.get(name);
    if (way && Math.abs(way.goal - goal) < 0.25) return;
    const isStill = reducedMotion(), was = way ? this.at(name, now) : from;
    const speed = way ? speedAt(way.edge, Math.min(springSpan, (now - way.at) / 1000)) : 0;
    this.ways.set(name, { goal, edge: { from: isStill ? 0 : was - goal, speed: isStill ? 0 : speed, pull: stiffness }, at: now });
  }

  at(name: Name, now: number): number {
    const way = this.ways.get(name)!, t = (now - way.at) / 1000;
    return t >= springSpan ? way.goal : way.goal + offsetAt(way.edge, t);
  }

  forget(...names: Name[]): void {
    for (const name of names) this.ways.delete(name);
  }
}
