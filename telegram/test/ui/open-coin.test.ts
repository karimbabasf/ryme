import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { serveSample } from "./serve";

/** Opening a coin is one motion: the list scrolls once, the card travels one way to its place, and nothing moves after it. */
let server: ViteDevServer;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  server = await serveSample();
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${server.resolvedUrls!.local[0]!}?sample=full&open`);
  await page.getByTestId("total").waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1_200);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

/** Every frame from the tap until well after the glide: the scroll position, and where the card and the coin above it are on the screen. */
const film = (id: string, scrolled: number) =>
  page.evaluate(
    ([id, scrolled]) =>
      new Promise<{ scroll: number[]; card: number[]; above: number; view: number }>((resolve) => {
        const view = document.querySelector<HTMLElement>(".scroller")!;
        view.scrollTop = scrolled;
        const row = () => document.querySelector<HTMLElement>(`[data-coin="${id}"]`)!;
        const scroll: number[] = [], card: number[] = [];
        const started = performance.now();
        row().querySelector<HTMLElement>(".coin-head")!.click();
        const step = () => {
          scroll.push(view.scrollTop);
          card.push(row().getBoundingClientRect().top);
          if (performance.now() - started < 1_400) requestAnimationFrame(step);
          else resolve({ scroll, card, above: (row().previousElementSibling as HTMLElement | null)?.getBoundingClientRect().top ?? -1, view: view.getBoundingClientRect().top });
        };
        requestAnimationFrame(step);
      }),
    [id, scrolled] as const,
  );

test("every coin opens in one motion to its place, the coin above it at the top, also the last ones", async () => {
  const ids = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-coin]")].map((row) => row.dataset.coin!));
  expect(ids.length).toBeGreaterThan(5);
  // The second, one in the middle and the last two, where the list used to run out below.
  for (const id of [ids[1]!, ids[Math.floor(ids.length / 2)]!, ids.at(-2)!, ids.at(-1)!]) {
    for (const scrolled of [0, 300]) {
      const { scroll, card, above, view } = await film(id, scrolled);
      // One scroll, in the frame of the tap.
      expect(new Set(scroll).size, `${id} from ${scrolled}`).toBe(1);
      // The card goes one way and never turns back.
      const steps = card.slice(1).map((top, i) => top - card[i]!).filter((step) => Math.abs(step) > 0.5);
      expect(steps.every((step) => Math.sign(step) === Math.sign(steps[0]!)), `${id} from ${scrolled}: ${card.map(Math.round).join(" ")}`).toBe(true);
      // Still for the last half second, where it belongs.
      expect(new Set(card.slice(-25).map(Math.round)).size, `${id} from ${scrolled}`).toBe(1);
      // The first coin keeps the list's own 2 pixels above it.
      expect(Math.abs(above - view), `${id} from ${scrolled}`).toBeLessThan(3);
      await page.locator(`[data-coin="${id}"] .coin-head`).click();
      await page.waitForTimeout(800);
    }
  }
}, 60_000);
