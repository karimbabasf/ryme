import { hours, minutes, seconds } from "../engine/clock";
import { number, at as field, tryParse } from "../engine/json";
import type { Store } from "./phone";

/** What the bot can be asked to keep an eye on, as `server/watch.ts` reads it. An address, or the hash of a signed message, and nothing else. */
export type Wanted =
  | { readonly kind: "deposit" | "send" | "swap"; readonly places: readonly { readonly address: string; readonly memo?: string }[] }
  | { readonly kind: "gramOut"; readonly body: string }
  | { readonly kind: "gramIn" | "nearIn"; readonly address: string };

export interface Messages {
  /** The bot writes when this money is there. Nothing waits for it and nothing fails with it: the app shows the same by itself. */
  want(what: Wanted): void;
  /** When the points will be full, for the bot's one message about it. Null: they are off, or the wallet is gone. */
  pointsFullAt(at: number | null): void;
  /**
   * Whether the seed phrase still has to be written down. The bot reminds of it every few days until it hears that this is over. `isForAll`: it was
   * typed here, so it is on paper, whichever device said that it wasn't.
   */
  backUp(isMissing: boolean, isForAll?: boolean): void;
}

interface Parts {
  /** Telegram said at the start that the bot may write to this person. Everybody who pressed Start has allowed it. */
  readonly isAllowed: boolean;
  readonly notes: Store;
  /** Telegram's own question. */
  readonly ask: () => Promise<boolean>;
}

const askedName = "ryme.askedToWrite";
/** What the bot was last told to remind of, and heard. Nothing about the wallet is in it, and it is gone once both are over. */
const toldName = "ryme.reminders";
type Told = { points: number | null; backup: number | null };
/** The same filling, told by two answers of the server: the way there takes a moment, and a phone's clock can be set. */
const near = minutes(5);
/** The server takes the same wish once in this time. */
const again = hours(3);

export function messagesBy(initData: string, { isAllowed, notes, ask }: Parts): Messages {
  const wanted = new Map<string, number>();
  let allowed: Promise<boolean> | null = isAllowed ? Promise.resolve(true) : null;
  // Once in the life of this phone's notes. Who said no can still press Start in the chat.
  const mayWrite = async () => {
    if ((await notes.get(askedName)) !== null) return false;
    await notes.set(askedName, "1");
    return ask();
  };
  /** Whether the server took it. */
  const send = async (body: string): Promise<boolean> => {
    for (const pause of [0, 3, 10]) {
      await new Promise((resolve) => setTimeout(resolve, seconds(pause)));
      // `keepalive`: many people close the app right after they approved.
      const answer = await fetch("/api/messages", { method: "POST", body, keepalive: true, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
      if (answer && answer.status < 500) return answer.ok;
    }
    return false;
  };
  let last: Promise<unknown> = Promise.resolve();
  /** One after the other, so that what was meant last is what stays. What nobody heard is said again when the app opens next. */
  const remind = (kind: keyof Told, due: number | null, isForAll = false) => {
    last = last.then(async () => {
      const kept = tryParse((await notes.get(toldName)) ?? "");
      const told: Told = { points: number(field(kept, "points")), backup: number(field(kept, "backup")) }, was = told[kind];
      if (due === null ? was === null && !isForAll : was !== null && Math.abs(due - was) < near) return;
      // Nobody is asked for the right to write because of a reminder.
      if (due !== null && !(await allowed?.catch(() => false))) return;
      const what = due === null ? { kind, isOver: true } : { kind, ...(kind === "points" ? { at: due } : {}), offset: new Date().getTimezoneOffset() };
      if (!(await send(JSON.stringify({ initData, remind: what })))) return;
      const next: Told = { ...told, [kind]: due };
      await (next.points === null && next.backup === null ? notes.remove(toldName) : notes.set(toldName, JSON.stringify(next)));
    }).catch(() => undefined);
  };
  return {
    pointsFullAt: (at) => remind("points", at === null ? null : Math.round(at)),
    backUp: (isMissing, isForAll) => remind("backup", isMissing ? 1 : null, isForAll),
    want(what) {
      const name = JSON.stringify(what), now = Date.now();
      if (now - (wanted.get(name) ?? 0) < again) return;
      wanted.set(name, now);
      allowed ??= mayWrite().catch(() => false);
      void allowed.then((isYes) => (isYes ? send(JSON.stringify({ initData, what })) : undefined));
    },
  };
}
