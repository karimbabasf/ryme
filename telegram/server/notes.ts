import { randomUUID } from "node:crypto";
import { days, seconds } from "../src/engine/clock";

/** What a queued task can't know by itself: when its person last said something. Each word leaves its time under a name, and is gone after `keeps`. */
export interface Notes {
  readonly write: (name: string, time: number, keeps: number) => Promise<void>;
  /** The newest one. Null when there is none, and when there are more than anybody leaves who is not a script. */
  readonly last: (name: string) => Promise<number | null>;
}

/** What `PollingQueueClient` of @vercel/queue does, as far as it is needed here. */
export interface Log {
  send(topic: string, value: unknown, options: { retentionSeconds: number }): Promise<unknown>;
  receive(topic: string, reader: string, handler: (value: unknown) => void, options: { limit: number }): Promise<{ readonly ok: boolean }>;
}

const most = 30;

/** Kept in Vercel Queues, where every name is a topic of its own. A reader with a new name finds everything in it that is not gone yet. */
export const notesIn = (log: Log): Notes => ({
  async write(name, time, keeps) {
    await log.send(name, time, { retentionSeconds: Math.min(keeps, days(7)) / seconds(1) });
  },
  async last(name) {
    const reader = randomUUID(), found: number[] = [];
    const note = (value: unknown) => void (typeof value === "number" && found.push(value));
    while ((await log.receive(name, reader, note, { limit: 10 })).ok) if (found.length > most) return null;
    return found.length > 0 ? Math.max(...found) : null;
  },
});
