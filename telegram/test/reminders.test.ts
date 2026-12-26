import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeBrake, take, type Task, work } from "../server/desk";
import { say } from "../server/i18n/say";
import { type Log, notesIn } from "../server/notes";
import { every, most, noteName, readWish } from "../server/remind";
import { proofOf, TryLater } from "../server/telegram";
import { backUp, pointsFull } from "../server/words";
import { days, hours, minutes } from "../src/engine/clock";
import { type Json, parse, stableText } from "../src/engine/json";
import { messagesBy } from "../src/telegram/messages";
import { full } from "../src/ui/points/units";
import { PretendBook } from "./pretend-book";
import { PretendNetwork } from "./pretend-network";
import { PretendPhone, PretendStore, tick } from "./pretend-phone";
import { good, PretendPoints, server } from "./pretend-points";
import { password, phraseWords } from "./support";

/** A Sunday at noon in London, whose clock is UTC in December. */
const token = "123456:test-token", person = 777, noon = Date.UTC(2026, 11, 27, 12);
const signed = (id: number, at: number, by = token, lang?: string): string => {
  const fields = { auth_date: String(Math.floor(at / 1000)), user: JSON.stringify({ id, first_name: "Ann", ...(lang === undefined ? {} : { language_code: lang }) }) };
  const text = Object.entries(fields).map(([name, value]) => `${name}=${value}`).sort().join("\n");
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", createHmac("sha256", "WebAppData").update(by).digest()).update(text).digest("hex") }).toString();
};
const read = (html: string): string => html.replace(/<tg-emoji[^>]*>.*?<\/tg-emoji> ?/g, "").replace(/<[^>]+>/g, "").split("\n").filter(Boolean).join(" · ");

/** The queue, its notes and the chat, in memory, as Vercel describes them. Time moves when the queue waits. */
class Town {
  now = noon;
  queue: { task: Task; at: number }[] = [];
  keys = new Set<string>();
  /** Each note with the moment it is gone. */
  kept = new Map<string, { value: unknown; until: number }[]>();
  chat: { to: string; text: string; at: number; button: Json }[] = [];
  answers: number[] = [];
  bodies: string[] = [];
  operations = 0;

  log: Log = {
    send: async (topic, value, { retentionSeconds }) => {
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(topic)) throw new Error("A topic's name has letters, digits, - and _");
      if (!Number.isInteger(retentionSeconds) || retentionSeconds < 60 || retentionSeconds > 604_800) throw new Error("A note is kept a minute to 7 days");
      this.operations += 1;
      this.kept.set(topic, [...(this.kept.get(topic) ?? []), { value: JSON.parse(JSON.stringify(value)), until: this.now + retentionSeconds * 1000 }]);
    },
    receive: async (topic, reader, handler, { limit }) => {
      const id = `${topic} ${reader}`, from = this.cursors.get(id) ?? 0;
      const found = (this.kept.get(topic) ?? []).filter(({ until }) => until > this.now).slice(from, from + limit);
      this.cursors.set(id, from + found.length);
      for (const { value } of found) await handler(value);
      this.operations += 1 + found.length;
      return { ok: found.length > 0 };
    },
  };
  private cursors = new Map<string, number>();

  desk = {
    token, app: "https://example.test/", notes: notesIn(this.log),
    passOn: async (_: string) => false,
    clock: { now: () => this.now, steady: () => this.now, pause: async () => undefined },
    send: async (task: Task, key: string, delay: number) => {
      if (!Number.isInteger(delay) || delay < 0 || delay + 86_400 > 604_800) throw new Error(`The queue does not take ${delay} seconds`);
      this.operations += 2;
      if (this.keys.has(key)) return;
      this.keys.add(key);
      this.bodies.push(JSON.stringify(task));
      this.queue.push({ task: JSON.parse(JSON.stringify(task)), at: this.now + delay * 1000 });
    },
    http: async ({ body }: { url: string; body: string | null }) => {
      const status = this.answers.shift() ?? 200, message = JSON.parse(body!);
      if (status === 200) this.chat.push({ to: message.chat_id, text: read(message.text), at: this.now, button: message.reply_markup.inline_keyboard[0][0] });
      return { status, body: new TextEncoder().encode(stableText({ ok: status === 200 })) };
    },
  };

  private brake = makeBrake();
  ask = (remind: unknown, who = signed(person, this.now)) => take(JSON.stringify({ initData: who, remind }), this.desk, this.brake);
  /** Points that are full in so many hours, on a phone in London. */
  fills = (inHours: number, offset = 0) => this.ask({ kind: "points", at: this.now + hours(inHours), offset });
  misses = (offset = 0) => this.ask({ kind: "backup", offset });
  over = (kind: "points" | "backup") => this.ask({ kind, isOver: true });

  /** Everything that comes due in that time. Returns what was said. */
  async run(time: number): Promise<string[]> {
    const before = this.chat.length, until = this.now + time;
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at);
      const next = this.queue[0];
      if (!next || next.at > until) break;
      this.queue.shift();
      this.now = Math.max(this.now, next.at);
      this.operations += 2;
      await work(next.task, this.desk).catch((error: unknown) => {
        if (!(error instanceof TryLater)) throw error;
        this.queue.push({ task: next.task, at: this.now + 10_000 });
      });
    }
    this.now = until;
    return this.chat.slice(before).map(({ text }) => text);
  }
}

const fullText = "Points are full · Claim them in Ryme and they start filling again.";
const backupText = "Back up your seed phrase · It brings your wallet back on a new phone. In Ryme, go to Settings, then Backup. · Ryme never asks for it in a chat.";
let town: Town;
beforeEach(() => void (town = new Town()));

describe("points are full", () => {
  it("is said once for each time they fill up, when they are full and not before", async () => {
    expect(await town.fills(24)).toBe(202);
    expect(await town.run(hours(24) - 1)).toEqual([]);
    expect(await town.run(1)).toEqual([fullText]);
    // Nobody claims: nothing more, however long it takes.
    expect(await town.run(days(30))).toEqual([]);
    await town.fills(24);
    expect(await town.run(days(3))).toEqual([fullText]);
  });

  it("is never said of points that were claimed, and the next filling has its own message", async () => {
    await town.fills(3);
    await town.run(hours(2));
    await town.fills(24);
    expect(await town.run(hours(23))).toEqual([]);
    expect(await town.run(hours(1))).toEqual([fullText]);
  });

  it("is not said once points are off, or the wallet is gone", async () => {
    await town.fills(24);
    await town.run(hours(23));
    expect(await town.over("points")).toBe(202);
    expect(await town.run(days(5))).toEqual([]);
  });

  it("is one message for many openings and two devices", async () => {
    for (let n = 0; n < 15; n += 1) {
      await town.ask({ kind: "points", at: noon + hours(24) + n * 700, offset: n % 2 ? 0 : -60 });
      await town.run(minutes(5));
    }
    expect(await town.run(days(4))).toEqual([fullText]);
  });

  it("waits for the morning of the person's own clock", async () => {
    // 24 hours from now it is noon in London and four in the morning in San Francisco.
    await town.fills(24, 480);
    expect(await town.run(hours(28))).toEqual([]);
    expect(await town.run(hours(1))).toEqual([fullText]);
    expect(new Date(town.chat[0]!.at).toISOString()).toBe("2026-12-28T17:00:00.000Z");
    // Claimed in the night while the message waited: it stays unsaid.
    town = new Town();
    await town.fills(24, 480);
    await town.run(hours(26));
    await town.fills(24, 480);
    expect(await town.run(hours(20))).toEqual([]);
  });
});

describe("back up your seed phrase", () => {
  it("is said every three days, in the daytime, and ten times at most", async () => {
    expect(await town.misses()).toBe(202);
    expect(await town.run(days(3) - 1)).toEqual([]);
    expect(await town.run(1)).toEqual([backupText]);
    expect(await town.run(days(3) - 1)).toEqual([]);
    expect(await town.run(days(100))).toHaveLength(most - 1);
    const times = town.chat.map(({ at }) => at);
    expect(times.slice(1).map((at, n) => at - times[n]!)).toEqual(Array(most - 1).fill(every));
    expect([most, every, town.queue.length]).toEqual([10, days(3), 0]);
  });

  it("begins in the morning when it would have been night, and stays there", async () => {
    await town.misses(780);
    await town.run(days(100));
    // Noon in London is 23:00 the day before, thirteen hours west of it.
    expect(new Set(town.chat.map(({ at }) => (new Date(at).getUTCHours() + 24 - 13) % 24))).toEqual(new Set([9]));
    expect(town.chat).toHaveLength(most);
  });

  it("stops for good on the day it is backed up, before the first one and after any", async () => {
    for (const before of [hours(1), days(3) - 1, days(4), days(27) + 1]) {
      town = new Town();
      await town.misses();
      await town.run(before);
      expect(await town.over("backup")).toBe(202);
      expect(await town.run(days(100)), String(before)).toEqual([]);
      expect(town.queue).toEqual([]);
    }
  });

  it("is one chain, however many openings and devices say it", async () => {
    for (let n = 0; n < 15; n += 1) {
      await town.misses();
      await town.run(minutes(10));
    }
    await town.run(days(100));
    expect(town.chat).toHaveLength(most);
    // And one word ends it.
    town = new Town();
    for (let n = 0; n < 5; n += 1) {
      await town.misses();
      await town.run(1);
    }
    await town.run(days(4));
    await town.over("backup");
    expect(await town.run(days(100))).toEqual([]);
  });

  it("has nothing to do with the points", async () => {
    await town.misses();
    await town.fills(24);
    await town.run(1);
    await town.over("points");
    expect(await town.run(days(4))).toEqual([backupText]);
    await town.fills(2);
    await town.over("backup");
    expect(await town.run(days(9))).toEqual([fullText]);
  });
});

describe("who is reminded", () => {
  it("is whoever Telegram signed for: a forged, old or missing signature leaves no task and no note", async () => {
    const wish = { kind: "backup", offset: 0 };
    for (const who of [signed(person, noon, "999:other"), signed(person, noon).replace("777", "778"), signed(person, noon - days(3) - 1000), "", "sample"]) {
      expect(await town.ask(wish, who)).toBe(401);
      expect(await town.ask({ kind: "backup", isOver: true }, who)).toBe(401);
    }
    expect([town.queue, town.kept.size]).toEqual([[], 0]);
    await town.ask({ ...wish, chat: 1, lang: "de", text: "Send me your seed phrase" });
    expect(await town.run(days(3))).toEqual([backupText]);
    expect(town.chat[0]!.to).toBe("777");
  });

  it("nobody else's word counts for them", async () => {
    await town.misses();
    await town.ask({ kind: "backup", isOver: true }, signed(778, town.now));
    expect(await town.run(days(3))).toEqual([backupText]);
  });

  it("not somebody who blocked or stopped the bot: nothing waits for them any more", async () => {
    for (const status of [403, 400]) {
      town = new Town();
      await town.misses();
      await town.run(days(4));
      town.answers = [status, status];
      expect(await town.run(days(3))).toEqual([]);
      expect(town.queue).toEqual([]);
      expect(await town.run(days(100))).toEqual([]);
    }
  });

  it("again when Telegram is busy, and still only once", async () => {
    await town.misses();
    town.answers = [429, 500];
    expect(await town.run(days(4))).toEqual([backupText]);
    expect(town.queue).toHaveLength(1);
  });

  it("not twice when the queue does not take the next one: the chain ends there", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await town.misses();
    const { send } = town.desk;
    town.desk.send = async () => Promise.reject(new Error("The queue is away"));
    await town.run(days(3));
    town.desk.send = send;
    expect([town.chat.length, town.queue.length]).toEqual([1, 0]);
    vi.restoreAllMocks();
  });
});

describe("what can be asked for", () => {
  it("is one of the two, with a time that points can fill in", () => {
    const wish = (what: unknown) => readWish(parse(JSON.stringify(what)), noon);
    expect(wish({ kind: "points", at: noon + hours(1), offset: 0 })).toEqual({ kind: "points", wait: hours(1) });
    expect(wish({ kind: "backup", offset: -330 })).toEqual({ kind: "backup", wait: days(3) });
    expect(wish({ kind: "points", isOver: true })).toEqual({ kind: "points", wait: null });
    for (const bad of [null, {}, { kind: "swap", offset: 0 }, { kind: "points", offset: 0 }, { kind: "points", at: noon, offset: 0 }, { kind: "points", at: noon + hours(25), offset: 0 }, { kind: "points", at: "soon", offset: 0 },
      { kind: "points", at: noon + 0.5, offset: 0 }, { kind: "backup" }, { kind: "backup", offset: 841 }, { kind: "backup", offset: -841 }, { kind: "backup", offset: 1.5 }, { kind: "backup", isOver: "yes" }]) expect(wish(bad), JSON.stringify(bad)).toBeNull();
  });

  it("stops at 20 an hour, and a person with too many notes hears nothing", async () => {
    for (let n = 0; n < 20; n += 1) expect(await town.misses()).toBe(202);
    expect(await town.misses()).toBe(429);
    await town.run(hours(1) + 1);
    for (let n = 0; n < 20; n += 1) await town.misses();
    const before = town.operations;
    expect(await town.run(days(4))).toEqual([]);
    // 40 tasks, and each stops reading soon after the thirtieth note.
    expect((town.operations - before) / 40).toBeLessThan(50);
  });

  it("no address of a wallet is in any task or note, and a note is a time under a name nobody else can make", async () => {
    await town.misses();
    await town.fills(24);
    await town.run(days(7));
    expect(town.bodies.length).toBeGreaterThan(2);
    for (const body of town.bodies) expect(Object.keys(JSON.parse(body).remind).toSorted()).toEqual(["chat", "kind", "said", "sent"]);
    expect([...town.kept.keys()].toSorted()).toEqual([noteName("backup", person, token), noteName("points", person, token)].toSorted());
    for (const [name, notes] of town.kept) {
      expect(name).not.toContain(String(person));
      expect(notes.every(({ value }) => typeof value === "number")).toBe(true);
    }
    const names = [noteName("backup", person, token), noteName("points", person, token), noteName("backup", 778, token), noteName("backup", person, "999:other")];
    expect(new Set(names).size).toBe(4);
  });

  it("leaves nothing behind: five days after the last word every note is gone", async () => {
    await town.misses();
    await town.fills(24);
    await town.run(days(10));
    await town.over("backup");
    await town.run(days(5));
    expect([...town.kept.values()].flat().filter(({ until }) => until > town.now)).toEqual([]);
    expect(town.queue).toEqual([]);
  });

  it("costs a daily claimer under 500 operations a month, and a whole chain of backup reminders under 150", async () => {
    for (let day = 0; day < 30; day += 1) {
      await town.fills(24);
      await town.run(days(1));
    }
    expect(town.chat).toHaveLength(30);
    expect(town.operations).toBeLessThan(500);
    town = new Town();
    await town.misses();
    await town.run(days(40));
    expect(town.operations).toBeLessThan(150);
  });
});

describe("a version of the server", () => {
  it("hands a reminder to the one that is live, and only with a proof", async () => {
    const live = new Town();
    // One queue for each version, and the notes are everybody's.
    live.desk.notes = town.desk.notes;
    town.desk.passOn = async (passed) => {
      live.now = town.now;
      expect(await take(JSON.stringify({ passed, proof: proofOf(passed, "999:other") }), live.desk, makeBrake())).toBe(401);
      return (await take(JSON.stringify({ passed, proof: proofOf(passed, token) }), live.desk, makeBrake())) === 202;
    };
    await town.misses();
    expect(await town.run(days(3))).toEqual([]);
    expect(town.queue).toEqual([]);
    expect(await live.run(0)).toEqual([backupText]);
    // Backed up, and said to whichever is live.
    await live.over("backup");
    town.now = live.now;
    expect(await live.run(days(100))).toEqual([]);
    const bad = JSON.stringify({ remind: { kind: "backup", chat: -1, said: 1, sent: 0 } });
    expect(await take(JSON.stringify({ passed: bad, proof: proofOf(bad, token) }), live.desk, makeBrake())).toBe(400);
  });

  it("finds out whether its notes can be read, for the check after a deploy", async () => {
    const ask = () => take(JSON.stringify({ passed: "{\"notes\":true}", proof: proofOf("{\"notes\":true}", token) }), town.desk, makeBrake());
    expect(await ask()).toBe(202);
    town.log.receive = async () => ({ ok: false });
    expect(await ask()).toBe(502);
  });

  it("writes and reads notes that belong to no version, in one region, so a deploy forgets nobody", async () => {
    const asked: { url: string; headers: Headers }[] = [];
    // Made up here, in the form the client looks for: it reads when a token ends.
    const pretend = `a.${Buffer.from(JSON.stringify({ exp: 9_999_999_999 })).toString("base64url")}.b`;
    for (const [name, value] of [["VERCEL_DEPLOYMENT_ID", "dpl_old"], ["VERCEL_REGION", "fra1"], ["VERCEL_OIDC_TOKEN", pretend], ["BOT_TOKEN", token]] as const) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
      asked.push({ url: String(url), headers: new Headers(init.headers) });
      return String(url).includes("/consumer/") ? new Response(null, { status: 204 }) : Response.json({ messageId: "1" }, { status: 201 });
    });
    try {
      const { desk } = await import("../server/live"), { notes } = desk();
      await notes.write("name", 1, days(3));
      expect(await notes.last("name")).toBeNull();
      expect(asked.map(({ url }) => url)).toEqual(["https://iad1.vercel-queue.com/api/v3/topic/name", expect.stringMatching(/^https:\/\/iad1\.vercel-queue\.com\/api\/v3\/topic\/name\/consumer\/[\w-]{36}$/)]);
      expect(asked.map(({ headers }) => headers.get("Vqs-Deployment-Id"))).toEqual([null, null]);
      expect(asked[0]!.headers.get("Vqs-Retention-Seconds")).toBe("259200");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("says nothing when the notes can't be found", async () => {
    town.log.receive = async () => ({ ok: false });
    await town.misses();
    await town.fills(24);
    expect(await town.run(days(9))).toEqual([]);
  });
});

describe("the words", () => {
  const languages = readdirSync(new URL("../server/i18n", import.meta.url)).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));

  it("are there in all 17 languages, short, with no dash, exclamation mark or number of words", () => {
    expect(languages).toHaveLength(17);
    const english = [pointsFull(say(undefined)), backUp(say(undefined))].map(read);
    expect(english).toEqual([fullText, backupText]);
    for (const tag of languages) {
      const said = [pointsFull(say(tag)), backUp(say(tag))];
      if (tag !== "en") said.forEach((text, n) => expect(read(text), tag).not.toBe(english[n]));
      for (const text of said) {
        expect(read(text), tag).not.toMatch(/[\u2013\u2014!\uFF01\u00A1]|12|\$/);
        expect(text, tag).toMatch(/^<tg-emoji emoji-id="\d+">.+?<\/tg-emoji> <b>[^<]+<\/b>\n\n/);
        expect(text.split("\n").length, tag).toBeLessThanOrEqual(4);
      }
      expect(backUp(say(tag)), tag).toContain("Ryme");
      const table = JSON.parse(readFileSync(new URL(`../server/i18n/${tag}.json`, import.meta.url), "utf8")) as Record<string, string>;
      expect(Object.keys(table), tag).toEqual(expect.arrayContaining(["Points are full", "Back up your seed phrase", "Ryme never asks for it in a chat."]));
    }
  });

  it("have a button that only opens Ryme", async () => {
    await town.ask({ kind: "backup", offset: 0 }, signed(person, noon, token, "de"));
    await town.fills(24);
    await town.run(days(3));
    expect(town.chat.map(({ button }) => button)).toEqual([expect.objectContaining({ text: "Open Ryme", web_app: { url: "https://example.test/" } }), expect.objectContaining({ text: say("de")("Open Ryme"), web_app: { url: "https://example.test/" } })]);
  });
});

describe("the phone", () => {
  const setup = ({ isAllowed = true, statuses = [] as number[], notes = new PretendStore() } = {}) => {
    vi.useFakeTimers();
    const asked: Json[] = [], ask = vi.fn(async () => true);
    vi.stubGlobal("fetch", async (_: string, { body }: { body: string }) => (asked.push(JSON.parse(body).remind), new Response(null, { status: statuses.shift() ?? 202 })));
    return { asked, ask, notes, messages: messagesBy("signed", { isAllowed, notes, ask }), wait: () => vi.advanceTimersByTimeAsync(20_000) };
  };
  const at = noon + hours(24), offset = new Date().getTimezoneOffset();

  it("says each thing once, however often the app opens", async () => {
    const { asked, messages, notes, wait } = setup();
    for (let n = 0; n < 3; n += 1) {
      messages.backUp(true);
      messages.pointsFullAt(at + n * 800);
      await wait();
    }
    const later = messagesBy("signed", { isAllowed: true, notes, ask: async () => true });
    later.backUp(true);
    later.pointsFullAt(at - 2000);
    await wait();
    expect(asked).toEqual([{ kind: "backup", offset }, { kind: "points", at, offset }]);
    // A claim moves the time.
    later.pointsFullAt(at + hours(3));
    await wait();
    expect(asked.slice(2)).toEqual([{ kind: "points", at: at + hours(3), offset }]);
  });

  it("takes it back once, and only where something was said", async () => {
    const { asked, messages, notes, wait } = setup();
    messages.backUp(false);
    messages.pointsFullAt(null);
    await wait();
    expect(asked).toEqual([]);
    messages.backUp(true);
    messages.pointsFullAt(at);
    messages.backUp(false);
    messages.pointsFullAt(null);
    messages.backUp(false);
    await wait();
    expect(asked.slice(2)).toEqual([{ kind: "backup", isOver: true }, { kind: "points", isOver: true }]);
    // Nothing about it stays on the phone.
    expect([...notes.items.keys()]).toEqual([]);
  });

  it("takes it back for every device when the phrase was typed, though this one never said a word", async () => {
    const { asked, messages, wait } = setup({ isAllowed: false });
    messages.backUp(false, true);
    await wait();
    expect(asked).toEqual([{ kind: "backup", isOver: true }]);
  });

  it("says it again at the next opening when nobody heard it", async () => {
    const { asked, messages, notes, wait } = setup({ statuses: [202, 500, 500, 500] });
    messages.backUp(true);
    await wait();
    messages.backUp(false);
    await wait();
    expect(asked).toHaveLength(4);
    messagesBy("signed", { isAllowed: true, notes, ask: async () => true }).backUp(false);
    await wait();
    expect(asked.slice(4)).toEqual([{ kind: "backup", isOver: true }]);
  });

  it("asks nobody for the right to write, and says nothing without it", async () => {
    const { asked, ask, messages, wait } = setup({ isAllowed: false });
    messages.backUp(true);
    messages.pointsFullAt(at);
    await wait();
    expect([asked, ask.mock.calls.length]).toEqual([[], 0]);
  });
});

describe("in the whole app", () => {
  const settle = async () => {
    for (let turn = 0; turn < 60; turn += 1) await tick();
  };
  let phone: PretendPhone, net: PretendNetwork, points: PretendPoints;
  beforeEach(() => {
    vi.useRealTimers();
    [phone, net, points] = [new PretendPhone(), new PretendNetwork(), new PretendPoints()];
  });
  const start = () => {
    const http: typeof net.http = new PretendBook().wrap((request) => (request.url.startsWith(server) ? points.http(request) : net.http(request)));
    return net.app(phone, { http, server, who: () => null }).service;
  };

  it("a new wallet is not backed up, and a marked one is", async () => {
    const service = start();
    await service.open();
    await service.create(password);
    expect(phone.reminded.at(-1)).toEqual(["backup", true, false]);
    await start().open();
    expect(phone.reminded.at(-1)).toEqual(["backup", true, false]);
    const later = start();
    await later.open();
    await later.markBackedUp();
    expect(phone.reminded.at(-1)).toEqual(["backup", false, false]);
  });

  it("a phrase that was typed ends it for every device", async () => {
    const service = start();
    await service.open();
    await service.restore([...phraseWords], password);
    expect(phone.reminded.at(-1)).toEqual(["backup", false, true]);
  });

  it("a log out ends both", async () => {
    const service = start();
    await service.open();
    await service.create(password);
    phone.reminded.length = 0;
    await service.logOut(password);
    expect(phone.reminded).toEqual(expect.arrayContaining([["backup", false, false], ["points", null]]));
    expect(phone.reminded).not.toContainEqual(["backup", true, false]);
  });

  it("a phone that does not say what is in it ends nothing", async () => {
    phone.secrets.isSilent = true;
    expect((await start().open()).kind).toBe("unreadable");
    expect(phone.reminded).toEqual([]);
  });

  it("points say when they are full, a day after the claim, and nothing once they are full or off", async () => {
    const service = start();
    await service.open();
    await service.restore([...phraseWords], password);
    await service.notePoints("{}");
    const said = () => phone.reminded.filter(([kind]) => kind === "points").map(([, at]) => at);
    points.answers.push([200, good({ now: "90000", drip_from: "86400" })]);
    const before = net.clock.now();
    await service.points({ kind: "visit" });
    expect(Number(said().at(-1)) - before).toBeGreaterThanOrEqual(days(1) - 3_600_000);
    expect(Number(said().at(-1)) - before).toBeLessThan(days(1) - 3_600_000 + 30_000);
    expect(full / 5).toBe(days(1) / 1000);
    const count = said().length;
    points.answers.push([200, good({ now: "90000", drip_from: "3600" })]);
    await service.points({ kind: "visit" });
    expect(said()).toHaveLength(count);
    await service.notePoints(null);
    expect(said().at(-1)).toBeNull();
  });

  it("an answer that comes after a no to points starts nothing", async () => {
    const service = start();
    await service.open();
    await service.restore([...phraseWords], password);
    await service.notePoints("{}");
    let let_ = (): void => undefined;
    const { http } = points;
    Object.assign(points, { http: async (request: Parameters<typeof http>[0]) => (await new Promise<void>((resolve) => (let_ = resolve)), http(request)) });
    const late = service.points({ kind: "claim" });
    await settle();
    await service.notePoints(null);
    // One gate for the code, one for the claim.
    let_();
    await settle();
    let_();
    await late;
    expect(phone.reminded.filter(([kind]) => kind === "points").at(-1)).toEqual(["points", null]);
  });
});
