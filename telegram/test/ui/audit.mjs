// What a person with other eyes, fingers or tools would trip over: node test/ui/audit.mjs [only]
import { chromium } from "playwright";
import { states } from "./states.mjs";

const only = process.argv[2] ?? "";
const browser = await chromium.launch();
const seen = new Map();
for (const [name, query, steps = []] of states) {
  if (only && !name.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${process.env.URL ?? "http://localhost:5181"}/?${query}`);
  await page.waitForTimeout(1200);
  try {
    for (const [act, id, text] of steps) {
      if (act === "click") await page.getByTestId(id).click({ timeout: 4000 });
      if (act === "press") await page.getByRole("button", { name: id }).first().click({ timeout: 4000 });
      if (act === "type") await page.getByTestId(id).fill(text, { timeout: 4000 });
      if (act === "wait") await page.waitForTimeout(id);
      if (act === "run") await page.evaluate(id);
    }
  } catch {}
  await page.waitForTimeout(700);
  const found = await page.evaluate(() => {
    const out = [];
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest("[inert], .ghosts, .spoken, .warm, .pretend-bar"); };
    const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m.length === 3 ? [...m, 1] : m; };
    const over = (a, b) => a.slice(0, 3).map((v, i) => v * a[3] + b[i] * (1 - a[3]));
    const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ground = (e) => {
      const r = e.getBoundingClientRect();
      const stack = document.elementsFromPoint(Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), Math.min(innerHeight - 2, Math.max(1, r.top + r.height / 2)));
      let color = [255, 255, 255];
      for (const s of stack.reverse()) { const c = rgb(getComputedStyle(s).backgroundColor); if (c[3] > 0 && !e.contains(s)) color = over([...c.slice(0, 3), c[3] * Number(getComputedStyle(s).opacity)], color); }
      const own = rgb(getComputedStyle(e).backgroundColor); if (own[3] > 0) color = over(own, color);
      return color;
    };
    for (const e of document.querySelectorAll("#root *")) {
      if (!seen(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = e.getBoundingClientRect(); if (r.top > innerHeight - 4 || r.bottom < 60) continue;
      const style = getComputedStyle(e); const text = rgb(style.color); const under = ground(e);
      const [a, b] = [light(over(text, under)), light(under)].sort((x, y) => y - x); const ratio = (a + 0.05) / (b + 0.05);
      const big = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && +style.fontWeight >= 600);
      if (ratio < (big ? 3 : 4.5) && !e.closest(":disabled")) out.push(`contrast ${ratio.toFixed(2)}: .${e.className || e.tagName} "${e.textContent.trim().slice(0, 24)}"`);
      if (parseFloat(style.fontSize) < 12) out.push(`small text ${style.fontSize}: .${e.className}`);
    }
    for (const e of document.querySelectorAll("#root button, #root input, #root textarea")) {
      if (!seen(e)) continue;
      const r = e.getBoundingClientRect(); const after = getComputedStyle(e, "::after");
      const grow = after.content !== "none" && after.position === "absolute" ? -2 * parseFloat(after.top) : 0;
      const growX = after.content !== "none" && after.position === "absolute" ? -2 * parseFloat(after.left) : 0;
      if (Math.min(r.height + grow, r.width + growX) < 40 && !e.closest("label, .amount-room, .to")) out.push(`target ${Math.round(r.width + growX)}x${Math.round(r.height + grow)}: .${e.className}`);
      const name = e.getAttribute("aria-label") || e.textContent.trim() || (e.labels && e.labels[0]?.textContent) || e.getAttribute("placeholder");
      if (!name) out.push(`no name: ${e.outerHTML.slice(0, 80)}`);
      if (e.matches("input:not([type=range],[type=radio],[type=checkbox]), textarea") && parseFloat(getComputedStyle(e).fontSize) < 16) out.push(`iOS zooms into ${getComputedStyle(e).fontSize}: .${e.className}`);
    }
    if (!document.querySelector("#root h1, #root h2")) out.push("no heading");
    const ids = [...document.querySelectorAll("#root [id]")].map((e) => e.id); if (new Set(ids).size !== ids.length) out.push("the same id twice");
    return [...new Set(out)];
  });
  for (const flaw of found) seen.set(flaw, [...(seen.get(flaw) ?? []), name]);
  await page.close();
}
await browser.close();
for (const [flaw, where] of [...seen].sort()) console.log(`${flaw}   (${where.length}: ${where.slice(0, 2).join(", ")})`);
console.log(`${seen.size} kinds of flaws in ${states.length} states`);
