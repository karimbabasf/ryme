// Worst frame of the core movements under a slowed CPU: node test/ui/frames.mjs [url] [rate]
import { chromium } from "playwright";
const [base = "http://localhost:5181", rate = "4"] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--enable-gpu-rasterization"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await page.goto(`${base}/?sample=${process.env.SAMPLE ?? "full"}&open`);
await page.waitForTimeout(1500);
const client = await page.context().newCDPSession(page);
await client.send("Emulation.setCPUThrottlingRate", { rate: +rate });
await page.waitForTimeout(500);
const walk = async (name, id, rounds = 1) => {
  const result = await page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const times = [];
        let left = 48; // ten before the tap, then the 620 ms of one glide
        const el = document.querySelector(`[data-testid="${id}"]`);
        const step = (now) => {
          times.push(now);
          if (times.length === 10) el.click();
          if (--left > 0) requestAnimationFrame(step);
          else {
            const gaps = times.slice(1).map((t, i) => t - times[i]);
            resolve({ before: Math.max(...gaps.slice(0, 8)), worst: Math.max(...gaps.slice(8)), over32: gaps.slice(8).filter((g) => g > 32).length });
          }
        };
        requestAnimationFrame(step);
      }),
    id,
  );
  console.log(`${name.padEnd(18)} worst ${result.worst.toFixed(1)} ms, over 32 ms: ${result.over32} (idle ${result.before.toFixed(1)})`);
  await page.waitForTimeout(700);
};
for (let round = 1; round <= 3; round++) {
  await walk(`open ETH ${round}`, "coin-ETH");
  await walk(`to activity ${round}`, "turn");
  await walk(`to chart ${round}`, "turn");
  await walk(`close ETH ${round}`, "coin-ETH");
}
await walk("open ETH", "coin-ETH");
await walk("to swap", "coin-swap");
await walk("to picker", "get-coin");
await walk("pick SOL", "pick-SOL");
// A coin with none of it: another one pays, and the open card becomes what you get.
await page.goto(`${base}/?sample=coming&open`);
await page.waitForTimeout(2500);
await walk("open USDT", "coin-USDT");
await walk("to swap to get it", "coin-swap");
await walk("back to USDT", "tg-back");
await browser.close();
