import { createHmac } from "node:crypto";
import { days, hours, minutes, seconds } from "../src/engine/clock";
import { at, flag, type Json, number, text } from "../src/engine/json";

/**
 * The two messages that no money brings: points that are full, and a seed phrase that is not backed up. They live in a queued task, like a watch,
 * and a queued task can't be taken back. So every word from the phone leaves its time as a note (`notes.ts`), and a reminder goes on only while the
 * newest note is the one it began with. A claim, a backup, a second device or a tenth opening each leave a newer one, and the older chain ends there
 * without a word. Nobody can tell from a note what was said, or by whom.
 */
export interface Reminder {
  readonly kind: "points" | "backup";
  readonly chat: number;
  /** When the phone said it, which is also the name of the chain. */
  readonly said: number;
  /** How many messages came of it. */
  readonly sent: number;
  /** The language their Telegram is in. */
  readonly lang?: string;
}

export interface Wish {
  readonly kind: Reminder["kind"];
  /** Until the first message. Null: not any more. */
  readonly wait: number | null;
}

/** Between two reminders of the seed phrase. */
export const every = days(3);
/** After a month somebody has decided. A bot that goes on is muted, and its messages about their money with it. */
export const most = 10;
/** Longer than any task that began before it can still be waiting: until the first message, a night, and a day of tries. Points fill in one day. */
export const keeps: Readonly<Record<Reminder["kind"], number>> = { points: days(3), backup: days(5) };

/** Nobody is written to from 22:00 to 9:00. The phone says how far its clock is from UTC, and that is used here once and not kept. */
const evening = hours(22), morning = hours(9);
function awake(time: number, offset: number): number {
  const local = (((time - minutes(offset)) % days(1)) + days(1)) % days(1);
  return time + (local < morning ? morning - local : local >= evening ? days(1) + morning - local : 0);
}

const isWhole = (value: number | null, least: number, most: number): value is number => value !== null && Number.isSafeInteger(value) && value >= least && value <= most;

/** What the phone asked for, or null. `offset` is minutes behind UTC, as JavaScript counts them. */
export function readWish(json: Json | undefined, now: number): Wish | null {
  const kind = text(at(json, "kind")), offset = number(at(json, "offset")), due = number(at(json, "at"));
  if (kind !== "points" && kind !== "backup") return null;
  if (flag(at(json, "isOver")) === true) return { kind, wait: null };
  if (!isWhole(offset, -840, 840)) return null;
  // Points take a day. Full already: their owner is looking at them. The minutes are for a phone whose clock is a little off.
  if (kind === "points" && !isWhole(due, now + 1, now + days(1) + minutes(10))) return null;
  return { kind, wait: awake(kind === "points" ? due! : now + every, offset) - now };
}

/** Whether a reminder from another version is one that this one could have made. */
export const isReminder = ({ kind, chat, said, sent }: Reminder): boolean => (kind === "points" || kind === "backup") && isWhole(chat, 1, Number.MAX_SAFE_INTEGER) && isWhole(said, 1, Number.MAX_SAFE_INTEGER) && isWhole(sent, 0, most - 1);

/** What a person's notes are called. Made with the bot's token, so whoever reads the queue can't tell whose they are, or that two belong together. */
export const noteName = (kind: Reminder["kind"], chat: number, token: string): string =>
  createHmac("sha256", createHmac("sha256", "RymeNotes").update(token).digest()).update(`${kind}:${chat}`).digest("base64url");

/** The one after this, or null when this was the last. */
export const after = (one: Reminder): Reminder | null => (one.kind === "points" || one.sent + 1 >= most ? null : { ...one, sent: one.sent + 1 });
export const wholeSeconds = (time: number): number => Math.ceil(time / seconds(1));
