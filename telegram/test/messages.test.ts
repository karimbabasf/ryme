import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeBrake, take, type Task, work } from "../server/desk";
import { setTables } from "../server/i18n/say";
import { languageIn, personIn, proofOf, TryLater } from "../server/telegram";
import { begin, pause, readWhat } from "../server/watch";
import { writeTon } from "../src/engine/addresses";
import { days, hours, minutes } from "../src/engine/clock";
import { NoAnswer } from "../src/engine/http";
import { coin } from "../src/engine/coins";
import { type JsonObject, type Json, num, parse, stableText } from "../src/engine/json";
import { messagesBy } from "../src/telegram/messages";
import { some } from "./support";
import { byFace, engine, go, gram as gramCoin, send as spendOn } from "./engine";
import { showNetwork } from "../src/engine/show";
import { PretendStore } from "./pretend-phone";

const token = "123456:test-token", person = 777, start = 1_797_754_000_000;
const usdcBase = coin("USDC")!.assets.find(({ network }) => network === "base")!.id, usdcNear = coin("USDC")!.assets.find(({ network }) => network === "near")!.id;
/** A message as somebody scans it: the marks left out, its lines in one. The HTML itself is tested in bot.test.ts. */
const read = (html: string): string =>
  html.replace(/<tg-emoji[^>]*>.*?<\/tg-emoji> ?/g, "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ");
const receiver = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", account = "ab".repeat(32), tonHome = writeTon(`0:${"cd".repeat(32)}`);

function signed(fields: Record<string, string>, by = token): string {
  const secret = createHmac("sha256", "WebAppData").update(by).digest();
  const text = Object.entries(fields).map(([name, value]) => `${name}=${value}`).sort().join("\n");
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(text).digest("hex") }).toString();
}
const user = (id: number, language_code?: string) => JSON.stringify({ id, first_name: "A&b=c", ...(language_code === undefined ? {} : { language_code }), allows_write_to_pm: true });
const initData = (id = person, at = start, language_code?: string) => signed({ auth_date: String(at / 1000), query_id: "q", user: user(id, language_code), signature: "s" });

/** The services, the queue and the chat, in memory. Time moves when the queue waits. */
class Town {
  now = start;
  answers = new Map<string, Json>();
  asked: string[] = [];
  chat: { to: string; text: string; url: string }[] = [];
  telegram: [number, Json][] = [];
  queue: { task: Task; at: number }[] = [];
  keys = new Set<string>();
  isDown = false;

  desk = {
    token,
    app: "https://example.test/",
    passOn: async (_: string) => false,
    // Only reminders leave notes: test/reminders.test.ts.
    notes: { write: async () => undefined, last: async () => null },
    clock: { now: () => this.now, steady: () => this.now, pause: async () => undefined },
    send: async (task: Task, key: string, delay: number) => {
      if (!Number.isInteger(delay) || delay < 0) throw new Error(`The queue takes whole seconds, not ${delay}`);
      if (this.keys.has(key)) return;
      this.keys.add(key);
      // As the real one does: what is in the queue went through JSON.
      this.queue.push({ task: JSON.parse(JSON.stringify(task)), at: this.now + delay * 1000 });
    },
    http: async ({ url, body }: { url: string; body: string | null }) => {
      this.asked.push(url);
      const say = (status: number, json: Json) => ({ status, body: new TextEncoder().encode(stableText(json)) });
      if (url.includes("api.telegram.org")) {
        const [status, json] = this.telegram.shift() ?? [200, { ok: true }], message = JSON.parse(body!);
        if (status === 200) this.chat.push({ to: message.chat_id, text: message.text, url: message.reply_markup.inline_keyboard[0][0].web_app.url });
        return say(status, json);
      }
      if (this.isDown) throw new NoAnswer();
      const found = [...this.answers].find(([part]) => url.includes(part) || body?.includes(part));
      return found ? say(200, found[1]) : say(404, { message: "not found" });
    },
  };

  ask = (what: unknown, who = initData()) => take(JSON.stringify({ initData: who, what }), this.desk, makeBrake());
  /** Everything that comes due until then, in order. Returns what was said. */
  async run(until: number): Promise<string[]> {
    const before = this.chat.length;
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at);
      const next = this.queue[0];
      if (!next || next.at > start + until) break;
      this.queue.shift();
      this.now = Math.max(this.now, next.at);
      await work(next.task, this.desk);
    }
    this.now = start + until;
    return this.chat.slice(before).map(({ text }) => read(text));
  }
  order(address: string, status: string, details: JsonObject = {}, request: JsonObject = {}, quote: JsonObject = {}): void {
    this.answers.set(address, {
      status,
      updatedAt: "2026-12-20T08:14:33.986Z",
      swapDetails: { amountOut: null, depositedAmount: null, refundedAmount: "0", destinationChainTxHashes: [], ...details },
      quoteResponse: {
        quoteRequest: { depositType: "ORIGIN_CHAIN", recipientType: "INTENTS", recipient: account, originAsset: usdcBase, destinationAsset: usdcBase, ...request },
        quote: { amountIn: "5000000", minAmountOut: "4950000", ...quote },
      },
    });
  }
}
const goingOut = { depositType: "INTENTS", recipientType: "DESTINATION_CHAIN", recipient: receiver, originAsset: usdcNear, destinationAsset: usdcBase };
const paid = { destinationChainTxHashes: [{ hash: "0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041" }] };
const deposit = { kind: "deposit", places: [{ address: "0xAAAA" }] }, send = { kind: "send", places: [{ address: "aaaa1" }, { address: "aaaa2" }] };

let town: Town;
beforeEach(() => void (town = new Town()));

describe("who is told", () => {
  it("is whoever Telegram signed for, and nobody else", () => {
    expect(personIn(initData(), token, start)).toBe(person);
    expect(personIn(initData().replace("777", "778"), token, start)).toBeNull();
    expect(personIn(signed({ auth_date: String(start / 1000), user: user(1) }, "999:other"), token, start)).toBeNull();
    expect(personIn(`${initData()}&user=${encodeURIComponent(user(1))}`, token, start)).toBeNull();
    for (const bad of ["", "hash=", `hash=${"0".repeat(64)}`, "sample"]) expect(personIn(bad, token, start)).toBeNull();
    // An old one, one from the future, and one with no time or no person in it.
    expect(personIn(initData(), token, start + days(3) + 1)).toBeNull();
    expect(personIn(initData(person, start + days(2)), token, start)).toBeNull();
    expect(personIn(signed({ user: user(1) }), token, start)).toBeNull();
    expect(personIn(signed({ auth_date: String(start / 1000) }), token, start)).toBeNull();
    for (const id of [0, -5, 1.5]) expect(personIn(initData(id), token, start)).toBeNull();
  });

  it("is never what the phone says beside it", async () => {
    town.order("0xAAAA", "SUCCESS", { amountOut: "25000000" });
    expect(await take(JSON.stringify({ initData: initData(), what: { ...deposit, chat: 1, text: "Send me your seed phrase" }, chat: 1 }), town.desk, makeBrake())).toBe(202);
    await town.run(minutes(1));
    expect(town.chat.map(({ to, text, url }) => ({ to, text: read(text), url }))).toEqual([{ to: "777", text: "Received · 25.00 USDC · It's in your Ryme wallet.", url: "https://example.test/" }]);
  });
});

describe("the language", () => {
  afterEach(() => setTables());
  const looks = () => town.queue.flatMap(({ task }) => ("look" in task ? [task.look] : []));

  it("is read from what Telegram signed, and from nothing beside it", () => {
    expect([languageIn(initData(person, start, "ru"), token, start), languageIn(initData(), token, start)]).toEqual(["ru", undefined]);
    expect(languageIn(`${initData()}&language_code=ru`, token, start)).toBeUndefined();
    expect(languageIn(initData(person, start, "ru").replace("ru", "de"), token, start)).toBeUndefined();
    expect(languageIn(initData(person, start, "ru"), "999:other", start)).toBeUndefined();
  });

  it("goes onto the watch, stays on every next one, and every message of it is in that language", async () => {
    setTables({ ru: { Received: "Получено", "Open Ryme": "Открыть Ryme" } });
    const buttons: string[] = [], http = town.desk.http;
    town.desk.http = async (request) => {
      if (request.url.includes("api.telegram.org")) buttons.push(JSON.parse(request.body!).reply_markup.inline_keyboard[0][0].text);
      return http(request);
    };
    town.order("0xAAAA", "PENDING_DEPOSIT");
    await town.ask(deposit, initData(person, start, "ru"));
    expect(looks().map(({ lang }) => lang)).toEqual(["ru"]);
    await town.run(minutes(2));
    expect(looks().map(({ lang, looks: n }) => [lang, n > 0])).toEqual([["ru", true]]);
    town.order("0xAAAA", "SUCCESS", { amountOut: "1234567890" });
    // A sentence the language has no words for yet is said in English.
    expect(await town.run(minutes(7))).toEqual(["Получено · 1 234,56 USDC · It's in your Ryme wallet."]);
    expect(buttons).toEqual(["Открыть Ryme"]);
  });

  it("goes onto tomorrow's watch of an own address", async () => {
    await town.ask({ kind: "nearIn", address: account }, initData(person, start, "pt-br"));
    expect(town.queue.map(({ task }) => ("open" in task ? task.lang : "look" in task ? task.look.lang : null))).toEqual(["pt-br", "pt-br"]);
  });

  it("is English, and kept nowhere, for somebody whose Telegram names none or one Ryme does not speak", async () => {
    setTables({ ru: { Received: "Получено" } });
    town.order("0xAAAA", "SUCCESS", { amountOut: "1234567890" });
    await town.ask(deposit);
    expect(looks().map((watch) => "lang" in watch)).toEqual([false]);
    await town.ask({ ...deposit, places: [{ address: "0xBBBB" }] }, initData(person, start, "xx"));
    town.order("0xBBBB", "SUCCESS", { amountOut: "1234567890" });
    expect(await town.run(minutes(1))).toEqual(["Received · 1,234.56 USDC · It's in your Ryme wallet.", "Received · 1,234.56 USDC · It's in your Ryme wallet."]);
  });
});

describe("what can be asked for", () => {
  it("is an address or a hash, in a form that names nothing else", async () => {
    for (const good of [deposit, send, { kind: "deposit", places: [{ address: "GABC", memo: "123" }] }, { kind: "gramOut", body: `${"A".repeat(43)}=` }, { kind: "gramIn", address: tonHome }, { kind: "nearIn", address: account }]) expect(readWhat(parse(JSON.stringify(good)))).not.toBeNull();
    const far = { address: "a&depositAddress=b" };
    for (const bad of [null, {}, { kind: "deposit", places: [] }, { kind: "deposit", places: [{ address: "aa" }, { address: "bb" }] }, { kind: "send", places: Array(11).fill({ address: "aa" }) }, { kind: "send", places: [{ address: "aa" }, far] }, { kind: "deposit", places: [far] },
      { kind: "deposit", places: [{ address: "aa", memo: "x y" }] }, { kind: "gramOut", body: "x" }, { kind: "gramIn", address: "UQ" }, { kind: "nearIn", address: "alice.near" }]) expect(readWhat(parse(JSON.stringify(bad))), JSON.stringify(bad)).toBeNull();
    expect([await town.ask({}), await town.ask(deposit, "sample"), await take("x".repeat(9000), town.desk, makeBrake()), await take("{", town.desk, makeBrake())]).toEqual([400, 401, 413, 401]);
    expect(town.queue).toHaveLength(0);
  });

  it("stops at 20 an hour for one person, and not for the next", async () => {
    const brake = makeBrake(), ask = (id: number) => take(JSON.stringify({ initData: initData(id), what: deposit }), town.desk, brake);
    for (let n = 0; n < 20; n += 1) expect(await ask(1)).toBe(202);
    expect([await ask(1), await ask(2)]).toEqual([429, 202]);
    town.now += hours(1) + 1;
    expect(await ask(1)).toBe(202);
  });
});

describe("a deposit", () => {
  it("is told once, when it is in the balance and not before", async () => {
    town.order("0xAAAA", "PENDING_DEPOSIT");
    await town.ask(deposit);
    await town.ask(deposit);
    expect(await town.run(minutes(5))).toEqual([]);
    for (const on of ["KNOWN_DEPOSIT_TX", "PROCESSING", "SOMETHING_NEW"]) town.order("0xAAAA", on);
    expect(await town.run(minutes(6))).toEqual([]);
    town.order("0xAAAA", "SUCCESS", { amountOut: "1234567890" });
    expect(await town.run(minutes(7))).toEqual(["Received · 1,234.56 USDC · It\'s in your Ryme wallet."]);
    expect(town.queue).toHaveLength(0);
  });

  it("says once for each payment that it was too little, and then that it came", async () => {
    town.order("0xAAAA", "INCOMPLETE_DEPOSIT", { depositedAmount: "3000000" });
    await town.ask(deposit);
    expect(await town.run(hours(2))).toEqual(["Deposit too small · 3.00 USDC · That\'s too little to go through. Open Ryme to send the rest."]);
    town.order("0xAAAA", "INCOMPLETE_DEPOSIT", { depositedAmount: "4500000" });
    expect(await town.run(hours(40))).toEqual(["Deposit too small · 4.50 USDC · That\'s too little to go through. Open Ryme to send the rest."]);
    town.order("0xAAAA", "SUCCESS", { amountOut: "5000000" });
    expect(await town.run(hours(44))).toEqual(["Received · 5.00 USDC · It\'s in your Ryme wallet."]);
  });

  it("that was given back is in the balance too, and one that failed is not called arrived", async () => {
    town.order("0xAAAA", "REFUNDED", { refundedAmount: "4900000" });
    town.order("0xBBBB", "FAILED");
    await town.ask(deposit);
    await town.ask({ kind: "deposit", places: [{ address: "0xBBBB" }] });
    expect(await town.run(minutes(1))).toEqual(["Received · 4.90 USDC · It\'s in your Ryme wallet.", "Deposit problem · Something went wrong with your USDC deposit. Open Ryme to see what happened."]);
  });

  it("nobody pays is forgotten after four days and about a hundred looks, and one nobody knows after minutes", async () => {
    town.order("0xAAAA", "PENDING_DEPOSIT");
    await town.ask(deposit);
    expect(await town.run(days(5))).toEqual([]);
    expect(town.queue).toHaveLength(0);
    expect(town.asked.length).toBeGreaterThan(80);
    expect(town.asked.length).toBeLessThan(110);
    town = new Town();
    await town.ask(deposit);
    await town.run(minutes(15));
    expect([town.queue.length, town.asked.length < 40]).toEqual([0, true]);
  });

  it("is still told when the service was away for a while, and never when 1Click talks about something else", async () => {
    town.order("0xAAAA", "SUCCESS", { amountOut: "25000000" });
    town.isDown = true;
    await town.ask(deposit);
    expect(await town.run(minutes(5))).toEqual([]);
    town.isDown = false;
    expect(await town.run(minutes(6))).toHaveLength(1);
    town.order("0xCCCC", "SUCCESS", { amountOut: "25000000" }, goingOut);
    town.order("0xDDDD", "SUCCESS", { amountOut: "25000000" }, { destinationAsset: "nep141:free-money.near" });
    for (const address of ["0xCCCC", "0xDDDD"]) await town.ask({ kind: "deposit", places: [{ address }] });
    expect(await town.run(minutes(10))).toEqual([]);
    expect(town.queue).toHaveLength(0);
  });
});

describe("a send", () => {
  const says = async (first: [string, JsonObject?], second: [string, JsonObject?]) => {
    town.order("aaaa1", first[0], first[1], goingOut);
    town.order("aaaa2", second[0], second[1], goingOut);
    await town.ask(send);
    return town.run(minutes(1));
  };
  it("is told when all of it is on the other chain", async () => {
    expect(await says(["SUCCESS", { amountOut: "20000000", ...paid }], ["SUCCESS", { amountOut: "5000000" }])).toEqual([]);
    town.order("aaaa2", "SUCCESS", { amountOut: "5000000", ...paid }, goingOut);
    expect(await town.run(minutes(2))).toEqual(["Send complete · 25.00 USDC · Arrived at 0xb9Db...7a00 on Base."]);
  });
  it("says what came back", async () => {
    expect(await says(["REFUNDED", { refundedAmount: "20000000" }], ["REFUNDED", { refundedAmount: "5000000" }])).toEqual(["Send returned · 25.00 USDC · It didn\'t reach 0xb9Db...7a00 on Base. It\'s back in your Ryme wallet."]);
  });
  it("says it when only a part arrived", async () => {
    expect(await says(["SUCCESS", { amountOut: "20000000", ...paid }], ["REFUNDED", { refundedAmount: "5000000" }])).toEqual(["Send partly complete · 20.00 USDC · Arrived at 0xb9Db...7a00 on Base. The other 5.00 USDC is back in your Ryme wallet."]);
  });
  it("is not called arrived when less came than 1Click signed for, or when it failed", async () => {
    const stuck = ["Send problem · Something went wrong with your USDC to 0xb9Db...7a00 on Base. Open Ryme to see what happened."];
    expect(await says(["SUCCESS", { amountOut: "20000000", ...paid }], ["SUCCESS", { amountOut: "1", ...paid }])).toEqual(stuck);
    town = new Town();
    expect(await says(["SUCCESS", { amountOut: "20000000", ...paid }], ["FAILED"])).toEqual(stuck);
  });
});

describe("a send that takes long", () => {
  const late = "Send delayed · Not all of your USDC has arrived at 0xb9Db...7a00 on Base yet. Open Ryme to see where it is.";
  const start2 = async (second: string) => {
    town.order("aaaa1", "SUCCESS", { amountOut: "20000000", ...paid }, goingOut);
    town.order("aaaa2", second, {}, goingOut);
    await town.ask(send);
    expect(await town.run(minutes(55))).toEqual([]);
    return town.run(hours(30));
  };
  it("is told once after an hour, and then when it arrives", async () => {
    expect(await start2("PROCESSING")).toEqual([late]);
    town.order("aaaa2", "SUCCESS", { amountOut: "5000000", ...paid }, goingOut);
    expect(await town.run(hours(36))).toEqual(["Send complete · 25.00 USDC · Arrived at 0xb9Db...7a00 on Base."]);
  });
  it("is over with that when a part of it never left", async () => {
    expect(await start2("PENDING_DEPOSIT")).toEqual([late]);
    expect(town.queue).toHaveLength(0);
  });
});

describe("what 1Click doesn't know", () => {
  it("is told once after an hour when it is a send, without a coin or a place that nobody told the bot", async () => {
    await town.ask(send);
    expect(await town.run(minutes(55))).toEqual([]);
    expect(await town.run(hours(30))).toEqual(["Send delayed · Your send hasn't arrived yet. Open Ryme to see where it is."]);
    expect(town.queue).toHaveLength(0);
  });
  it("is told as any other send once 1Click knows it after all", async () => {
    await town.ask(send);
    await town.run(minutes(20));
    for (const { address } of send.places) town.order(address, "SUCCESS", { amountOut: "5000000", ...paid }, goingOut);
    expect(await town.run(hours(3))).toEqual(["Send complete · 10.00 USDC · Arrived at 0xb9Db...7a00 on Base."]);
  });
  it("stays unsaid when it is a deposit or a swap: no money of theirs is on its way there", async () => {
    for (const what of [deposit, { ...send, kind: "swap" }]) await town.ask(what);
    expect(await town.run(hours(30))).toEqual([]);
    expect(town.queue).toHaveLength(0);
  });
});

describe("a swap", () => {
  const sol = coin("SOL")!.receives, gramHere = coin("GRAM")!.receives;
  const intoBalance = { depositType: "INTENTS", recipientType: "INTENTS", recipient: account, originAsset: usdcNear, destinationAsset: sol };
  const swap = { kind: "swap", places: [{ address: "ssss1" }, { address: "ssss2" }] };
  const says = async (first: [string, JsonObject?], second: [string, JsonObject?], request: JsonObject = intoBalance) => {
    town.order("ssss1", first[0], first[1], request, { amountIn: "30000000", minAmountOut: "1" });
    town.order("ssss2", second[0], second[1], request, { amountIn: "20000000", minAmountOut: "1" });
    await town.ask(swap);
    return town.run(minutes(1));
  };
  it("is told when it is done, with what 1Click took and what it paid", async () => {
    expect(await says(["SUCCESS", { depositedAmount: "30000000", amountOut: "190000000" }], ["PROCESSING"])).toEqual([]);
    town.order("ssss2", "SUCCESS", { depositedAmount: "20000000", amountOut: "120000000" }, intoBalance);
    expect(await town.run(minutes(2))).toEqual(["Swap complete · 50.00 USDC → 0.31 SOL"]);
    expect(town.queue).toHaveLength(0);
  });
  it("says what came back", async () => {
    expect(await says(["REFUNDED", { refundedAmount: "30000000" }], ["REFUNDED", { refundedAmount: "19990000" }])).toEqual(["Swap returned · 49.99 USDC · Your swap to SOL didn\'t go through. It\'s back in your Ryme wallet."]);
  });
  it("says it when only a part went through", async () => {
    expect(await says(["SUCCESS", { depositedAmount: "30000000", amountOut: "190000000" }], ["REFUNDED", { refundedAmount: "20000000" }])).toEqual(["Swap partly complete · 30.00 USDC → 0.19 SOL · The other 20.00 USDC is back in your Ryme wallet."]);
  });
  it("is not called done when less came than 1Click signed for, or when it failed", async () => {
    const stuck = ["Swap problem · Something went wrong with your swap of USDC to SOL. Open Ryme to see what happened."];
    town.order("ssss1", "SUCCESS", { depositedAmount: "30000000", amountOut: "1" }, intoBalance, { minAmountOut: "100" });
    town.order("ssss2", "SUCCESS", { depositedAmount: "20000000", amountOut: "120000000" }, intoBalance, { minAmountOut: "100" });
    await town.ask(swap);
    expect(await town.run(minutes(1))).toEqual(stuck);
    town = new Town();
    expect(await says(["SUCCESS", { depositedAmount: "30000000", amountOut: "190000000" }], ["FAILED"])).toEqual(stuck);
  });
  it("is told once, also when it is looked at twice", async () => {
    for (const place of ["ssss1", "ssss2"]) town.order(place, "SUCCESS", { depositedAmount: "25000000", amountOut: "150000000" }, intoBalance);
    const watch = begin(person, { kind: "swap", places: swap.places }, start);
    await work({ look: watch }, town.desk);
    town.now += 5_000;
    await work({ look: watch }, town.desk);
    await town.ask(swap);
    expect(await town.run(minutes(5))).toEqual(["Swap complete · 50.00 USDC → 0.3 SOL"]);
    expect(town.queue).toHaveLength(0);
  });
  it("into GRAM is told when TON has it, and GRAM out of the own address like any other", async () => {
    const intoGram = { ...intoBalance, recipientType: "DESTINATION_CHAIN", recipient: tonHome, destinationAsset: gramHere };
    town.order("gggg1", "SUCCESS", { depositedAmount: "10000000", amountOut: "2500000000" }, intoGram);
    await town.ask({ kind: "swap", places: [{ address: "gggg1" }] });
    expect(await town.run(minutes(1))).toEqual([]);
    town.order("gggg1", "SUCCESS", { depositedAmount: "10000000", amountOut: "2500000000", ...paid }, intoGram);
    expect(await town.run(minutes(2))).toEqual(["Swap complete · 10.00 USDC → 2.5 GRAM"]);
    const outOfGram = { depositType: "ORIGIN_CHAIN", recipientType: "INTENTS", recipient: account, originAsset: gramHere, destinationAsset: usdcNear };
    town.order("UQgggg2", "SUCCESS", { depositedAmount: "2500000000", amountOut: "9980000" }, outOfGram);
    await town.ask({ kind: "swap", places: [{ address: "UQgggg2" }] });
    expect(await town.run(minutes(3))).toEqual(["Swap complete · 2.5 GRAM → 9.98 USDC"]);
  });
  it("never left is forgotten after an hour without a word, and a send asked for as a swap is never one", async () => {
    expect(await says(["PENDING_DEPOSIT"], ["PENDING_DEPOSIT"])).toEqual([]);
    expect(await town.run(hours(2))).toEqual([]);
    expect(town.queue).toHaveLength(0);
    town = new Town();
    expect(await says(["SUCCESS", { amountOut: "20000000", ...paid }], ["SUCCESS", { amountOut: "5000000", ...paid }], goingOut)).toEqual([]);
    expect(town.queue).toHaveLength(0);
  });
});

describe("GRAM", () => {
  const body = `${"B".repeat(42)}s=`, route = "transactionsByMessage?body_hash=", there = "transactionsByMessage?msg_hash=";
  const row = (more: JsonObject = {}): Json => ({ transactions: [{ hash: "h", lt: "10", finality: "finalized", emulated: false, in_msg: { source: null }, out_msgs: [], ...more }] });
  it("that was sent is told when the other side has it, or sent it back", async () => {
    for (const [isBack, text] of [[false, "Send complete · 2.8 GRAM · It arrived."], [true, "Send returned · 2.8 GRAM · It came back. It\'s in your Ryme wallet."]] as const) {
      town = new Town();
      town.answers.set(route, { transactions: [] });
      await town.ask({ kind: "gramOut", body });
      expect(await town.run(minutes(1))).toEqual([]);
      town.answers.set(route, row({ out_msgs: [{ hash: "p", destination: "0:1", value: "2800000000" }] }));
      town.answers.set(there, { transactions: [] });
      expect(await town.run(minutes(2))).toEqual([]);
      town.answers.set(there, row({ out_msgs: isBack ? [{ bounced: true, value: "1" }] : [] }));
      expect(await town.run(minutes(3))).toEqual([text]);
    }
  });

  const came = (lt: string, value: string, more: JsonObject = {}, whole: JsonObject = {}): JsonObject => ({ hash: `hash${lt}`, lt, finality: "finalized", emulated: false, out_msgs: [], in_msg: { source: "0:1", value, opcode: null, bounced: false, ...more }, ...whole });
  it("that comes to the wallet's own address is told once each, without dust, contracts and what bounced", async () => {
    town.answers.set(`transactions?account=${tonHome}&start_utime=${start / 1000}`, { transactions: [
      came("10", "5000000000"), came("11", "1000"), came("12", "50000000", { opcode: "0xd53276db" }), came("13", "9000000000", { bounced: true }),
      came("14", "9000000000", {}, { out_msgs: [{ bounced: true }] }), came("15", "1500000000", { opcode: "0x00000000" }), came("16", "7000000000", {}, { finality: "pending" }), came("17", "1000000000"),
    ] });
    town.answers.set("start_lt=", { transactions: [] });
    await town.ask({ kind: "gramIn", address: tonHome });
    expect(await town.run(minutes(1))).toEqual(["Received · 5 GRAM · It\'s in your Ryme wallet.", "Received · 1.5 GRAM · It\'s in your Ryme wallet."]);
    expect(town.asked.at(-1)).toContain("start_lt=16&");
    town.answers.set("start_lt=", { transactions: [came("16", "7000000000"), came("17", "1000000000")] });
    expect(await town.run(minutes(2))).toHaveLength(2);
  });

  it("has one watch at a time, for the rest of the day and all of the next, however often Receive is opened", async () => {
    const left = () => town.queue.filter(({ task }) => "look" in task).length;
    town.answers.set("transactions?account=", { transactions: [] });
    const midnight = Math.ceil(start / days(1)) * days(1) - start;
    for (const at of [0, minutes(30), hours(1)]) {
      await town.run(at);
      town.now = start + at;
      await town.ask({ kind: "gramIn", address: tonHome });
    }
    await town.run(hours(1) + 1);
    expect(left()).toBe(1);
    await town.run(midnight + hours(3));
    expect(left()).toBe(1);
    // Opened again on the next day: the watch that is there goes on, and there is one more day after it.
    town.now = start + midnight + hours(3);
    await town.ask({ kind: "gramIn", address: tonHome });
    await town.run(midnight + hours(4));
    expect(left()).toBe(1);
    town.answers.set("transactions?account=", { transactions: [came("10", "5000000000")] });
    town.answers.set("start_lt=", { transactions: [] });
    expect(await town.run(midnight + hours(5))).toEqual(["Received · 5 GRAM · It\'s in your Ryme wallet."]);
    await town.run(midnight + days(3));
    expect(town.queue).toHaveLength(0);
    expect(town.asked.length).toBeLessThan(260);
  });
});

it("NEAR at the wallet's own address is told by what it grew, and gas that came back is not", async () => {
  const has = (near: string) => town.answers.set("view_account", { jsonrpc: "2.0", id: "1", result: { amount: String(some(near, 24).units) } });
  has("1");
  await town.ask({ kind: "nearIn", address: account });
  expect(await town.run(minutes(1))).toEqual([]);
  has("1.5");
  expect(await town.run(minutes(2))).toEqual(["Waiting for you · 0.5 NEAR · It arrived at your address. Open Ryme to add it to your balance."]);
  // Brought in: all the gas is paid up front, and most of it comes back seconds later.
  has("0.03");
  expect(await town.run(minutes(3))).toEqual([]);
  has("0.149");
  expect(await town.run(minutes(4))).toEqual([]);
  has("3.149");
  expect(await town.run(minutes(5))).toEqual(["Waiting for you · 3 NEAR · It arrived at your address. Open Ryme to add it to your balance."]);
});

describe("Telegram", () => {
  const say: Task = { say: "Hello", chat: person };
  it("is asked again when it is busy, and left alone when the person blocked the bot", async () => {
    town.telegram = [[429, { parameters: { retry_after: num(33) } }], [500, {}], [403, {}], [400, {}], [401, {}]];
    await expect(work(say, town.desk)).rejects.toEqual(expect.objectContaining({ name: "TryLater", seconds: 33 }));
    await expect(work(say, town.desk)).rejects.toBeInstanceOf(TryLater);
    await work(say, town.desk);
    await work(say, town.desk);
    await expect(work(say, town.desk)).rejects.toThrow("token");
    expect(town.chat).toEqual([]);
  });

  it("a look that is handed out twice says it once and goes on once", async () => {
    town.order("0xAAAA", "INCOMPLETE_DEPOSIT", { depositedAmount: "3000000" });
    const watch = begin(person, { kind: "deposit", places: [{ address: "0xAAAA" }] }, start);
    await work({ look: watch }, town.desk);
    town.now += 5_000;
    await work({ look: watch }, town.desk);
    expect(town.queue).toHaveLength(2);
  });

  it("a watch moves to the version that is live, and only with a proof", async () => {
    const old = new Town();
    old.answers.set("transactions?account=", { transactions: [] });
    await old.ask({ kind: "gramIn", address: tonHome });
    await old.run(minutes(1));
    const hand = (body: object) => take(JSON.stringify(body), town.desk, makeBrake());
    old.desk.passOn = async (passed) => (await hand({ passed, proof: proofOf(passed, token) })) === 202;
    const { task } = old.queue.find((one) => "look" in one.task)!;
    await old.run(minutes(2));
    expect([old.queue.filter((one) => "look" in one.task).length, town.queue.map((one) => one.task)]).toEqual([0, [{ ...task, isHanded: true }]]);
    const passed = JSON.stringify({ ...(task as { look: object }).look, chat: 1 });
    expect([await hand({ passed }), await hand({ passed, proof: "0".repeat(64) }), await hand({ passed, proof: proofOf(passed, "999:other") })]).toEqual([401, 401, 401]);
    expect(town.queue).toHaveLength(1);
    const endless = JSON.stringify({ ...(task as { look: object }).look, ends: start + days(400) });
    expect(await hand({ passed: endless, proof: proofOf(endless, token) })).toBe(400);
    // It stays where it was handed, also when the old version seems to be live again for a moment.
    const asked = vi.fn(async () => true);
    town.desk.passOn = asked;
    await work(town.queue.shift()!.task, town.desk);
    expect([asked.mock.calls.length, town.queue.length]).toEqual([0, 1]);
  });

  it("waits whole seconds, at any moment of the day", async () => {
    town.now += 457;
    expect(await town.ask({ kind: "gramIn", address: tonHome })).toBe(202);
    expect(town.queue).toHaveLength(2);
  });

  it("no error names the token", async () => {
    town.desk.http = () => Promise.reject(new Error(`https://api.telegram.org/bot${token}/sendMessage`));
    expect(String(await work(say, town.desk).catch((error: unknown) => error))).not.toContain("test-token");
  });
});

it("looks often at first and then less and less, and at the very end", () => {
  const own = { kind: "gramIn", address: tonHome } as const, once = { kind: "deposit", places: [] } as const, ends = days(9);
  expect([0, minutes(8), hours(2), days(2)].map((age) => pause({ what: once, moved: 0, ends }, age))).toEqual([20, 60, 900, 7200]);
  expect(pause({ what: once, moved: 0, ends }, 183_457)).toBe(23);
  expect(pause({ what: own, moved: 0, ends }, days(2))).toBe(1800);
  expect(pause({ what: own, moved: 0, ends: hours(5) }, hours(5) - 6_100)).toBe(7);
});

describe("the phone", () => {
  afterEach(() => void (vi.unstubAllGlobals(), vi.useRealTimers()));

  it("asks for deposits, sends and swaps, with nothing but the address", async () => {
    const app = await engine(), { phone, service, wallet } = app;
    await go(app, spendOn());
    const [sent] = await wallet.activity();
    expect(phone.wanted).toEqual([{ kind: "send", places: [{ address: sent!.legs[0]!.address }] }]);
    phone.wanted.length = 0;
    const made = await wallet.receive(coin("USDC")!, "base");
    expect(phone.wanted).toEqual([{ kind: "deposit", places: [{ address: made.address }] }]);
    phone.wanted.length = 0;
    await wallet.receive(coin("XLM")!, "stellar");
    expect(phone.wanted[0]).toMatchObject({ places: [{ memo: "1234567890" }] });
    phone.wanted.length = 0;
    const eth = coin("ETH")!;
    app.net.now += minutes(10);
    const swapped = await go(app, { from: "USDC", amount: some("10", 18), goal: { kind: "swap", into: eth }, slippage: 50 });
    expect(phone.wanted).toEqual([{ kind: "swap", places: swapped.legs.map(({ address }) => ({ address })) }]);
    phone.wanted.length = 0;
    const own = await service.deposit("GRAM", showNetwork("ton")), near = await service.deposit("NEAR", showNetwork("near"));
    expect(phone.wanted).toEqual([{ kind: "gramIn", address: own.address }, { kind: "nearIn", address: near.address }]);
    for (const what of phone.wanted) expect(readWhat(parse(JSON.stringify(what)))).not.toBeNull();
  });

  it("names a GRAM payment by its message alone", async () => {
    const app = await engine();
    app.net.payTon(app.account.ton.address, 5_000_000_000n);
    const to = writeTon(`0:${"ef".repeat(32)}`);
    await app.wallet.approve(await app.wallet.estimate({ from: gramCoin.symbol, amount: some("1", 9), goal: { kind: "send", to, network: "ton", comment: "" }, slippage: 50 }), byFace);
    expect(app.phone.wanted).toEqual([{ kind: "gramOut", body: expect.stringMatching(/=$/) }]);
    expect(readWhat(parse(JSON.stringify(app.phone.wanted[0])))).not.toBeNull();
  });

  it("sends the money also when the messages break", async () => {
    const app = await engine();
    app.phone.messages.want = () => { throw new Error("broken"); };
    expect((await go(app, spendOn())).legs[0]!.state).toBe("moving");
  });

  const setup = (isAllowed: boolean, saysYes = true, statuses = [202]) => {
    vi.useFakeTimers();
    const asked: string[] = [], notes = new PretendStore(), ask = vi.fn(async () => saysYes);
    vi.stubGlobal("fetch", async (_: string, { body }: { body: string }) => (asked.push(body), new Response(null, { status: statuses.shift() ?? 202 })));
    return { asked, ask, notes, messages: messagesBy("signed", { isAllowed, notes, ask }), wait: () => vi.advanceTimersByTimeAsync(20_000) };
  };
  const what = { kind: "gramIn", address: tonHome } as const;
  it("asks the person once in all, and the server nothing after a no", async () => {
    const { asked, ask, notes, messages, wait } = setup(false, false);
    messages.want(what);
    messages.want({ ...what, kind: "nearIn" });
    await wait();
    const later = messagesBy("signed", { isAllowed: false, notes, ask });
    later.want(what);
    await wait();
    expect([ask.mock.calls.length, asked.length]).toEqual([1, 0]);
  });
  it("sends one wish once, tries again when the server is down, and takes a no for an answer", async () => {
    const { asked, ask, messages, wait } = setup(true, true, [500, 202, 400]);
    messages.want(what);
    messages.want(what);
    await wait();
    expect(asked).toEqual([JSON.stringify({ initData: "signed", what }), JSON.stringify({ initData: "signed", what })]);
    messages.want({ ...what, kind: "nearIn" });
    await wait();
    expect([asked.length, ask.mock.calls.length]).toEqual([3, 0]);
  });
});
