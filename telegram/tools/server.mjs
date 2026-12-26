// Builds the three functions behind the bot (its messages, the queue, its door) and the one that passes on outages into a folder: node tools/server.mjs [folder]. Each is one file with everything in it.
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";

export async function buildServer(folder, root = resolve(import.meta.dirname, "..")) {
  for (const mode of ["bot", "messages", "money", "outages"]) await build({ root, configFile: resolve(root, "vite.server.config.ts"), mode, logLevel: "error", build: { outDir: resolve(folder, "api") } });
  const made = readdirSync(resolve(folder, "api")).sort().join();
  if (made !== "bot.mjs,messages.mjs,money.mjs,outages.mjs") throw new Error(`The server is not four files: ${made}`);
}
if (process.argv[1] === import.meta.filename) await buildServer(resolve(process.argv[2] ?? "dist-server"));
