import { createHmac, timingSafeEqual } from "node:crypto";
import { days } from "../src/engine/clock";
import { type Http, type HttpAnswer, post } from "../src/engine/http";
import { at, type Json, number, text as textAt, tryParse } from "../src/engine/json";
import { say } from "./i18n/say";
import { openRyme } from "./words";

/** Where the button under a message leads. */
export const app = "https://ryme-telegram.vercel.app/";

/** A Mini App can stay open for days, and Telegram signs its data once, at the start. */
const oldest = days(3);

/** The `user` field of initData, once Telegram's own signature over all of it holds for this bot. Undefined for anything else. */
function signedUser(initData: string, token: string, now: number): Json | undefined {
  const fields = new URLSearchParams(initData), said = fields.get("hash") ?? "";
  if (new Set(fields.keys()).size !== [...fields.keys()].length || !/^[0-9a-f]{64}$/.test(said)) return undefined;
  fields.delete("hash");
  const signed = [...fields].map(([name, value]) => `${name}=${value}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  if (!timingSafeEqual(createHmac("sha256", secret).update(signed).digest(), Buffer.from(said, "hex"))) return undefined;
  const age = now - Number(fields.get("auth_date")) * 1000;
  return age > -days(1) && age < oldest ? tryParse(fields.get("user") ?? "") : undefined;
}

/** Who opened the app, by Telegram's own signature over it. Null for anything Telegram did not sign for this bot. */
export function personIn(initData: string, token: string, now: number): number | null {
  const id = number(at(signedUser(initData, token, now), "id"));
  return id !== null && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The language their Telegram is in, from the same signed field. Undefined where it says none, or nothing is signed. */
export const languageIn = (initData: string, token: string, now: number): string | undefined => textAt(at(signedUser(initData, token, now), "language_code")) ?? undefined;

/** One version of the server vouches for what it hands to the next. Both hold the bot's token, and nobody else does. */
export const proofOf = (passed: string, token: string): string => createHmac("sha256", createHmac("sha256", "RymeHandover").update(token).digest()).update(passed).digest("hex");
export const isProven = (passed: string, proof: string, token: string): boolean => /^[0-9a-f]{64}$/.test(proof) && timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(proofOf(passed, token), "hex"));

/** Telegram is busy or silent, so the same message is worth another try. */
export class TryLater extends Error {
  readonly seconds: number | null;
  constructor(seconds: number | null) {
    super("Telegram did not take the message");
    this.name = "TryLater";
    this.seconds = seconds;
  }
}

/**
 * Telegram's HTML and one button, named in `lang`. The words are ours (`words.ts`), and every value in them is escaped there. Custom emoji
 * show only while the bot's owner has Telegram Premium: if Telegram refuses the message, it goes again once with the plain emoji in their place.
 * False when the person doesn't want it: they never started the bot, or blocked it.
 */
export async function tell(http: Http, token: string, app: string, chat: number, text: string, lang?: string): Promise<boolean> {
  const send = async (said: string, button: Json): Promise<HttpAnswer> => {
    try {
      return await post(http, `https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: String(chat),
        text: said,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[button]] },
        // Long, because a message that Telegram took and answered late is sent again.
      }, 30_000);
    } catch {
      // The error of a request can name its address, and the token is in that.
      throw new TryLater(null);
    }
  };
  const open = openRyme(say(lang), app);
  let answer = await send(text, open);
  if (answer.status === 400 && text.includes("<tg-emoji")) {
    const { icon_custom_emoji_id: _, ...button } = open;
    answer = await send(text.replace(/<tg-emoji emoji-id="\d+">(.*?)<\/tg-emoji>/g, "$1"), button);
  }
  if (answer.status === 429 || answer.status >= 500) throw new TryLater(number(at(tryParse(answer.body), "parameters", "retry_after")));
  // 400 and 403: never started, blocked or deleted. That is their answer. 401 is ours to see.
  if (answer.status === 401 || answer.status === 404) throw new Error("Telegram does not know this token");
  return answer.status < 300;
}

/** What Telegram puts in the header of every update it brings to the bot's door. Made from the token, so it needs no setting of its own. */
export const hookSecret = (token: string): string => createHmac("sha256", "RymeWebhook").update(token).digest("hex");
export const isHook = (said: string, token: string): boolean => /^[0-9a-f]{64}$/.test(said) && timingSafeEqual(Buffer.from(said, "hex"), Buffer.from(hookSecret(token), "hex"));

/** The chat to welcome, when the update is somebody pressing Start (or typing /start) in a chat of their own with the bot. */
export function startedIn(update: Json | undefined): number | null {
  const message = at(update, "message");
  if (textAt(at(message, "chat", "type")) !== "private" || !/^\/start(@rymewallet_bot)?(\s|$)/i.test(textAt(at(message, "text")) ?? "")) return null;
  const chat = number(at(message, "chat", "id"));
  return chat !== null && Number.isSafeInteger(chat) && chat > 0 ? chat : null;
}

/** The language of whoever sent the update, as their Telegram says it. */
export const languageOf = (update: Json | undefined): string | undefined => textAt(at(update, "message", "from", "language_code")) ?? undefined;
