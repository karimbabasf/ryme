import { createHash } from "node:crypto";
import { days, hours, seconds } from "../src/engine/clock";
import { at, type Json, text, tryParse } from "../src/engine/json";
import { say } from "./i18n/say";
import type { Notes } from "./notes";
import { after, every, isReminder, keeps, noteName, readWish, type Reminder, type Wish, wholeSeconds } from "./remind";
import { isProven, languageIn, personIn, tell } from "./telegram";
import { begin, dayOf, isOwn, isSound, look, pause, type Reads, readWhat, type Say, type Watch } from "./watch";
import { backUp, pointsFull } from "./words";

/** What waits in the queue: the next look at something, a watch that begins tomorrow, a message on its way to somebody, or a reminder. */
export type Task =
  | { readonly look: Watch; readonly isHanded?: true }
  | { readonly open: Watch["what"]; readonly chat: number; readonly moved: number; readonly lang?: string }
  | { readonly say: string; readonly chat: number; readonly lang?: string }
  | { readonly remind: Reminder; readonly isHanded?: true };

/** `delay` in whole seconds. `key`: of two tasks with one key within a day, one is done. */
export type Send = (task: Task, key: string, delay: number) => Promise<void>;

export interface Desk extends Reads {
  readonly send: Send;
  readonly notes: Notes;
  /**
   * Gives a watch to the version that is live, when this one is not any more. The queue knows a key only within one version, so two watches
   * of one address in two versions would both speak. False when this one is live, or nobody took it.
   */
  readonly passOn: (passed: string) => Promise<boolean>;
  readonly token: string;
  /** Where the button under a message leads. */
  readonly app: string;
}

/** A person opens Receive and sends a few times an hour. More than this in one hour is a script. */
const mostAnHour = 20;
const longest = 8_192;

/** Kept only where there is one, so what is queued for somebody without one stays as it was. */
const spoken = (lang: string | undefined): { lang?: string } => (lang === undefined ? {} : { lang });

const keyOf = (...parts: readonly (string | number)[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** Counted per copy of the server, so it is a brake and not a wall. */
export function makeBrake(): (chat: number, now: number) => boolean {
  let since = 0, asked = new Map<number, number>();
  return (chat, now) => {
    if (now - since > hours(1)) [since, asked] = [now, new Map()];
    asked.set(chat, (asked.get(chat) ?? 0) + 1);
    return asked.get(chat)! <= mostAnHour;
  };
}

/** The phone asks to be told or reminded. Who is told is decided by Telegram's signature, never by what the phone says. */
export async function take(body: string, desk: Desk, isAllowed: (chat: number, now: number) => boolean): Promise<number> {
  if (body.length > longest) return 413;
  const asked: Json | undefined = tryParse(body), passed = text(at(asked, "passed"));
  if (passed !== null) {
    if (!isProven(passed, text(at(asked, "proof")) ?? "", desk.token)) return 401;
    const given = JSON.parse(passed) as Watch | { remind: Reminder } | { notes: true };
    if ("notes" in given) return (await canRead(desk)) ? 202 : 502;
    if ("remind" in given) {
      if (!isReminder(given.remind)) return 400;
      const { kind, chat, said, sent } = given.remind;
      await desk.send({ remind: given.remind, isHanded: true }, keyOf("handed", kind, chat, said, sent), 0);
      return 202;
    }
    const watch = given;
    if (!isSound(watch, desk.clock.now())) return 400;
    // Looked at here at once, whoever is live by then: asked again it could be sent back, and meet a key that is used.
    await desk.send({ look: watch, isHanded: true }, keyOf("handed", watch.chat, watch.began, subject(watch.what), watch.looks), 0);
    return 202;
  }
  const now = desk.clock.now(), initData = text(at(asked, "initData")) ?? "", chat = personIn(initData, desk.token, now);
  if (chat === null) return 401;
  const lang = languageIn(initData, desk.token, now);
  const what = readWhat(at(asked, "what")), wish = readWish(at(asked, "remind"), now);
  if (!what && !wish) return 400;
  if (!isAllowed(chat, now)) return 429;
  if (wish) await hear(wish, chat, now, desk, lang);
  if (!what) return 202;
  await open(what, chat, now, desk, now, lang);
  // An own address is watched for the rest of this day (UTC) and all of the next, in two watches that follow each other.
  if (isOwn(what)) await desk.send({ open: what, chat, moved: now, ...spoken(lang) }, keyOf("tomorrow", chat, subject(what), dayOf(now)), Math.ceil(((dayOf(now) + 1) * days(1) - now) / seconds(1)));
  return 202;
}

/**
 * One watch for one thing, however often it is asked for. A key counts for a day, and so does a watch of an own address: that one ends at
 * midnight, and the next one is opened after it. Two at once could count one payment twice.
 */
const open = (what: Watch["what"], chat: number, now: number, desk: Desk, moved = now, lang?: string): Promise<void> =>
  desk.send({ look: begin(chat, what, now, moved, lang) }, keyOf("first", chat, what.kind, subject(what), isOwn(what) ? dayOf(now) : 0), 0);

/** The note first: it ends whatever was begun before. "Not any more" is a note with no task behind it. */
async function hear({ kind, wait }: Wish, chat: number, said: number, desk: Desk, lang?: string): Promise<void> {
  await desk.notes.write(noteName(kind, chat, desk.token), said, keeps[kind]);
  if (wait !== null) await queued({ kind, chat, said, sent: 0, ...spoken(lang) }, desk, wait);
}
const queued = (remind: Reminder, desk: Desk, wait: number): Promise<void> => desk.send({ remind }, keyOf("remind", remind.kind, remind.chat, remind.said, remind.sent), wholeSeconds(wait));

/**
 * One reminder. The message goes first, because only Telegram knows whether somebody still wants any: whoever blocked the bot has nothing waiting
 * after that. What goes wrong from there on ends the chain, since trying again would say it twice.
 */
async function remindNow(one: Reminder, desk: Desk): Promise<void> {
  const { kind, chat, said, lang } = one, name = noteName(kind, chat, desk.token), next = after(one);
  if ((await desk.notes.last(name)) !== said) return;
  const isTaken = await tell(desk.http, desk.token, desk.app, chat, (kind === "points" ? pointsFull : backUp)(say(lang)), lang);
  if (!isTaken || !next) return;
  try {
    // The same note again, for as long as the next one needs it. It keeps its time, so a word that came meanwhile stays the newer one.
    await desk.notes.write(name, said, keeps[kind]);
    await queued(next, desk, every);
  } catch {
    console.error("A reminder has no next one: the queue did not take it");
  }
}

/** For the check after a deploy: whether a note that was just written is found. Under the name of nobody, since Telegram starts to count at 1. */
async function canRead({ notes, token, clock }: Desk): Promise<boolean> {
  const name = noteName("points", 0, token), now = clock.now();
  await notes.write(name, now, keeps.points);
  return (await notes.last(name)) === now;
}

/** One task from the queue. What throws is handed out again, and every key is the same then, so nothing is said twice. */
export async function work(task: Task, desk: Desk): Promise<void> {
  if ("say" in task) return void (await tell(desk.http, desk.token, desk.app, task.chat, task.say, task.lang));
  if ("remind" in task) return !task.isHanded && (await desk.passOn(JSON.stringify({ remind: task.remind }))) ? undefined : remindNow(task.remind, desk);
  if ("open" in task) return open(task.open, task.chat, desk.clock.now(), desk, task.moved, task.lang);
  const { look: watch } = task;
  if (!task.isHanded && (await desk.passOn(JSON.stringify(watch)))) return;
  const { says, next } = await look(watch, desk);
  await Promise.all(says.map(({ key, text: said }: Say) => desk.send({ say: said, chat: watch.chat, ...spoken(watch.lang) }, keyOf("say", watch.chat, key), 0)));
  if (next) await desk.send({ look: next }, keyOf("next", next.chat, next.began, subject(next.what), next.looks), pause(next, desk.clock.now()));
}

/** What a watch is about, which stays the same from look to look. */
const subject = (what: Watch["what"]): string => ("places" in what ? JSON.stringify(what.places) : what.kind === "gramOut" ? what.body : what.kind === "gramIn" ? what.address : what.account);
