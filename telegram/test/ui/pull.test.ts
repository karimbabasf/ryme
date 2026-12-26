import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/ui/shell", () => ({ armed: () => undefined, landed: () => undefined }));

import { enough, resting, rubber, shown, springStep } from "../../src/ui/home/pull";

describe("pull to refresh", () => {
  it("follows the finger less and less, as a page bounces", () => {
    expect(rubber(-40, 700)).toBe(0);
    const steps = [0, 40, 80, 120, 160, 200].map((by) => rubber(by, 700)), gains = steps.slice(1).map((at, i) => at - steps[i]!);
    for (const [i, gain] of gains.entries()) expect(gain).toBeLessThan(i === 0 ? 40 : gains[i - 1]!);
    // About twice its own length of finger before it reads again.
    expect(rubber(140, 700)).toBeLessThan(enough);
    expect(rubber(170, 700)).toBeGreaterThan(enough);
  });

  it("is one motion: let go far, it rests on the cubes without going past them, and goes back up without growing again", () => {
    const run = (at: number, speed: number, goal: number, frames: number) => {
      const seen = [at];
      for (let frame = 0; frame < frames; frame += 1) ({ at, speed } = springStep(at, speed, goal, 1 / 60)), seen.push(at);
      return { seen, at, speed };
    };
    const down = run(110, 0, resting, 60);
    expect(Math.min(...down.seen)).toBeGreaterThanOrEqual(resting - 0.01);
    expect(down.seen.every((at, i) => i === 0 || at <= down.seen[i - 1]!)).toBe(true);
    expect(down.at).toBeCloseTo(resting, 1);
    // The numbers are in halfway down: it turns for the top with the speed it had, never up again.
    const half = run(110, 0, resting, 8), up = run(half.at, half.speed, 0, 60);
    expect(up.seen.every((at, i) => i === 0 || at <= up.seen[i - 1]! + 1e-9)).toBe(true);
    expect(Math.min(...up.seen)).toBeGreaterThanOrEqual(-0.01);
  });

  it("brings the cubes in with the finger, keeps them while it reads, and takes them out as the list goes up", () => {
    expect([shown(0, false, false), shown(36, false, false), shown(enough, false, false), shown(200, false, false)]).toEqual([0, 0.5, 1, 1]);
    expect(shown(90, true, false)).toBe(1);
    expect([shown(resting, false, true), shown(30, false, true), shown(0, false, true)]).toEqual([1, 0.5, 0]);
  });
});
