// The engine as the phone gets it: how big it is, what must not be in it, and whether it works in a real browser under the
// CSP of vercel.json. Then the whole app as it ships. Run: npm run check:bundle, and with "-- --live" it also asks the real
// services from the page.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, webkit } from "playwright";
import { build } from "vite";
import { findPretend, firstLoad, pretend } from "./shipped.mjs";

const root = new URL("..", import.meta.url).pathname;
const target = ["es2022", "safari16.4"];
const problems = [], results = [];
const check = (isFine, what) => {
  console.log(`${isFine ? "ok  " : "FAIL"} ${what}`);
  if (!isFine) problems.push(what);
};

async function bundle(code) {
  const id = `${root}__entry.ts`;
  const made = await build({
    root, configFile: false, logLevel: "error", publicDir: false,
    plugins: [{ name: "entry", resolveId: (asked) => (asked === "entry" ? id : null), load: (asked) => (asked === id ? code : null) }],
    build: { write: false, target, modulePreload: { polyfill: false }, rollupOptions: { input: "entry" } },
  });
  return (Array.isArray(made) ? made[0] : made).output.filter((one) => one.type === "chunk");
}

// 1. Size and contents
const chunks = await bundle(`import { createWallet } from "./src/engine/index.ts"; globalThis.createWallet = createWallet;`);
const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
const eager = new Set();
const follow = (name) => {
  if (eager.has(name) || !byName.has(name)) return;
  eager.add(name);
  byName.get(name).imports.forEach(follow);
};
follow(chunks.find((chunk) => chunk.isEntry).fileName);
const size = (some) => some.reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0) / 1024;
const first = chunks.filter((chunk) => eager.has(chunk.fileName)), later = chunks.filter((chunk) => !eager.has(chunk.fileName));
console.log(`eager ${size(first).toFixed(1)} KB gzipped`);
for (const chunk of later) console.log(`lazy  ${size([chunk]).toFixed(1)} KB gzipped  ${chunk.name}`);
// 75 until the third review: naming the wallet in every call to the vault, and the face that has to give its secret back, took 0.4 KB.
check(size(first) < 80, "the part every start loads is under 80 KB gzipped");
const modules = chunks.flatMap((chunk) => Object.keys(chunk.modules));
for (const name of ["axios", "zod", "@trustwallet", "elliptic", "secp256k1", "bn.js", "follow-redirects", "node:", "readable-stream", "TonClient"]) check(!modules.some((id) => id.includes(`/${name}`)), `no ${name} in the bundle`);
check(!first.some((chunk) => Object.keys(chunk.modules).some((id) => id.includes("@ton/") || id.includes("@near-js/"))), "the TON and NEAR libraries load later");
check(!first.some((chunk) => Object.keys(chunk.modules).some((id) => id.includes("wordlists/english"))), "the word list of the seed phrase loads later");
const all = chunks.map((chunk) => chunk.code).join("\n");
check(!/\beval\(|new Function\(|WebAssembly/.test(all), "nothing that the CSP would stop");
const hosts = new Set([...all.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((found) => found[1]));
console.log(`hosts named in it: ${[...hosts].join(", ")}`);

// 2. In a browser
const policy = JSON.parse(readFileSync(`${root}vercel.json`, "utf8")).headers[0].headers.find(({ key }) => key === "Content-Security-Policy").value;
const parts = new Map((await bundle(`import "./tools/browser-check.ts";`)).map((chunk) => [`/${chunk.fileName}`, chunk]));
const entry = [...parts].find(([, chunk]) => chunk.isEntry)[0];
const server = http.createServer(({ url }, answer) => {
  answer.setHeader("Content-Security-Policy", policy);
  const chunk = parts.get(url);
  answer.setHeader("Content-Type", chunk ? "text/javascript" : "text/html");
  answer.end(chunk ? chunk.code : `<!doctype html><title>check</title><script type="module" src="${entry}"></script>`);
});
await new Promise((ready) => server.listen(0, ready));
const address = `http://localhost:${server.address().port}/`;
const expected = {
  signed: ["94462f18745d673a00ef19445bbf74f710831a3e4dbb12bf54e969b640a2da73", "96ea92b4b15352f816822b8a193dff2676f9f54bf5cf5be9810d8fbdfe8920e1", "071016fe38564e424b7667a14825f0c7a1a52f28704b31426e62b3ba8c27c85c"],
};
for (const [name, browser] of [["WebKit", webkit], ["Chromium", chromium]]) {
  const running = await browser.launch(), context = await running.newContext(), said = [];
  const open = async () => {
    const page = await context.newPage();
    page.on("console", (message) => said.push(message.text()));
    page.on("pageerror", (error) => said.push(String(error)));
    await page.goto(address);
    await page.waitForFunction(() => "engine" in globalThis);
    return page;
  };
  const page = await open();
  check((await page.evaluate(() => globalThis.engine.hasBuffer())) === false, `${name}: no Buffer before TON is loaded`);
  check((await page.evaluate(() => globalThis.engine.door())).kind === "empty", `${name}: an empty phone is empty`);
  const made = await page.evaluate(() => globalThis.engine.restore());
  console.log(`      ${name}: ${JSON.stringify(made.times)} ms, NEAR ${made.near.slice(0, 8)}..., TON ${made.ton.slice(0, 8)}..., deposit ${made.nearHash.slice(0, 8)}...`);
  check(JSON.stringify(made.signed) === JSON.stringify(expected.signed), `${name}: signs the same TON messages as Node`);
  check(made.words === true, `${name}: shows the words it was given`);
  results.push(made);
  const second = await open();
  check((await second.evaluate(() => globalThis.engine.door())).kind === "locked", `${name}: a second copy finds the wallet`);
  const bothWrite = async (hasLocks) => {
    const before = await page.evaluate(() => globalThis.engine.moves());
    await Promise.allSettled([page, second].map((each) => each.evaluate((locks) => globalThis.engine.write(40, locks), hasLocks)));
    return (await page.evaluate(() => globalThis.engine.moves())) - before;
  };
  check((await bothWrite(true)) === 80, `${name}: two copies writing at once lose nothing`);
  // The same without the lock, or the line above would prove nothing.
  check((await bothWrite(false)) < 80, `${name}: and without the lock between pages they do`);
  if (process.argv.includes("--live")) {
    const found = await page.evaluate(() => globalThis.engine.live()).catch((error) => ({ error: String(error) }));
    console.log(`      ${name}, the real services: ${JSON.stringify(found)}`);
    check(found.nearNodes?.length === 2 && found.nearNodes.every(Boolean) && found.coins === 25 && found.prices === 25 && found.chart > 60 && found.lag < 30 && found.ether > 0, `${name}: every service answers a page`);
    if (typeof found.gram !== "number") {
      console.log(`note  ${name}: 1Click pays out no GRAM on TON right now, in its words: ${found.gram}`);
      const no = said.findIndex((line) => line.includes("status of 400"));
      if (no >= 0) said.splice(no, 1);
    }
  }
  check(said.length === 0, `${name}: nothing on the console${said.length ? `: ${said.slice(0, 3).join(" | ")}` : ""}`);
  await running.close();
}
server.close();
check(new Set(results.map(({ near, ton, nearHash }) => near + ton + nearHash)).size === 1, "both browsers make the same wallet and the same NEAR transaction");

// 3. The app as it ships, and the build that has the sample wallet in it, which proves that the search finds it
const made = (sample) => {
  const folder = mkdtempSync(join(tmpdir(), "ryme-check-"));
  execFileSync(process.execPath, [`${root}node_modules/vite/bin/vite.js`, "build", "--outDir", folder, "--logLevel", "error"], { cwd: root, env: { ...process.env, NODE_ENV: "production", VITE_SAMPLE: sample } });
  return folder;
};
const shipped = made(""), pretending = made("1");
try {
  const { first: start, logos, files, later: rest } = firstLoad(shipped);
  console.log(`first load ${start.toFixed(1)} KB (${files.map(([name, kb]) => `${name.split("/").at(-1)} ${kb.toFixed(1)}`).join(", ")}), then up to ${logos.toFixed(1)} KB of coin logos`);
  // 266 since 2026-12-21: the book sync's three hooks and the bounded read of its answers. The seed phrase's word list left it the same day and won 6 KB.
  check(start < 266, "the first load is under 266 KB: code, styles, fonts and Telegram's script");
  const ton = rest.find(([name]) => name.includes("ton-message"));
  check(ton !== undefined && !readFileSync(join(shipped, "index.html"), "utf8").includes("ton-message"), `the TON code comes later (${ton?.[1].toFixed(1)} KB)`);
  check(findPretend(shipped).length === 0, "no sample wallet and no pretend Telegram in it");
  check(findPretend(pretending).length === pretend.length, "and the same search finds all of them in a sample build");
  const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  check(digest(join(shipped, "telegram-web-app.js")) === "baa788a6f686f4238db1b82ce8e76470930af7411b18b521ebb95a2c1480a267", "Telegram's own script is the pinned one, byte for byte");
} finally {
  for (const folder of [shipped, pretending]) rmSync(folder, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.log(`\n${problems.length} problems`);
  process.exit(1);
}
