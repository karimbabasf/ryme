import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAmount } from "../../src/amount";
import { coins, history } from "../../src/sample/data";
import { change, days, filters, lets, matches, summary, when } from "../../src/ui/activity/moves";
import { circle, offsetAt, puckPath, speedAt, springs } from "../../src/ui/tabs/puck";
import type { Activity } from "../../src/wallet";

const find = (id: string) => coins.find((coin) => coin.id === id);
const ids = (moves: Activity[]) => moves.map(({ id }) => id).sort();
const found = (search: string) => ids(history.filter((move) => matches(move, search, find)));
const move = (id: string) => history.find((one) => one.id === id)!;

describe("the activity", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 19, 12) }));
  afterEach(() => void vi.useRealTimers());

  it("shows one kind at a time", () => {
    expect(filters.map((filter) => ids(history.filter((one) => lets(filter, one))))).toEqual([
      ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"], ["a1", "a4", "a6", "a8"], ["a3", "a7"], ["a2", "a5"],
    ]);
  });

  it("is searched by a coin's letters, its name, or any part of an address", () => {
    expect(found("  ")).toHaveLength(history.length);
    expect(found("btc")).toEqual(["a5", "a6"]);
    expect(found(" Bitcoin ")).toEqual(["a5", "a6"]);
    expect(found("sólana")).toEqual(["a7"]);
    expect(found("7xKX")).toEqual(["a7"]);
    expect(found("69ee7")).toEqual(["a3"]);
    expect(found("7xKXzzz")).toEqual([]);
  });

  it("says what a move did to the balance, and nothing for money that came back", () => {
    expect(["a2", "a3", "a6", "a7"].map((id) => [summary(move(id), find), change(move(id), find)])).toEqual([
      ["USDC to ETH", "+0.25 ETH"], ["Sent", "\u22120.1 ETH"], ["Received", "+0.041 BTC"], ["Sent", null],
    ]);
    expect(change({ ...move("a2"), status: { kind: "held" } }, find)).toBeNull();
    expect(change({ ...move("a6"), what: { kind: "received", amount: null, coin: "btc" } }, find)).toBeNull();
    expect(change({ ...move("a6"), what: { kind: "received", amount: parseAmount("1"), coin: "gone" } }, find)).toBeNull();
  });

  it("goes by day, then by month", () => {
    const at = (...date: [number, number, number, number]): Activity => ({ ...move("a1"), date: new Date(...date) });
    const all = [at(2026, 11, 19, 9), at(2026, 11, 18, 1), at(2026, 11, 17, 9), at(2026, 11, 13, 9), at(2026, 11, 12, 9), at(2026, 10, 30, 9), at(2025, 11, 30, 9)];
    expect(days(all).map(({ name, moves }) => `${name} ${moves.length}`)).toEqual(["Today 1", "Yesterday 1", "Past week 2", "December 1", "November 1", "December 2025 1"]);
    expect([when(all[0]!).replace(/\s/g, " "), when(all[3]!)]).toEqual(["9:00 AM", "Sun, Dec 13"]);
  });
});

describe("the yellow puck", () => {
  it("is longer and flatter on its way, stays between its ends and lands as a circle", () => {
    const by = -200, { keyframes } = puckPath(298, { from: by, speed: 0, pull: springs.back }, { from: by, speed: 0, pull: springs.front }, [5, 350]);
    const width = (keyframes.width as string[]).map(parseFloat), height = (keyframes.height as string[]).map(parseFloat), x = (keyframes.transform as string[]).map((one) => parseFloat(one.slice(12)));
    expect([width[0], height[0], x[0]]).toEqual([circle, circle, 98]);
    expect([width.at(-1), height.at(-1), x.at(-1)]).toEqual([circle, circle, 298]);
    expect(Math.max(...width)).toBeGreaterThan(circle + 40);
    expect(Math.min(...height)).toBeGreaterThanOrEqual(circle - 8);
    expect(x.every((one, i) => one >= 5 && one + width[i]! <= 350.01 && (i === 0 || one >= x[i - 1]! - 0.01))).toBe(true);
  });

  it("keeps its speed when a tap turns it around", () => {
    const edge = { from: -200, speed: 0, pull: springs.front }, t = 0.05, turned = { from: offsetAt(edge, t) + 300, speed: speedAt(edge, t), pull: springs.back };
    expect(speedAt(turned, 0)).toBeCloseTo((offsetAt(edge, t + 1e-6) - offsetAt(edge, t - 1e-6)) / 2e-6, 1);
  });
});
