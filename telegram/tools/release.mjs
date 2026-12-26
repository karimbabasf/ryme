// What a release is: which tags may be built, how one is built, and whether the live site is it. For deploy.mjs and live.mjs.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { filesIn } from "./shipped.mjs";

export const origin = "https://ryme-telegram.vercel.app";
/** How long an app that is still open keeps finding the files of the release it came from: the agent, a send and the points are fetched when they are wanted. */
const keptFor = 2 * 24 * 60 * 60_000;

export const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

/** When a tag says it went live, on the clock of the Mac that shipped it. Nothing for a day or an hour there is none of. */
export function wentLive(tag) {
  const [, ...parts] = (/^telegram-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)$/.exec(tag) ?? []).map(Number);
  if (parts.length === 0) return undefined;
  const [year, month, day, hour, minute] = parts, at = new Date(year, month - 1, day, hour, minute);
  return at.getMonth() === month - 1 && at.getDate() === day && at.getHours() === hour && at.getMinutes() === minute ? at.getTime() : undefined;
}
/** Somebody's clock can be a day ahead of somebody else's. A tag from further on was not made by a release, and would be the last one for good. */
const ahead = 24 * 60 * 60_000;

/** The releases of the last days, newest first, and always the last one. Building one runs its code, so only what `ref` grew out of counts: anybody who can push can push a tag. */
export function releases(git, now = Date.now(), ref = "HEAD") {
  return git("tag", "--list", "telegram-*", "--merged", ref).split("\n").flatMap((tag) => {
    const at = wentLive(tag);
    return at === undefined || at > now + ahead ? [] : [{ tag, at }];
  }).sort((one, other) => other.at - one.at).filter(({ at }, index) => index === 0 || now - at < keptFor).map(({ tag }) => tag);
}

export function mustBeOnMain(git) {
  try {
    git("merge-base", "--is-ancestor", "HEAD", "origin/main");
  } catch {
    throw new Error(`${git("rev-parse", "--short", "HEAD")} is not on GitHub's main. Merge and push first.`);
  }
}

// Nothing this shell has set: VITE_SAMPLE puts the sample wallet in, and NODE_ENV leaves the build tools out.
export const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("VITE_") && name !== "NODE_ENV"));

/** Its telegram/ folder, built. The repository as the commit has it and nothing beside it: no dist/ from last week, no node_modules, no file git does not know. */
export function build(ref, place, name = ref) {
  // All of it, because the tests read the iPhone app's coin table and the type check reads the tests.
  const repo = join(place, name), source = join(repo, "telegram");
  mkdirSync(repo);
  execFileSync("tar", ["-x", "-C", repo], { input: execFileSync("git", ["-C", git("rev-parse", "--show-toplevel"), "archive", ref], { maxBuffer: 2 ** 30 }) });
  for (const args of [["ci"], ["run", "build"]]) execFileSync("npm", args, { cwd: source, env, stdio: ["ignore", "inherit", "inherit"] });
  return source;
}

/**
 * Puts the files of older releases beside the new ones, and names them. Built again from their tags and not copied from the live site,
 * so everything that is live still comes from git. A name says what is in the file, so none is in the way of a new one.
 */
export function keep(tags, place, stage) {
  const kept = [];
  for (const tag of tags) {
    const before = join(build(tag, place), "dist");
    for (const file of filesIn(before).filter((name) => name.startsWith("assets/") && !existsSync(join(stage, name)))) {
      mkdirSync(dirname(join(stage, file)), { recursive: true });
      cpSync(join(before, file), join(stage, file));
      kept.push(file);
    }
  }
  return kept;
}

/** The headers vercel.json asks for on one path. A later rule wins, as on Vercel. */
export function headersFor(config, path) {
  const wanted = {};
  for (const { source, headers } of config.headers) if (new RegExp(`^${source}$`).test(path)) for (const { key, value } of headers) wanted[key.toLowerCase()] = value;
  return wanted;
}

/** What Vercel sends of its own accord. Any other header that nobody asked for is a difference: one word in `Refresh` sends everybody to another page. */
const usual = new Set(["accept-ranges", "access-control-allow-origin", "age", "connection", "content-disposition", "content-encoding", "content-length", "content-type", "date", "etag", "keep-alive", "last-modified", "server", "transfer-encoding", "vary"]);
const kinds = { html: "text/html", js: "javascript", css: "text/css" };

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Every file whose live bytes or headers are not the ones in `folder`, with the reason. Only reads. A file that is live and not in `folder` can't be seen from outside. */
export async function differences(folder, files, config, from = origin) {
  const wrong = [];
  for (const file of files) {
    const path = file === "index.html" ? "/" : `/${file}`, why = [];
    try {
      const answer = await fetch(`${from}${path}`, { cache: "no-store", redirect: "manual" }), bytes = Buffer.from(await answer.arrayBuffer());
      if (answer.status !== 200) why.push(`answered ${answer.status}`);
      else if (hash(bytes) !== hash(readFileSync(join(folder, file)))) why.push("other content");
      const wanted = headersFor(config, path), type = answer.headers.get("content-type"), kind = kinds[file.split(".").at(-1)];
      for (const [key, value] of Object.entries(wanted)) if (answer.headers.get(key) !== value) why.push(`${key} is ${answer.headers.get(key) ?? "missing"}`);
      for (const [key, value] of answer.headers) if (!(key in wanted) && !usual.has(key) && !key.startsWith("x-vercel-")) why.push(`${key} is ${value}, and nobody asked for it`);
      if (type !== null && kind && !type.includes(kind)) why.push(`content-type is ${type}`);
    } catch (error) {
      why.push(`no answer: ${error.message}`);
    }
    if (why.length > 0) wrong.push({ file, why: why.join(", ") });
  }
  return wrong;
}
