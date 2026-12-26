import { describe, expect, it } from "vitest";
import { allowed, services } from "../../../server/supabase/functions/look/hosts";
import { realClock } from "../../src/engine/clock";
import { NoAnswer } from "../../src/engine/http";
import type { Json } from "../../src/engine/json";
import { rows, textAt } from "../../src/agent/chains/json";
import type { Look } from "../../src/agent/web";
import { hexOf } from "../../src/agent/sealed/der";
import { models, NearDoor } from "../../src/agent/sealed/near-door";
import { NearList } from "../../src/agent/sealed/near-list";
import { Papers } from "../../src/agent/sealed/papers";
import { realWire } from "../../src/agent/sealed/wire";
import { shipped } from "../agent/recorded-proof";
import { MemoryNotes } from "../agent/support";

/**
 * What NEAR, Intel and GitHub answer without a key, read by the app's own code: NearLiveTests.swift. NEAR is asked for proofs and for nothing else. Intel's papers and NEAR's list come straight from
 * their own hosts, each question held to the closed list of `look` first, as Ryme's server would ask them. Run: npx vitest run --config vitest.live.config.ts test/live/agent-proof.live.ts
 */
const direct = { base: "https://cloud-api.near.ai", admit: () => Promise.resolve({}), wire: realWire };

/** `look` as Ryme's server does it: only what the list allows, a redirect only where the list says, and of the headers only those the list lets through. */
const look: Look = async ({ to, path, body, timeout }) => {
  expect(allowed(to, body === null ? "GET" : "POST", path, body?.length ?? 0), `${to}${path}`).toBe(true);
  const service = services[to]!;
  let url = service.origin + path;
  for (let hop = 0; hop < 4; hop += 1) {
    let answer: Response;
    try {
      answer = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { "User-Agent": "ryme-test" } });
    } catch {
      throw new NoAnswer();
    }
    const next = answer.headers.get("location");
    if (answer.status >= 300 && answer.status < 400 && next) {
      const moved = new URL(next, url);
      expect(moved.protocol === "https:" && (service.leadsTo ?? []).includes(moved.hostname), moved.hostname).toBe(true);
      url = moved.href;
      continue;
    }
    const headers = Object.fromEntries((service.tells ?? []).flatMap((name) => { const value = answer.headers.get(name); return value === null ? [] : [[name, value]]; }));
    return { status: answer.status, body: new Uint8Array(await answer.arrayBuffer()), headers };
  }
  throw new NoAnswer();
};

describe("NEAR's machines prove themselves right now", () => {
  const papers = new Papers(look, new MemoryNotes(), realClock, () => Promise.resolve(shipped()));
  const heard: { model: string; reports: readonly Json[]; nonce: Uint8Array }[] = [];

  for (const model of models) {
    for (const round of ["with nothing kept", "with the day's papers at hand"]) {
      it(`${model.name}, ${round}`, async () => {
        const begun = performance.now();
        let found = { machines: 0, keys: 0, checking: 0, nonce: "" };
        const door = new NearDoor(direct, async (reports, name, nonce) => {
          const arrived = performance.now(), keys = await papers.keys(reports, name, nonce);
          heard.push({ model: name, reports, nonce });
          found = { machines: reports.length, keys: keys.length, checking: performance.now() - arrived, nonce: hexOf(nonce) };
          return keys;
        }, realClock, [model]);
        await door.warmUp();
        const total = performance.now() - begun;
        console.log(`LIVE proof ${model.name} ${round}: ${found.keys} of ${found.machines} machines hold, ${Math.round(total)} ms in all, ${Math.round(found.checking)} ms of it checking`);
        expect(found.keys).toBeGreaterThan(0);
        expect(found.keys).toBe(found.machines);
        expect(heard.at(-1)!.reports.every((one) => textAt(one, "request_nonce") === found.nonce)).toBe(true);
      });
    }
  }

  it("a proof for another number, or for the other model, gives no key", async () => {
    expect(heard.length).toBe(4);
    for (const { model, reports, nonce } of heard.filter((_, index) => index % 2 === 1)) {
      const other = models.find((one) => one.name !== model)!.name, wrong = nonce.map((one, index) => (index === 0 ? one ^ 1 : one));
      const begun = performance.now(), forOther = await papers.keys(reports, other, nonce), forWrong = await papers.keys(reports, model, wrong);
      console.log(`LIVE ${model}: as ${other} ${forOther.length} keys, for another number ${forWrong.length} keys, ${Math.round(performance.now() - begun)} ms`);
      expect([forOther, forWrong]).toEqual([[], []]);
    }
  });

  it("the newest list comes over GitHub's detours, its signature holds, and it is not older than the app's", async () => {
    const read = async (name: string) => (await look({ to: "github.com", path: `/nearai/golden-measurements/releases/latest/download/${name}`, body: null, timeout: 15_000 })).body;
    const newest = await NearList.signed(await read("golden-measurements.json"), await read("golden-measurements.json.sigstore.json")), own = await NearList.signed(...shipped());
    console.log(`LIVE list published ${new Date(newest.published).toISOString()}, the app's own ${new Date(own.published).toISOString()}`);
    expect(newest.published).toBeGreaterThanOrEqual(own.published);
    expect(rows(null).length).toBe(0);
  });
});
