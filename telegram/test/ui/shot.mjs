// Pictures of any state: node test/ui/shot.mjs <out.png> "<query>" [width height] [steps as JSON: [["click","testid"],["wait",ms],["type","testid","text"]]]
import { chromium } from "playwright";
const [out, query, width = "390", height = "844", steps = "[]"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: 2, reducedMotion: process.env.STILL ? "reduce" : "no-preference" });
page.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log("console:", m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("page error:", e.message.slice(0, 300)));
await page.goto(`http://localhost:5181/?${query}`);
await page.waitForTimeout(900);
for (const [act, id, text] of JSON.parse(steps)) {
  if (act === "click") await page.getByTestId(id).click();
  if (act === "type") await page.getByTestId(id).fill(text);
  if (act === "key") await page.keyboard.press(id);
  if (act === "wait") await page.waitForTimeout(id);
  if (act === "shot") await page.screenshot({ path: id });
}
await page.waitForTimeout(700);
await page.screenshot({ path: out });
const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
if (wide) console.log("OVERFLOWS SIDEWAYS");
await browser.close();
