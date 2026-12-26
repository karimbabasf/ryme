/**
 * Makes the header of the README: `node brand/readme/src/make.mjs`, after `npm ci` in telegram/ (for playwright).
 * It draws with the app's own shader in a headless Chromium. Another folder for the files: `node make.mjs <folder>`.
 *
 * In the README, 828 wide so that a dot is four whole pixels:
 * <picture>
 *   <source media="(prefers-reduced-motion: reduce)" srcset="brand/readme/header-still.png">
 *   <img src="brand/readme/header.gif" width="828" alt="Ryme. Execution on NEAR, inference on Arcium next.">
 * </picture>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cols, colors, film, fps, large, rows } from "./film.mjs";
import { gif, png } from "./pictures.mjs";
import { fragment, repo, vertex } from "./shader.mjs";

const here = fileURLToPath(new URL(".", import.meta.url)), out = resolve(process.argv[2] ?? join(here, ".."));
const { chromium } = createRequire(new URL("telegram/package.json", repo))("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ type: "module", content: readFileSync(join(here, "scene.js"), "utf8") + "\nObject.assign(window, { spell, stage });" });
  await page.waitForFunction(() => window.stage);
  const font = readFileSync(new URL("Ryme/Resources/Fonts/GeistPixel-Square.ttf", repo)).toString("base64");
  const words = await page.evaluate(([texts, file]) => spell(texts, file, 1), [large, font]);
  await page.evaluate((all) => { window.draw = stage(all); }, { vertex, fragment, words, cols, rows });
  const frames = await film(async (look) => Uint8Array.from(await page.evaluate((all) => Array.from(draw(all)), look)), words);

  const clear = 8, round = 7;
  const cut = (frame) => {
    const corner = (x, y) => ((round - x - 0.5) / round) ** 2.6 + ((round - y - 0.5) / round) ** 2.6 > 1;
    return frame.map((c, i) => { const x = Math.min(i % cols, cols - 1 - (i % cols)), y = Math.min((i / cols) | 0, rows - 1 - ((i / cols) | 0)); return x < round && y < round && corner(x, y) ? clear : c; });
  };
  const all = { cols, rows, colors, clear }, delay = 100 / fps;
  // The first and the last frame are the same picture and share one turn. Browsers slow down anything under 2 hundredths.
  const files = {
    "header.gif": gif({ ...all, scale: 4, frames: frames.map(cut), delays: frames.map((_, i) => (i === 0 || i === frames.length - 1 ? 2 : delay)) }),
    "header-still.png": png({ ...all, scale: 8, frame: cut(frames[0]) }),
  };
  mkdirSync(out, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(out, name), bytes);
    console.log(`${name}  ${(bytes.length / 1024).toFixed(0)} KB`);
  }
  console.log(`${frames.length} frames, ${fps.toFixed(1)} a second, ${((frames.length - 1) / fps).toFixed(2)} s`);
} finally {
  await browser.close();
}
