/**
 * This phone's two clocks. One can be set to anything, the other stops while the phone sleeps or the page is frozen.
 * Both in milliseconds.
 */
export interface Clock {
  now(): number;
  steady(): number;
  pause(milliseconds: number): Promise<void>;
}

export interface Moment {
  readonly wall: number;
  readonly steady: number;
}

export const realClock: Clock = {
  now: () => Date.now(),
  steady: () => performance.now(),
  pause: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

export const moment = (clock: Clock): Moment => ({ wall: clock.now(), steady: clock.steady() });

/** How long ago that was, by whichever clock says longer. A page that slept for an hour knows it. */
export const since = (then: Moment, clock: Clock): number =>
  Math.max(0, clock.now() - then.wall, clock.steady() - then.steady);

export const seconds = (count: number): number => count * 1000;
export const minutes = (count: number): number => count * 60_000;
export const hours = (count: number): number => count * 3_600_000;
export const days = (count: number): number => count * 86_400_000;

/** "2026-12-19T07:40:15.017Z", which 1Click echoes back unchanged. */
export const iso = (time: number): string => new Date(time).toISOString();

/** Milliseconds, or null for anything that is not a whole UTC date and time. */
export function fromIso(text: string | null): number | null {
  if (text === null || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(text)) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : time;
}
