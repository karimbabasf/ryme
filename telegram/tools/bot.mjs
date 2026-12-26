// The bot's profile and its button: everything about it that is not code in the app. Safe to run again.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const token = execFileSync("security", ["find-generic-password", "-s", "ryme-bot-token", "-w"], { encoding: "utf8" }).trim();
const url = process.argv[2] ?? "https://ryme-telegram.vercel.app/";
const steps = {
  setMyName: { name: "Ryme Wallet" },
  // On its profile, and under its name when somebody shares it. Short and plain, with the website.
  setMyShortDescription: { short_description: "The simple crypto wallet in Telegram. rymewallet.com" },
  // In the empty chat, above Start.
  setMyDescription: { description: "The simple crypto wallet, right here in Telegram.\n\nSend, receive and swap in a few taps. Only you hold the key.\n\nrymewallet.com" },
  // Where Telegram brings what people send the bot: /start gets the welcome (server/bot.ts). The secret is server/telegram.ts's hookSecret.
  setWebhook: { url: new URL("api/bot", url).href, secret_token: createHmac("sha256", "RymeWebhook").update(token).digest("hex"), allowed_updates: ["message"], drop_pending_updates: true },
  setChatMenuButton: { menu_button: { type: "web_app", text: "Ryme", web_app: { url } } },
};

async function ask(method, options) {
  const answer = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", ...options }).then((r) => r.json()).catch(() => ({ description: "no answer" }));
  console.log(method, answer.ok ? "ok" : answer.description);
  if (!answer.ok) process.exitCode = 1;
}

for (const [method, body] of Object.entries(steps)) await ask(method, { headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const form = new FormData();
form.set("photo", JSON.stringify({ type: "static", photo: "attach://file" }));
form.set("file", new Blob([readFileSync(new URL("../../brand/bot/photo.jpg", import.meta.url))], { type: "image/jpeg" }), "photo.jpg");
await ask("setMyProfilePhoto", { body: form });
