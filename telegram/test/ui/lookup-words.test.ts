import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { realClock } from "../../src/engine/clock";
import { NoAnswer } from "../../src/engine/http";
import { ChainScout } from "../../src/agent/chains/scout";
import { Candles } from "../../src/agent/market/candles";
import { Web } from "../../src/agent/web";
import { summary } from "../../src/ui/agent/Consent";
import { Terms } from "../../src/ui/settings/Terms";

/** Review 4, L2: the terms and the yes said every lookup went through Ryme's server and nobody wrote down who asked. Some go straight from the phone, and the server counts each account's lookups. */
function recorder() {
  const direct: string[] = [];
  const web = new Web(async ({ url }) => { direct.push(new URL(url).host); throw new NoAnswer(); }, async () => { throw new NoAnswer(); }, realClock);
  return { web, direct };
}
const names: Record<string, string> = { "free.rpc.fastnear.com": "NEAR", "near.drpc.org": "NEAR", "toncenter.com": "TON", "api.hyperliquid.xyz": "Hyperliquid", "api.kraken.com": "charts" };

// As on a phone, outside Telegram's own window.
vi.stubGlobal("window", {});

it("the words name every service a lookup goes to straight from the phone, and that Ryme's server counts them", async () => {
  const near = recorder(), ton = recorder(), chart = recorder();
  await new ChainScout(near.web, []).look("6zgh2u9DqHHiXzdy9ouTP7oGky2T4nugqzqt9wJZwNFm", null).catch(() => undefined);
  await new ChainScout(ton.web, []).look("a8f1a5b4d1b0b5f8a7c0b1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2", null).catch(() => undefined);
  await new Candles(chart.web).candles({ coin: "btc", symbol: "BTC", name: "Bitcoin", span: "1H", drawings: [] }, "1H", null, 150).catch(() => undefined);
  const said = [...new Set([...near.direct, ...ton.direct, ...chart.direct].flatMap((host) => names[host] ?? []))].sort();
  expect(said, "as the review's probe found them").toEqual(["Hyperliquid", "NEAR", "TON", "charts"]);
  const terms = renderToStaticMarkup(createElement(Terms)).replaceAll("&#x27;", "'");
  for (const words of [terms, summary()]) {
    for (const name of said) expect(words).toContain(name);
    expect(words).toContain("which see your IP address");
    expect(words).toContain("only how many lookups your Telegram account made today");
    expect(words).not.toContain("writes down neither");
  }
});
