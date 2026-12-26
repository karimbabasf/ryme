import { type PointsAsk, PointsError, type PointsState, type PointsTask, type WalletService } from "../wallet";
import { dripOf, extraOf, one, smallest } from "../ui/points/units";

/** `points=<case>` in the address: how the points server is doing. `dropped` answers the first time and never again, `unasked` has had no yes yet. */
export const pointsCases = ["full", "new", "offline", "closed", "slow", "refused", "tomorrow", "locked", "dropped", "unasked"] as const;
export type PointsCase = (typeof pointsCases)[number];

const task = (id: string, points: number, goal: number, reached: number, measure: PointsTask["measure"]): PointsTask => ({ id, points: points * one, goal, reached: Math.min(reached, goal), measure, isDone: reached >= goal });
const tasks = (reached: readonly number[]): PointsTask[] => [
  task("receive", 0.5, 5, reached[0]!, "dollars"), task("swap", 1, 5, reached[1]!, "dollars"), task("send", 0.5, 10, reached[2]!, "dollars"), task("coins", 2, 3, reached[3]!, "coins"),
  task("claims", 0.5, 7, reached[4]!, "days"), task("weeks", 3, 4, reached[5]!, "weeks"), task("hold", 2, 30, reached[6]!, "days"), task("volume", 3, 500, reached[7]!, "dollars"),
];
/** Somebody who claimed a few days ago and has swapped since, and a wallet from today. */
const full: PointsState = { balance: 15_984_000, fromSwaps: 13_387_680, fromTasks: 0, dripped: 18.4 * 3600, swapped: 227.68, tasks: tasks([250, 227, 0, 2, 3, 1, 12, 227.68]), claimed: null };
const fresh: PointsState = { balance: 0, fromSwaps: 0, fromTasks: 0, dripped: null, swapped: 0, tasks: tasks([0, 0, 0, 0, 0, 0, 0, 0]), claimed: null };

type PointsPart = Pick<WalletService, "hasPoints" | "points" | "noteOpening" | "pointsNote" | "notePoints" | "chatKey"> & { forgetPoints(): void; wasOpened(): void };

/** The points server of the sample wallet. `wait` is the wallet's own. */
export function samplePoints(is: PointsCase, calls: string[], wait: (seconds: number) => Promise<void>, isAsked: boolean): PointsPart {
  let state = is === "new" || is === "unasked" ? fresh : full, isLocked = is === "locked", answered = Date.now();
  let note: string | null = isAsked && is !== "unasked" ? JSON.stringify({ isOn: true, state: null, cameAt: 0 }) : null;
  return {
    hasPoints: is !== "closed",
    async points(ask: PointsAsk) {
      calls.push(`points:${ask.kind}`);
      if (is === "slow") await new Promise(() => undefined);
      await wait(0.4);
      if (isLocked) throw new PointsError("locked");
      if (is === "offline" || is === "refused" || is === "tomorrow") throw new PointsError(is);
      if (is === "dropped" && ask.kind !== "hello" && ask.kind !== "visit") throw new PointsError("offline");
      const dripped = state.dripped === null ? 0 : state.dripped + (Date.now() - answered) / 1000;
      answered = Date.now();
      state = { ...state, dripped, claimed: null };
      if (ask.kind === "claim") {
        const ready = dripOf(state, 0) + extraOf(state);
        if (ready < smallest) throw new PointsError("nothing");
        state = { ...state, balance: state.balance + ready, claimed: ready, dripped: 0, fromSwaps: 0, fromTasks: 0 };
      }
      // One of them turns out to be done, the others stay where they are.
      const found = ask.kind === "check" && ask.task === "send" ? state.tasks.find(({ id, isDone }) => id === "send" && !isDone) : undefined;
      if (found) state = { ...state, fromTasks: state.fromTasks + found.points, tasks: state.tasks.map((one) => (one === found ? { ...one, reached: one.goal, isDone: true } : one)) };
      return state;
    },
    async noteOpening() {
      calls.push("opening");
    },
    pointsNote: async () => note,
    async notePoints(text) {
      note = text;
    },
    chatKey: async () => (isLocked ? null : crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", false, ["encrypt", "decrypt"])),
    forgetPoints: () => void ([note, state] = [null, fresh]),
    /** The password was typed, and with it the words were open once. */
    wasOpened: () => void (isLocked = false),
  };
}
