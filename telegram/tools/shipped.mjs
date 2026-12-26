// What a built folder really holds. Used by check-bundle.mjs, and by deploy.mjs before anything goes live.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

/** Words that only the sample wallet and the pretend Telegram use. The build that has them proves the search. */
export const pretend = ["plain sample", "gentle ripple canvas", "pretend-bar", "tg-back", "offline-cold", "face-slow", "I only know a few answers"];

export const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => relative(folder, join(one.parentPath, one.name)));

export function findPretend(folder) {
  const everything = filesIn(folder).filter((name) => /\.(js|css|html)$/.test(name)).map((name) => readFileSync(join(folder, name), "utf8")).join("\n");
  return pretend.filter((word) => everything.includes(word));
}

/** What a phone fetches before the first page is drawn, and what comes later, in KB as they travel. */
export function firstLoad(folder) {
  const size = (name) => (/\.(js|css|html)$/.test(name) ? gzipSync(readFileSync(join(folder, name))).length : readFileSync(join(folder, name)).length) / 1024;
  const page = readFileSync(join(folder, "index.html"), "utf8"), names = filesIn(folder);
  const first = ["index.html", ...names.filter((name) => page.includes(`/${name}"`) || name.endsWith(".woff2"))], logos = names.filter((name) => name.endsWith(".webp"));
  const sum = (some) => some.reduce((total, name) => total + size(name), 0);
  return { first: sum(first), logos: sum(logos), files: first.map((name) => [name, size(name)]), later: names.filter((name) => !first.includes(name) && !logos.includes(name)).map((name) => [name, size(name)]) };
}

if (process.argv[1]?.endsWith("shipped.mjs")) {
  const folder = process.argv[2] ?? "dist", found = findPretend(folder), { first, logos, files, later } = firstLoad(folder);
  for (const [name, kb] of files) console.log(`first ${kb.toFixed(1).padStart(6)} KB  ${name}`);
  console.log(`first ${first.toFixed(1)} KB in all, then up to ${logos.toFixed(1)} KB of coin logos`);
  for (const [name, kb] of later) console.log(`later ${kb.toFixed(1).padStart(6)} KB  ${name}`);
  console.log(found.length === 0 ? "nothing pretend in it" : `PRETEND THINGS IN IT: ${found.join(", ")}`);
  process.exitCode = found.length === 0 && first < 266 ? 0 : 1;
}
