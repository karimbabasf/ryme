import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeLocks } from "../../src/engine/locks";
import { PretendNetwork } from "../pretend-network";
import { password } from "../support";
import { IPhone, openPage } from "../../review/clients";

const root = new URL("../..", import.meta.url).pathname;

describe("Low", () => {
  /**
   * The plan's own check is "no key in logs". The pinned script writes every message to and from the phone to the console
   * (telegram-web-app.js:135 and :162), the secret that opens the Face ID copy with them.
   */
  it("L. nothing that opens the wallet is written to the page's console", async () => {
    const iphone = new IPhone(), page = await openPage(iphone), { service } = new PretendNetwork().app(page.phone as never, { locks: makeLocks(undefined) });
    await service.create(password);
    const token = await new Promise<string>((resolve) => page.telegram.BiometricManager.authenticate({}, (_, given) => resolve(given!)));
    expect(token).toHaveLength(44);
    expect(page.console.join("\n").includes(token)).toBe(false);
  });

  /**
   * A repo of its own, whose last build in dist/ came from somewhere else. A vercel that takes everything, and a live site that serves
   * exactly what was handed to it. Nothing leaves this machine.
   */
  function deployIn(change: (put: (name: string, text: string) => void, commit: () => void, at: string) => void, env: NodeJS.ProcessEnv = {}, isPushed = true) {
    const repo = mkdtempSync(join(tmpdir(), "ryme-review-")), at = join(repo, "telegram");
    mkdirSync(at);
    try {
      const put = (name: string, text: string) => (mkdirSync(join(at, name, ".."), { recursive: true }), writeFileSync(join(at, name), text));
      put("package.json", JSON.stringify({ name: "x", version: "1.0.0", private: true, scripts: { build: "node build.mjs" } }));
      put("package-lock.json", JSON.stringify({ name: "x", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "x", version: "1.0.0" } } }));
      put("build.mjs", `import { cpSync, writeFileSync } from "node:fs"; cpSync("src", "dist", { recursive: true }); writeFileSync("dist/env.js", "// " + process.env.VITE_SAMPLE + " " + process.env.NODE_ENV);`);
      put("src/index.html", "<!doctype html>what was reviewed and committed");
      put(".gitignore", readFileSync(join(root, ".gitignore"), "utf8"));
      cpSync(join(root, "vercel.json"), join(at, "vercel.json"));
      for (const tool of ["deploy.mjs", "release.mjs", "shipped.mjs"]) cpSync(join(root, "tools", tool), join(at, "tools", tool));
      put("tools/server.mjs", `import { mkdirSync, writeFileSync } from "node:fs"; mkdirSync(process.argv[2] + "/api"); writeFileSync(process.argv[2] + "/api/messages.mjs", "built");`);
      put("tools/messages.mjs", "");
      put("fake/vercel", `#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "--cwd" ]; then cp -R "$2/." "${at}/live/"; fi; shift; done\n`);
      chmodSync(join(at, "fake/vercel"), 0o755);
      put("fake/net.mjs", `import { readFileSync } from "node:fs"; import { join } from "node:path"; import { headersFor } from "../tools/release.mjs";
        globalThis.fetch = async (url) => { const path = new URL(url).pathname, live = ${JSON.stringify(join(at, "live"))};
          return new Response(readFileSync(join(live, path.slice(1) || "index.html")), { headers: headersFor(JSON.parse(readFileSync(join(live, "vercel.json"), "utf8")), path) }); };`);
      mkdirSync(join(at, "live"));
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: at, encoding: "utf8" });
      const commit = () => void (git("add", "."), git("commit", "-qm", "reviewed"));
      execFileSync("git", ["init", "-q"], { cwd: repo });
      // What went live is tagged, and the tag goes to GitHub.
      execFileSync("git", ["init", "-q", "--bare", "origin.git"], { cwd: repo });
      execFileSync("git", ["remote", "add", "origin", join(repo, "origin.git")], { cwd: repo });
      commit();
      put("dist/index.html", "<!doctype html>something else, built last week from a tree nobody committed");
      change(put, commit, at);
      if (isPushed) git("push", "--quiet", "origin", "HEAD:refs/heads/main");
      const ran = spawnSync(process.execPath, ["--import", join(at, "fake/net.mjs"), "tools/deploy.mjs", "dist"], { cwd: at, encoding: "utf8", env: { ...process.env, VERCEL_SCOPE: "somebody", ...env, PATH: `${join(at, "fake")}${delimiter}${process.env.PATH}` } });
      const live = (name: string) => (existsSync(join(at, "live", name)) ? readFileSync(join(at, "live", name), "utf8") : null);
      return { status: ran.status, said: ran.stdout.trim().split("\n").at(-1)!.replace(/(?<=commit )[0-9a-f]{7,}/, "<head>"), complained: ran.stderr, page: live("index.html"), env: live("env.js"), assets: existsSync(join(at, "live/assets")) ? readdirSync(join(at, "live/assets")).sort() : [] };
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  }

  it("L. what the deploy tool ships is what the commit builds, whatever lies in dist/ or is set in the shell", () => {
    const { complained: _, assets: __, ...ran } = deployIn(() => {}, { VITE_SAMPLE: "1", NODE_ENV: "production" });
    expect(ran).toEqual({ status: 0, said: "2 of 2 live files match commit <head>", page: "<!doctype html>what was reviewed and committed", env: "// undefined undefined" });
  });

  it("L. and it ships nothing that is not committed, nor a sample build, and says so when the live site is something else", () => {
    const unsaved = deployIn((put) => put("src/index.html", "<!doctype html>not committed"));
    expect([unsaved.status, unsaved.page, unsaved.complained.includes("Commit first")]).toEqual([1, null, true]);
    const sample = deployIn((put, commit) => (put("src/app.js", "gentle ripple canvas"), commit()));
    expect([sample.status, sample.page, sample.complained.includes("sample wallet is in this build")]).toEqual([1, null, true]);
    const other = deployIn((put, commit, at) => (put("fake/vercel", `#!/bin/sh\necho other > "${at}/live/index.html"; echo other > "${at}/live/env.js"\n`), commit()));
    expect([other.status, other.complained.includes("DIFFERENT index.html")]).toEqual([1, true]);
    const open = deployIn((put, commit, at) => (put("fake/vercel", `#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "--cwd" ]; then cp -R "$2/." "${at}/live/"; sed -i.old 's/nosniff/anything/' "${at}/live/vercel.json"; fi; shift; done\n`), commit()));
    expect([open.status, open.complained.includes("DIFFERENT index.html: x-content-type-options is anything")]).toEqual([1, true]);
  }, 60_000);

  it("and nothing without knowing whose Vercel it goes to", () => {
    const nobody = deployIn(() => {}, { VERCEL_SCOPE: "" });
    expect([nobody.status, nobody.page, nobody.complained.includes("Set VERCEL_SCOPE")]).toEqual([1, null, true]);
  }, 60_000);

  it("H. and nothing that is not on GitHub's main", () => {
    const alone = deployIn(() => {}, {}, false);
    expect([alone.status, alone.page, alone.complained.includes("is not on GitHub's main")]).toEqual([1, null, true]);
  }, 60_000);

  it("keeps what an app that is still open may ask for: the files of the last two days' releases, and always the last one's", () => {
    const named = (daysAgo: number) => `telegram-${new Date(Date.now() - daysAgo * 86_400_000).toLocaleString("sv-SE").replace(/[-:]/g, "").replace(" ", "-").slice(0, 13)}`;
    const release = (...ages: number[]) => deployIn((put, commit, at) => {
      for (const age of [...ages, 0]) {
        rmSync(join(at, "src/assets"), { recursive: true, force: true });
        put(`src/assets/agent-${age}.js`, `// ${age}`);
        put("src/assets/same.js", "// same");
        put("src/index.html", `<!doctype html>${age}`);
        commit();
        if (age) execFileSync("git", ["tag", named(age)], { cwd: at });
      }
    });
    const recent = release(9, 1.5, 1);
    expect([recent.status, recent.page, recent.assets]).toEqual([0, "<!doctype html>0", ["agent-0.js", "agent-1.5.js", "agent-1.js", "same.js"]]);
    expect(recent.said).toBe("6 of 6 live files match commit <head> and the releases before it");
    expect(release(9, 5).assets).toEqual(["agent-0.js", "agent-5.js", "same.js"]);
  }, 60_000);

  it("L. the check of the built app under the live policy can run: every file it reads is there", () => {
    const tool = readFileSync(join(root, "tools/check-bundle.mjs"), "utf8"), read = [...tool.matchAll(/readFileSync\(`\$\{root\}([^`]+)`/g)].map((found) => found[1]!);
    expect(read.length).toBeGreaterThan(0);
    expect(read.filter((name) => !existsSync(join(root, name)))).toEqual([]);
  });
});
