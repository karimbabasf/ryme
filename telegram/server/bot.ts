import { realHttp } from "../src/engine/http";
import { tryParse } from "../src/engine/json";
import { say } from "./i18n/say";
import { app, isHook, languageOf, startedIn, tell, TryLater } from "./telegram";
import { welcome } from "./words";

/**
 * POST /api/bot: the bot's door, where Telegram brings what people send it. Only /start is answered, with the welcome and the button, in
 * the language their Telegram is in.
 * Telegram tries again on anything but 2xx, so only a busy Telegram is a reason not to say 200.
 */
export async function POST(request: Request): Promise<Response> {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error("BOT_TOKEN is missing");
  if (!isHook(request.headers.get("x-telegram-bot-api-secret-token") ?? "", token)) return new Response(null, { status: 401 });
  const update = tryParse(await request.text()), chat = startedIn(update), lang = languageOf(update);
  if (chat === null) return new Response(null, { status: 200 });
  try {
    await tell(realHttp, token, app, chat, welcome(say(lang)), lang);
  } catch (error) {
    if (error instanceof TryLater) return new Response(null, { status: 503 });
    throw error;
  }
  return new Response(null, { status: 200 });
}
