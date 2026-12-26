import { describe, expect, it } from "vitest";
import { coins } from "../src/engine/coins";
import { networkIds } from "../src/engine/networks";
import { Kraken } from "../src/engine/prices";
import { heights } from "../src/ui/home/heights";
import { markOf } from "../src/ui/kit/NetworkMark";
import { readdirSync } from "node:fs";

const clock = { now: () => 1_797_663_600_000, up: () => 0, pause: () => Promise.resolve() } as never;
const says = (status: number, body: string) => new Kraken(async () => ({ status, body: new TextEncoder().encode(body) }), clock);
const rows = (...closes: [string, string][]) => JSON.stringify({ error: [], result: { last: 5, USDTZUSD: closes.map(([open, close], i) => [1_797_660_000 + i * 900, open, open, close, close, open, "1", 2]) } });

describe("dollar coins by Kraken", () => {
  it("takes the day from the first open to the last close, to a hundredth of a percent", async () => {
    expect(await says(200, rows(["1.0000", "0.9999"], ["0.9999", "0.9988"])).day("USDTUSD", 1_000)).toBe(-0.0012);
    expect(await says(200, rows(["1.0000", "1.0000"], ["1.0000", "1.00004"])).day("USDTUSD", 1_000)).toBe(0);
  });
  it("draws the closes, oldest first", async () => {
    expect(await says(200, rows(["1", "0.9999"], ["1", "1.0001"])).chart("USDTUSD", "1D")).toEqual([{ time: 1_797_660_000_000, price: 0.9999 }, { time: 1_797_660_900_000, price: 1.0001 }]);
  });
  it.each([[500, "{}"], [200, "<html>"], [200, `{"error":["EGeneral"],"result":{}}`], [200, rows(["0", "1"])], [200, rows(["1", "x"])], [200, rows(["1", "0.01"])]])("is no answer when it reads %s %s", async (status, body) => {
    await expect(says(status, body).day("USDCUSD", 1_000)).rejects.toThrow();
  });
  it("belongs to USDC and USDT alone, the two without a Hyperliquid market", () => {
    expect(coins.filter((one) => one.dollarPair).map((one) => one.symbol).toSorted()).toEqual(coins.filter((one) => !one.market).map((one) => one.symbol).toSorted());
  });
  it("never stretches a hundredth of a percent over the whole chart", () => {
    const points = [1, 1.0002, 0.9999].map((price) => ({ price, date: new Date() }));
    const line = heights(points, 0.004);
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(0.1);
    expect(Math.max(...heights(points, 0))).toBeGreaterThan(0.95);
  });
});

it("has a mark for every network", () => {
  const files = new Set(readdirSync(new URL("../src/ui/coins", import.meta.url)));
  expect(networkIds.filter((id) => !files.has(`${markOf(id).toLowerCase()}.webp`))).toEqual([]);
});
