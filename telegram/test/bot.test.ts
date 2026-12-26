import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../server/bot";
import { coinMarks, marks } from "../server/emoji";
import { app as ryme, hookSecret, isHook, startedIn, tell, TryLater } from "../server/telegram";
import { say, setTables } from "../server/i18n/say";
import * as words from "../server/words";
import { parseAmount } from "../src/amount";
import type { Http, HttpRequest } from "../src/engine/http";
import { parse } from "../src/engine/json";

const token = "123456:test-token", app = "https://example.test/";
const en = say(undefined);
const usdc = { symbol: "USDC", amount: parseAmount("1234.56")! };
const sol = { symbol: "SOL", amount: parseAmount("0.31")! };

/** Every message the bot can send, filled in. */
const all = [
  words.welcome(en),
  words.pointsFull(en),
  words.backUp(en),
  words.received(en, usdc),
  words.tooLittle(en, usdc),
  words.troubleComing(en, "USDC"),
  words.nearWaits(en, { symbol: "NEAR", amount: parseAmount("0.5")! }),
  words.arrived(en, usdc, "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", "base"),
  words.cameBack(en, usdc, "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", "base"),
  words.arrivedInPart(en, usdc, usdc, "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", "base"),
  words.troubleGoing(en, "USDC", "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", "base"),
  words.late(en, "USDC", "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", "base"),
  words.gramArrived(en, { symbol: "GRAM", amount: parseAmount("2.8")! }),
  words.gramCameBack(en, { symbol: "GRAM", amount: parseAmount("2.8")! }),
  words.swapped(en, usdc, sol),
  words.swapCameBack(en, usdc, "SOL"),
  words.swappedInPart(en, usdc, sol, usdc),
  words.troubleSwapping(en, "USDC", "SOL"),
];

describe("the words", () => {
  it("lead with a mark and a bold title, and give the amount with its coin's mark", () => {
    expect(words.received(en, usdc)).toBe(
      `<tg-emoji emoji-id="${marks.received.id}">↙️</tg-emoji> <b>Received</b>\n\n<tg-emoji emoji-id="${coinMarks.USDC!.id}">🪙</tg-emoji> <b>1,234.56 USDC</b>\nIt's in your Ryme wallet.`,
    );
    expect(words.swapped(en, usdc, sol)).toContain(`<b>1,234.56 USDC</b>  →  <tg-emoji emoji-id="${coinMarks.SOL!.id}">🪙</tg-emoji> <b>0.31 SOL</b>`);
  });

  it("are HTML that Telegram takes: only its own tags, each closed, and nothing else that reads as markup", () => {
    for (const said of all) {
      const tags = [...said.matchAll(/<(\/?)([a-z-]+)[^>]*>/g)].map(([, close, name]) => `${close}${name}`);
      expect(tags.every((tag) => ["b", "/b", "tg-emoji", "/tg-emoji"].includes(tag)), said).toBe(true);
      expect(tags.filter((tag) => !tag.startsWith("/")).length).toBe(tags.filter((tag) => tag.startsWith("/")).length);
      expect(said.replace(/<[^>]+>/g, "")).not.toMatch(/[<>]|&(?!amp;|lt;|gt;)/);
    }
  });

  it("escape what they did not write", () => {
    expect(words.troubleComing(en, "<b>&")).toContain("your &lt;b&gt;&amp; deposit");
    expect(words.received(en, { symbol: "A<B", amount: parseAmount("1")! })).toContain("<b>1 A&lt;B</b>");
  });

  it("speak the person's language, with its amounts, and English for any sentence or language there is none of", () => {
    setTables({ ru: { Received: "Получено", "It's in your Ryme wallet.": "Это в вашем кошельке Ryme & нигде больше.", "Open Ryme": "Открыть Ryme" } });
    try {
      const ru = say("ru-RU");
      expect(ru.locale).toBe("ru");
      expect(words.received(ru, usdc)).toBe(
        `<tg-emoji emoji-id="${marks.received.id}">↙️</tg-emoji> <b>Получено</b>\n\n<tg-emoji emoji-id="${coinMarks.USDC!.id}">🪙</tg-emoji> <b>1\u00a0234,56 USDC</b>\nЭто в вашем кошельке Ryme &amp; нигде больше.`,
      );
      expect(words.gramArrived(ru, { symbol: "GRAM", amount: parseAmount("2.8")! })).toContain("<b>Send complete</b>");
      expect(words.openRyme(ru, app).text).toBe("Открыть Ryme");
      for (const tag of ["xx", "", undefined]) expect([say(tag).locale, words.received(say(tag), usdc)]).toEqual(["en", words.received(en, usdc)]);
    } finally {
      setTables();
    }
  });

  it("have a mark for every coin the wallet holds", async () => {
    const { coins } = await import("../src/engine/coins");
    expect(coins.filter((coin) => !coinMarks[coin.symbol]).map((coin) => coin.symbol)).toEqual([]);
  });
});

/** Telegram, answering each sendMessage with the next status. Keeps what was sent. */
function telegram(...statuses: number[]): { http: Http; sent: Record<string, unknown>[] } {
  const sent: Record<string, unknown>[] = [];
  const http: Http = async ({ body }: HttpRequest) => {
    sent.push(parse(body!) as Record<string, unknown>);
    return { status: statuses.shift() ?? 200, body: new TextEncoder().encode("{}") };
  };
  return { http, sent };
}

describe("a message", () => {
  it("goes as HTML, with the cubes on its button", async () => {
    const { http, sent } = telegram(200);
    await tell(http, token, app, 777, words.received(en, usdc));
    expect(sent).toEqual([
      {
        chat_id: "777",
        text: words.received(en, usdc),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: "Open Ryme", icon_custom_emoji_id: marks.calm.id, web_app: { url: app } }]] },
      },
    ]);
  });

  it("goes again with plain emoji when Telegram refuses the custom ones, and only then", async () => {
    const { http, sent } = telegram(400, 200);
    await tell(http, token, app, 777, words.received(en, usdc));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toBe("↙️ <b>Received</b>\n\n🪙 <b>1,234.56 USDC</b>\nIt's in your Ryme wallet.");
    expect(sent[1]!.reply_markup).toEqual({ inline_keyboard: [[{ text: "Open Ryme", web_app: { url: app } }]] });
    setTables({ ru: { "Open Ryme": "Открыть Ryme" } });
    const russian = telegram(400, 200);
    await tell(russian.http, token, app, 777, words.received(en, usdc), "ru");
    setTables();
    expect(russian.sent.map(({ reply_markup }) => reply_markup)).toEqual([
      { inline_keyboard: [[{ text: "Открыть Ryme", icon_custom_emoji_id: marks.calm.id, web_app: { url: app } }]] },
      { inline_keyboard: [[{ text: "Открыть Ryme", web_app: { url: app } }]] },
    ]);
    const blocked = telegram(403);
    await tell(blocked.http, token, app, 777, words.received(en, usdc));
    expect(blocked.sent).toHaveLength(1);
  });
});

describe("the bot's door", () => {
  afterEach(() => void (vi.unstubAllGlobals(), vi.unstubAllEnvs()));
  const raw = (text: string, type = "private", id = 777, language_code?: string) => ({
    update_id: 1,
    message: { message_id: 1, chat: { id, type }, text, ...(language_code === undefined ? {} : { from: { id, is_bot: false, first_name: "A", language_code } }) },
  });
  /** Read as the door reads it. */
  const update = (text: string, type?: string, id?: number) => parse(JSON.stringify(raw(text, type, id)));

  it("knows Start in a person's own chat, and nothing else", () => {
    expect(["/start", "/start ref-42", "/START", "/start@rymewallet_bot"].map((text) => startedIn(update(text)))).toEqual([777, 777, 777, 777]);
    expect([startedIn(update("/starter")), startedIn(update("hi /start")), startedIn(update("/start", "group")), startedIn(update("/start", "private", -5)), startedIn(undefined)]).toEqual([null, null, null, null, null]);
  });

  it("opens only to Telegram, by a secret made from the token", () => {
    expect([isHook(hookSecret(token), token), isHook(hookSecret("999:other"), token), isHook("", token), isHook("zz", token)]).toEqual([true, false, false, false]);
  });

  it("welcomes whoever pressed Start, and asks Telegram to come again only while it is busy", async () => {
    vi.stubEnv("BOT_TOKEN", token);
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    let status = 200;
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response("{}", { status });
    });
    const knock = (body: object, secret = hookSecret(token)) =>
      POST(new Request("https://example.test/api/bot", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify(body) })).then((r) => r.status);
    expect(await knock(raw("/start"), hookSecret("999:other"))).toBe(401);
    expect(await knock(raw("hello"))).toBe(200);
    expect(sent).toHaveLength(0);
    expect(await knock(raw("/start"))).toBe(200);
    expect(sent.map(({ url, body }) => [url.endsWith("/sendMessage"), body.chat_id, body.text, body.parse_mode])).toEqual([[true, "777", words.welcome(en), "HTML"]]);
    status = 429;
    expect(await knock(raw("/start"))).toBe(503);
  });

  it("welcomes in the language of the person's Telegram, and in English where there is none of it", async () => {
    vi.stubEnv("BOT_TOKEN", token);
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => (sent.push(JSON.parse(init.body)), new Response("{}", { status: 200 })));
    const knock = (body: object) =>
      POST(new Request("https://example.test/api/bot", { method: "POST", headers: { "x-telegram-bot-api-secret-token": hookSecret(token) }, body: JSON.stringify(body) }));
    setTables({ ru: { "Welcome to Ryme": "Добро пожаловать в Ryme", "Open Ryme": "Открыть Ryme" } });
    try {
      await knock(raw("/start", "private", 777, "ru"));
      await knock(raw("/start", "private", 777, "xx"));
      await knock(raw("/start"));
    } finally {
      setTables();
    }
    expect(sent[0]!.text).toBe(words.welcome(en).replace("Welcome to Ryme", "Добро пожаловать в Ryme"));
    expect(sent[0]!.reply_markup).toEqual({ inline_keyboard: [[{ text: "Открыть Ryme", icon_custom_emoji_id: marks.calm.id, web_app: { url: ryme } }]] });
    expect(sent.slice(1).map(({ text }) => text)).toEqual([words.welcome(en), words.welcome(en)]);
  });
});

it("TryLater stays the busy signal", () => expect(new TryLater(3).seconds).toBe(3));
