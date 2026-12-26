// Whether the live site is the last release, file by file and header by header: node tools/live.mjs. Only reads, and needs no login.
// It can't see what the bot's functions hold, nor a page that is served to some people only.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, differences, git, keep, origin, releases, wentLive } from "./release.mjs";
import { filesIn } from "./shipped.mjs";

const [last] = releases(git, Date.now(), "origin/main");
if (!last) throw new Error("No release on main has a tag. Were the tags fetched?");
const place = mkdtempSync(join(tmpdir(), "ryme-live-"));
let wrong = [], count = 0;
try {
  const source = build(last, place), stage = join(source, "dist"), files = filesIn(stage);
  // What stood beside it on the day it went live, not what would today.
  const kept = keep(releases(git, wentLive(last), last).filter((tag) => tag !== last), place, stage);
  const all = [...files, ...kept];
  count = all.length;
  wrong = await differences(stage, all, JSON.parse(readFileSync(join(source, "vercel.json"), "utf8")));
} finally {
  rmSync(place, { recursive: true, force: true });
}
for (const { file, why } of wrong) console.error(`DIFFERENT ${file}: ${why}`);
console.log(`${count - wrong.length} of ${count} files at ${origin} are the ones of ${last}`);
if (wrong.length > 0) {
  console.error("The live wallet page is not the last release. If nobody is deploying or went back on purpose, treat Vercel's login as stolen.");
  process.exitCode = 1;
}
