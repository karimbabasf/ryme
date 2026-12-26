// Whether the bot's messages work where they are live: node tools/messages.mjs [origin]. Sends nothing to anybody.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";

const origin = process.argv[2] ?? "https://ryme-telegram.vercel.app";
const token = execFileSync("security", ["find-generic-password", "-s", "ryme-bot-token", "-w"], { encoding: "utf8" }).trim();
const hmac = (key, text) => createHmac("sha256", key).update(text).digest();
const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 1 }) };
const signed = Object.entries(fields).map(([name, value]) => `${name}=${value}`).sort().join("\n");
const initData = new URLSearchParams({ ...fields, hash: hmac(hmac("WebAppData", token), signed).toString("hex") }).toString();

const ask = async (path, body, headers = {}) => (await fetch(`${origin}/${path}`, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).status;
/** What one version of the server says to another. */
const passed = JSON.stringify({ notes: true }), proof = createHmac("sha256", hmac("RymeHandover", token)).update(passed).digest("hex");
/** The first note under a name is there a moment later: on 2026-12-25 the read right after it found nothing, and the next twelve all did. */
const finds = async () => {
  let said = 0;
  for (let i = 0; i < 4 && said !== 202; i += 1) {
    if (i > 0) await new Promise((done) => setTimeout(done, 3_000));
    said = await ask("api/messages", { passed, proof });
  }
  return said;
};
const hook = { "x-telegram-bot-api-secret-token": createHmac("sha256", "RymeWebhook").update(token).digest("hex") };
const checks = [
  ["a stranger is turned away", 401, await ask("api/messages", {})],
  // Past the signature and stopped by what it asks for. Only a server with the same token gets that far.
  ["the server has the bot's token", 400, await ask("api/messages", { initData, what: { kind: "nothing" } })],
  ["it says which version it is", 200, await ask("api/messages")],
  // Without them no reminder is ever sent, and nothing else would show it.
  ["it finds the notes that reminders go by", 202, await finds()],
  ["the queue's own function has no address", 404, await ask("api/money", {})],
  ["the bot's door turns a stranger away", 401, await ask("api/bot", { update_id: 1 })],
  // An update that is not /start: let in by the secret, and nothing is sent.
  ["the bot's door knows the bot's token", 200, await ask("api/bot", { update_id: 1 }, hook)],
];
for (const [what, right, got] of checks) {
  console.error(`${got === right ? "ok  " : "FAIL"} ${what}${got === right ? "" : ` (${got}, not ${right})`}`);
  if (got !== right) process.exitCode = 1;
}
