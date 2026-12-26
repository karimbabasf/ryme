// A picture of every state, at 390 x 844 unless told otherwise: node test/ui/gallery.mjs [folder] [width height] [only]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { states } from "./states.mjs";

const [folder = "shots", width = "390", height = "844", only = ""] = process.argv.slice(2);
const base = process.env.URL ?? "http://localhost:5181";
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
let trouble = 0;
for (const [name, query, steps = []] of states) {
  if (only && !only.split(",").some((part) => name.includes(part))) continue;
  const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: 2 });
  const say = (what) => {
    trouble += 1;
    console.log(`${name}: ${what}`);
  };
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && say(m.text().slice(0, 200)));
  page.on("pageerror", (e) => say(e.message));
  try {
    await page.goto(`${base}/?${query}`);
    if (process.env.TEXT) await page.evaluate((size) => (document.documentElement.style.fontSize = size), process.env.TEXT);
    await page.waitForTimeout(1300);
    for (const [act, id, text] of steps) {
      if (act === "click") await page.getByTestId(id).click({ timeout: 4000 });
      if (act === "press") await page.getByRole("button", { name: id }).first().click({ timeout: 4000 });
      if (act === "press-label") await page.getByLabel(id, { exact: true }).first().click({ timeout: 4000, force: true });
      if (act === "type") await page.getByTestId(id).fill(text, { timeout: 4000 });
      if (act === "wait") await page.waitForTimeout(id);
      if (act === "run") await page.evaluate(id);
      if (act === "hold") {
        await page.getByTestId(id === "row" ? "chat-row" : id).first().hover({ timeout: 4000 });
        await page.mouse.down();
        await page.waitForTimeout(text);
      }
      if (act === "up") await page.mouse.up();
    }
    await page.waitForTimeout(800);
    const flaws = await page.evaluate(() => {
      const found = [];
      if (document.documentElement.scrollWidth > innerWidth) found.push("overflows sideways");
      for (const e of document.querySelectorAll(".fits")) if (!e.querySelector("number-flow-react") && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > e.parentElement.getBoundingClientRect().right + 1)) found.push(`a number is cut: ${e.value ?? e.textContent}`);
      for (const e of document.querySelectorAll("button, p, h1, h2, h3, dd, dt, label, .coin-name, .coin-value")) {
        const r = e.getBoundingClientRect();
        if (r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest("[aria-hidden],.spoken,[inert],[data-pulls],[data-sideways]")) found.push(`off the side: ${e.className} "${e.textContent.slice(0, 30)}"`);
      }
      return found;
    });
    flaws.forEach(say);
  } catch (error) {
    say(error.message.split("\n")[0]);
  }
  await page.screenshot({ path: `${folder}/${name}.png` });
  await page.close();
}
await browser.close();
console.log(`${trouble} problems`);
