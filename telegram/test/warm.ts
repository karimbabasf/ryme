import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { serveSample } from "./ui/serve";

/**
 * Runs once before the tests. The first page a dev server shows makes it rebuild every package into a folder that all of them share. A dozen
 * browser tests begin at the same moment, each with a server of its own, and would rebuild it over one another's files: then pages stay white.
 * So one server does it alone, whenever the packages changed.
 */
export default async function warm(): Promise<void> {
  const root = new URL("..", import.meta.url), read = (name: string) => readFileSync(new URL(name, root));
  const key = createHash("sha256").update(read("package-lock.json")).update(read("vite.config.ts")).update(read("test/ui/serve.ts")).digest("hex").slice(0, 16);
  const folder = new URL("node_modules/.vite-test/", root), done = new URL(`warm-${key}`, folder);
  if (existsSync(done)) return;
  const server = await serveSample(), browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${server.resolvedUrls!.local[0]}?sample=full&open&fast`);
    await page.getByTestId("total").waitFor({ timeout: 60_000 });
    mkdirSync(folder, { recursive: true });
    writeFileSync(done, "");
  } finally {
    await browser.close();
    await server.close();
    delete process.env.VITE_SAMPLE;
  }
}
