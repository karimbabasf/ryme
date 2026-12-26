// Builds the commit that is checked out, ships that build, and proves that what is live is it.
// node tools/deploy.mjs
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, differences, env, git, keep, mustBeOnMain, origin, releases } from "./release.mjs";
import { filesIn, findPretend } from "./shipped.mjs";

// Whose Vercel it is stands in telegram/.env, which git never sees.
const own = new URL("../.env", import.meta.url);
if (existsSync(own)) process.loadEnvFile(own);
const scope = process.env.VERCEL_SCOPE;
if (!scope) throw new Error("Set VERCEL_SCOPE in telegram/.env: the team on Vercel that has the project.");
const project = "ryme-telegram";

const dirty = git("status", "--porcelain", ".");
if (dirty) throw new Error(`Commit first. Only what is in the commit goes live, and this is not:\n${dirty}`);
git("fetch", "--quiet", "--tags", "origin");
mustBeOnMain(git);
const commit = git("rev-parse", "--short", "HEAD"), before = releases(git);

const place = mkdtempSync(join(tmpdir(), "ryme-")), stage = join(place, project);
let wrong = 0, older = 0, isSilent = false, files = [];
try {
  const source = build(commit, place, "repo"), built = join(source, "dist"), pretend = findPretend(built);
  if (pretend.length > 0) throw new Error(`The sample wallet is in this build: ${pretend.join(", ")}`);

  cpSync(built, stage, { recursive: true });
  cpSync(join(source, "vercel.json"), join(stage, "vercel.json"));
  const kept = keep(before, place, stage);
  execFileSync("node", ["tools/server.mjs", stage], { cwd: source, env, stdio: ["ignore", "inherit", "inherit"] });
  const vercel = (...args) => execFileSync("vercel", [...args, "--cwd", stage, "--scope", scope], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  vercel("link", "--yes", "--project", project);
  vercel("deploy", "--prod", "--yes");

  files = filesIn(built);
  older = kept.length;
  const different = await differences(stage, [...files, ...kept], JSON.parse(readFileSync(join(source, "vercel.json"), "utf8")));
  wrong = different.length;
  for (const { file, why } of different) console.error(`DIFFERENT ${file}: ${why}`);
  console.log(`${kept.length} files of ${before.join(", ") || "no release before"} stay for apps that are still open`);
  try {
    execFileSync("node", ["tools/messages.mjs", origin], { cwd: source, stdio: ["ignore", "inherit", "inherit"] });
  } catch {
    isSilent = true;
  }
} finally {
  rmSync(place, { recursive: true, force: true });
}
console.log(`${files.length + older - wrong} of ${files.length + older} live files match commit ${commit}${older ? " and the releases before it" : ""}`);
// What is live has a name in git, as the server and the iPhone builds have. It is live with or without the name, so a tag that fails only says so.
if (!wrong && !isSilent && files.length > 0) {
  const tag = `telegram-${new Date().toLocaleString("sv-SE").replace(/[-:]/g, "").replace(" ", "-").slice(0, 13)}`;
  try {
    git("tag", tag, commit);
    git("push", "--quiet", "origin", tag);
  } catch (error) {
    console.error(`It is live, but the tag is not on GitHub: git tag ${tag} ${commit}; git push origin ${tag}\n${error.message}`);
  }
}
process.exit(wrong || isSilent || files.length === 0 ? 1 : 0);
