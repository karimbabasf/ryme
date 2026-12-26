import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { differences, mustBeOnMain, releases } from "../tools/release.mjs";

// The release Mac builds what a tag names, so a tag that main never saw must not reach it.
const now = new Date(2026, 11, 25, 12, 0).getTime();
let place: string, git: (...args: string[]) => string;

beforeEach(() => {
  place = mkdtempSync(join(tmpdir(), "ryme-release-"));
  git = (...args) => execFileSync("git", ["-C", place, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", "--initial-branch=main");
  commit("one");
});
afterEach(() => rmSync(place, { recursive: true, force: true }));

function commit(text: string) {
  writeFileSync(join(place, "file"), text);
  git("add", "file");
  git("commit", "--quiet", "--no-verify", "-m", text);
}
const pushed = () => git("update-ref", "refs/remotes/origin/main", "main");

test("a planted tag is never built", () => {
  git("tag", "telegram-20261224-1506");
  git("checkout", "--quiet", "-b", "planted");
  commit("runs code on the release Mac");
  git("tag", "telegram-20261225-1100");
  git("checkout", "--quiet", "main");
  expect(releases(git, now)).toEqual(["telegram-20261224-1506"]);
});

test("the last two days stay, newest first, and always the last one", () => {
  for (const tag of ["telegram-20261220-0900", "telegram-20261224-1506", "telegram-20261225-0800", "telegram-next", "ios-202612251000"]) git("tag", tag);
  expect(releases(git, now)).toEqual(["telegram-20261225-0800", "telegram-20261224-1506"]);
  expect(releases(git, new Date(2027, 5, 1).getTime())).toEqual(["telegram-20261225-0800"]);
});

test("only what is on GitHub's main goes live", () => {
  pushed();
  expect(() => mustBeOnMain(git)).not.toThrow();
  commit("two");
  expect(() => mustBeOnMain(git)).toThrow(/is not on GitHub's main/);
  pushed();
  expect(() => mustBeOnMain(git)).not.toThrow();
});

test("a tag from no day there is, or from days ahead, is no release", () => {
  for (const tag of ["telegram-20261225-1100", "telegram-20261225-9999", "telegram-20261332-0000", "telegram-20991231-2359"]) git("tag", tag);
  expect(releases(git, now)).toEqual(["telegram-20261225-1100"]);
  // GitHub's clock is on UTC, and the Mac that ships can be in China.
  git("tag", "telegram-20261226-0200");
  expect(releases(git, now)).toEqual(["telegram-20261226-0200", "telegram-20261225-1100"]);
});

describe("the live page is the release only when nothing at all is different", () => {
  const config = { headers: [{ source: "/(.*)", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] }] };
  /** Everything right, as Vercel sends it, but for what `also` does. */
  async function ask(also: (...args: Parameters<RequestListener>) => boolean | void = () => {}) {
    writeFileSync(join(place, "index.html"), "<p>wallet");
    const server = createServer((request, answer) => {
      for (const [key, value] of Object.entries({ "X-Content-Type-Options": "nosniff", "Content-Type": "text/html; charset=utf-8", "Content-Disposition": "inline", "Access-Control-Allow-Origin": "*", Server: "Vercel", "X-Vercel-Cache": "HIT", Age: "3" })) answer.setHeader(key, value);
      if (!also(request, answer)) answer.end("<p>wallet");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      return (await differences(place, ["index.html"], config, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)).map(({ why }: { why: string }) => why);
    } finally {
      server.close();
    }
  }

  test("and then it says so", async () => expect(await ask()).toEqual([]));
  test("a header that sends everybody somewhere else", async () => {
    expect(await ask((_, answer) => void answer.setHeader("Refresh", "0; url=/new.html"))).toEqual(["refresh is 0; url=/new.html, and nobody asked for it"]);
    expect(await ask((_, answer) => void answer.setHeader("Link", "</new.js>; rel=modulepreload"))).toEqual(["link is </new.js>; rel=modulepreload, and nobody asked for it"]);
    expect(await ask((_, answer) => void answer.setHeader("Set-Cookie", "a=b"))).toEqual(["set-cookie is a=b, and nobody asked for it"]);
  });
  test("an address that leads to another one, though the right page is there", async () => {
    expect(await ask((request, answer) => request.url === "/" && (answer.writeHead(307, { Location: "/same" }).end(), true))).toEqual([expect.stringContaining("answered 307")]);
  });
  test("a page that is served as something else, or that other pages may not read any more than they should", async () => {
    expect(await ask((_, answer) => void answer.setHeader("Content-Type", "text/plain"))).toEqual(["content-type is text/plain"]);
  });
});
