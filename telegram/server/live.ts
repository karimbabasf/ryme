import { PollingQueueClient, QueueClient } from "@vercel/queue";
import { days, realClock, seconds } from "../src/engine/clock";
import { get, post, realHttp } from "../src/engine/http";
import type { Desk, Task } from "./desk";
import { notesIn } from "./notes";
import { app, proofOf } from "./telegram";

/**
 * What a version sends comes back to that same version, for as long as it exists. `Queue`, which follows the live one, is not open to this
 * project, and a client with `deploymentId: null` takes messages and never hands them out (both tried on 2026-12-20). So `passOn`.
 */
export const queue = new QueueClient();
export const version = process.env.VERCEL_DEPLOYMENT_ID ?? "";
/** Notes belong to no version, so what was said to one is known to the next. They are read where they were written, so the region is a fixed one. */
const notes = notesIn(new PollingQueueClient({ region: "iad1", deploymentId: null }));
const topic = "money", door = `${app}api/messages`;

async function passOn(passed: string, token: string): Promise<boolean> {
  try {
    const live = await get(realHttp, door, 5_000);
    const name = new TextDecoder().decode(live.body);
    if (live.status !== 200 || !name.startsWith("dpl_") || name === version) return false;
    return (await post(realHttp, door, { passed, proof: proofOf(passed, token) })).status === 202;
  } catch {
    return false;
  }
}

export function desk(): Desk {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error("BOT_TOKEN is missing");
  return {
    http: realHttp,
    clock: realClock,
    token,
    app,
    notes,
    passOn: (passed) => passOn(passed, token),
    send: async (task: Task, idempotencyKey, delaySeconds) => {
      // The queue throws a message away a day after it was due, whatever came of it. That is also how long a key counts.
      await queue.send(topic, task, { idempotencyKey, delaySeconds, retentionSeconds: delaySeconds + days(1) / seconds(1) });
    },
  };
}
