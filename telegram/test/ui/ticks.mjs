// What a price tick, a keyboard, a send and the first Points cost, counted by React itself: node test/ui/ticks.mjs [url] [rate]
// Components drawn per event (React's own PerformedWork mark, as its devtools count it), and React's render time under a slowed CPU.
import { chromium } from "playwright";
const [base = "http://localhost:5181", rate = "4"] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--enable-gpu-rasterization"] });

/** Stands in for React's devtools before the page loads, and counts what each commit drew. */
const hook = () => {
  const kinds = new Set([0, 1, 11, 14, 15]), log = { renders: 0, ms: 0, gl: 0, names: {} };
  // The time WebGL takes on the page's own thread: a context, and the wait for a program.
  const timed = (proto, key, isOn = () => true) => {
    const real = proto[key];
    proto[key] = function (...args) {
      if (!isOn(args)) return real.apply(this, args);
      const start = performance.now();
      try { return real.apply(this, args); } finally { log.gl += performance.now() - start; }
    };
  };
  timed(HTMLCanvasElement.prototype, "getContext", ([kind]) => kind === "webgl2");
  for (const key of ["compileShader", "linkProgram", "getProgramParameter"]) timed(WebGL2RenderingContext.prototype, key);
  const name = (fiber) => { const type = fiber.type; return typeof type === "function" ? type.displayName || type.name : type?.render?.name || type?.type?.name || "?"; };
  const walk = (next, prev) => {
    if (kinds.has(next.tag) && (!prev || (next.flags & 1) === 1)) {
      log.renders += 1;
      log.names[name(next)] = (log.names[name(next)] ?? 0) + 1;
    }
    // A subtree React did not go into is the same one as before.
    if (prev && next.child === prev.child) return;
    for (let child = next.child; child; child = child.sibling) walk(child, child.alternate);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, isDisabled: false, renderers: new Map(), inject: () => 1, checkDCE() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot: (_, root) => {
      walk(root.current, root.current.alternate);
      log.ms += root.current.actualDuration ?? 0;
    },
  };
  window.ticks = { log, reset: () => Object.assign(log, { renders: 0, ms: 0, gl: 0, names: {} }) };
};

async function opened(query) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await page.addInitScript(hook);
  await page.goto(`${base}/?${query}`);
  await page.waitForTimeout(3000);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: +rate });
  return page;
}
const top = (names) => Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([n, c]) => `${n} ${c}`).join(", ");

/** Five reads of the wallet in a row, as the 15 second tick does, each with what it drew. */
async function tick(page, name) {
  const all = [];
  for (let round = 0; round < 5; round++) {
    all.push(await page.evaluate(async () => {
      window.ticks.reset();
      await window.wallet.refresh();
      await new Promise((resolve) => setTimeout(resolve, 400));
      return structuredClone(window.ticks.log);
    }));
  }
  const mean = (pick) => all.reduce((sum, one) => sum + pick(one), 0) / all.length;
  console.log(`tick ${name.padEnd(22)} ${mean((one) => one.renders).toFixed(1).padStart(6)} drawn, ${mean((one) => one.ms).toFixed(1).padStart(6)} ms  (${top(all.at(-1).names)})`);
}

/** What one event drew, and the longest frame from the event to 600 ms after. */
async function once(page, name, act) {
  const result = await page.evaluate(async (act) => {
    window.ticks.reset();
    // Lined up with the screen first, so the event comes at the start of a frame.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const times = [performance.now()];
    let going = true;
    let first = null;
    const step = (now) => {
      times.push(now);
      // What React did before the first frame after the event could be drawn.
      first ??= { renders: window.ticks.log.renders, ms: window.ticks.log.ms };
      if (going) requestAnimationFrame(step);
    };
    new Function(act)();
    requestAnimationFrame(step);
    await new Promise((resolve) => setTimeout(resolve, 600));
    going = false;
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    return { ...structuredClone(window.ticks.log), worst: Math.max(...gaps), first: gaps[0], before: first };
  }, act);
  console.log(`${name.padEnd(27)} ${String(result.renders).padStart(6)} drawn, ${result.ms.toFixed(1).padStart(6)} ms, in its frame ${result.before.renders} drawn ${result.before.ms.toFixed(1)} ms, first frame ${result.first.toFixed(1)} ms, worst ${result.worst.toFixed(1)} ms${result.gl ? `, WebGL ${result.gl.toFixed(1)} ms` : ""}  (${top(result.names)})`);
}

const chat = await opened("sample=full&open&fast&say=swap");
await tick(chat, "on the agent tab");
await once(chat, "keyboard up on the chat", "document.querySelector('[data-testid=composer]').focus()");
await chat.waitForTimeout(300);
await once(chat, "keyboard down on the chat", "document.activeElement.blur()");
await chat.evaluate(() => window.wallet.turn("activity"));
await chat.waitForTimeout(1200);
await tick(chat, "on activity");
await chat.evaluate(() => window.wallet.turn("wallet"));
await chat.waitForTimeout(1200);
await tick(chat, "on Home");
await chat.close();

const send = await opened("sample=full&open&fast");
await send.evaluate(() => window.wallet.turn("agent"));
await send.waitForTimeout(2500);
await send.getByTestId("composer").fill("what is ETH?");
await send.getByTestId("composer").focus();
await send.waitForTimeout(300);
await once(send, "sending", "document.querySelector('[data-testid=chat-send]').click()");
await send.close();

const points = await opened("sample=full&open&fast");
await once(points, "points the first time", "window.wallet.turn('points')");
await points.evaluate(() => window.wallet.turn("wallet"));
await points.waitForTimeout(1200);
await once(points, "points again", "window.wallet.turn('points')");
await points.close();
await browser.close();
