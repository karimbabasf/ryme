import { type Task, work } from "./desk";
import { desk, queue } from "./live";
import { TryLater } from "./telegram";

/** Only the queue can call this one: Vercel gives a function with a trigger no address. */
export const POST = queue.handleCallback<Task>((task) => work(task, desk()), {
  retry(error, { deliveryCount }) {
    // Nobody hears of it otherwise: a try that is put off counts as a good answer.
    console.error(`Try ${deliveryCount} failed: ${error instanceof Error ? error.message : "unknown"}`);
    return { afterSeconds: Math.max(error instanceof TryLater ? (error.seconds ?? 0) : 0, Math.min(600, 5 * 2 ** deliveryCount)) };
  },
});
