import type { PointsState } from "../../wallet";
import { intl } from "../i18n";

/** Points are whole units, as the server counts them: 1,296,000 are one point. */
export const one = 1_296_000;
/** What shows as 0.01, and the least that can be claimed. */
export const smallest = one / 100;
/** The drip: 5 units a second, a unit every fifth of one, so it can be seen running. Full after a day, then it waits. */
const pace = 5, day = 86_400;
export const full = day * pace;

/** The drip, `later` seconds after the answer. */
export const dripOf = ({ dripped }: PointsState, later: number): number => (dripped === null ? 0 : Math.floor(Math.min(day, Math.max(0, dripped + later)) * pace));

/** From swaps and tasks, beside the drip. */
export const extraOf = (state: PointsState | null): number => (state ? state.fromSwaps + state.fromTasks : 0);

const made = new Map<string, Intl.NumberFormat>();
const plain = (): Intl.NumberFormat => {
  let found = made.get(intl());
  if (!found) made.set(intl(), (found = new Intl.NumberFormat(intl(), { maximumFractionDigits: 2 })));
  return found;
};
/** Cut to hundredths and never rounded up: a third of a point is 0.33, and 0.99 never reads as 1. */
export const hundredths = (units: number): number => Math.floor(units / smallest) / 100;
/** Two decimals when there are any: 204.68, 1.5, 12, 0.33. */
export const pointsText = (units: number): string => plain().format(hundredths(units));

/** To the hundred-thousandth, cut the same way, for a drip that is seen running: 0.12345. In whole numbers, so nothing is ever rounded. */
export function fine(units: number): string {
  const all = (BigInt(units) * 100_000n) / BigInt(one);
  return `${all / 100_000n}.${String(all % 100_000n).padStart(5, "0")}`;
}

/** Seconds until the drip has filled up that much. */
export const secondsTo = (units: number, drip: number): number => Math.max(0, units - drip) / pace;
