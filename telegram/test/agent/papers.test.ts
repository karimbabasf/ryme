import { beforeAll, describe, expect, test } from "vitest";
import { allowed } from "../../../server/supabase/functions/look/hosts";
import { days, minutes } from "../../src/engine/clock";
import { NoAnswer } from "../../src/engine/http";
import { type Json, parse, stableText } from "../../src/engine/json";
import { noteNames } from "../../src/agent/store";
import type { LookAnswer, LookQuestion } from "../../src/agent/web";
import { hexOf } from "../../src/agent/sealed/der";
import type { IntelPapers } from "../../src/agent/sealed/hardware-proof";
import { Papers, type Trusted } from "../../src/agent/sealed/papers";
import { utf8 } from "./der-writer";
import { machineOf, PretendIntel, usualModel, usualNonce } from "./pretend-intel";
import { PretendSigstore } from "./pretend-sigstore";
import { RecordedProof, setting, shipped } from "./recorded-proof";
import { MemoryNotes, TestClock } from "./support";

/**
 * What a proof is held against, and where it comes from: Intel's papers and NEAR's list, both through `look`, and both kept on the phone. Nothing on the way is trusted, so the tests here are about
 * what is asked, when, and what is kept, and that a list or a paper that isn't right changes nothing.
 */
let proof: RecordedProof, store: PretendSigstore, older: [Uint8Array, Uint8Array], newer: [Uint8Array, Uint8Array], stranger: [Uint8Array, Uint8Array];
const file = "41e6a743c1632eed";
beforeAll(async () => {
  [proof, store] = await Promise.all([RecordedProof.read(), PretendSigstore.start()]);
  // NEAR's real list, signed again by our own Sigstore: once as it is, and once from a day before the model file the first machine runs was put on it.
  const real = parse(shipped()[0]) as Record<string, Json>, files = real.compose_files as Record<string, Json>, without = Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith(file)));
  const before = utf8(stableText(setting(setting(real, ["compose_files"], without), ["published_at"], "2026-12-18T00:00:00Z"))), now = utf8(stableText(real));
  older = [before, await store.bundle(before)];
  newer = [now, await store.bundle(now)];
  const other = await PretendSigstore.start();
  stranger = [utf8(stableText(setting(real, ["published_at"], "2027-01-01T00:00:00Z"))), new Uint8Array()];
  stranger[1] = await other.bundle(stranger[0]);
});

/** Intel's service and GitHub, as `look` reaches them through Ryme's server, for the day of the recorded proof. Every question is held to the server's closed list. */
class Services {
  readonly asked: string[] = [];
  intelIsDown = false;
  list: [Uint8Array, Uint8Array] | null = null;
  papers: IntelPapers;
  constructor(papers: IntelPapers) {
    this.papers = papers;
  }
  readonly look = async ({ to, path, body }: LookQuestion): Promise<LookAnswer> => {
    expect(allowed(to, "GET", path, 0), `${to}${path}`).toBe(true);
    expect(body).toBeNull();
    this.asked.push(`${to}${path}`);
    const header = (name: string, chain: string) => ({ [name]: encodeURIComponent(chain) }), { papers } = this;
    if (to === "github.com") {
      if (!this.list) return { status: 404, body: new Uint8Array() };
      return { status: 200, body: path.endsWith(".sigstore.json") ? this.list[1] : this.list[0] };
    }
    if (this.intelIsDown) throw new NoAnswer();
    if (path.startsWith("/tdx/certification/v4/tcb?fmspc=")) return { status: 200, body: utf8(papers.tcb), headers: header("tcb-info-issuer-chain", papers.tcbChain) };
    if (path === "/tdx/certification/v4/qe/identity") return { status: 200, body: utf8(papers.qe), headers: header("sgx-enclave-identity-issuer-chain", papers.qeChain) };
    if (path.startsWith("/sgx/certification/v4/pckcrl")) return { status: 200, body: papers.pckCrl, headers: header("sgx-pck-crl-issuer-chain", papers.pckCrlChain) };
    return { status: 200, body: papers.rootCrl };
  };
  count(word: string): number {
    return this.asked.filter((one) => one.includes(word)).length;
  }
}

/** A phone at the time of the recorded proof, which shipped with `list`. */
function phone(list: readonly [Uint8Array, Uint8Array], { notes = new MemoryNotes(), clock = new TestClock(proof.now), trusted = { sigstore: store.trusted } as Trusted } = {}) {
  const services = new Services(proof.papersOf(0)), papers = new Papers(services.look, notes, clock, () => Promise.resolve(list), trusted);
  const keys = async (index = 0) => (await papers.keys([proof.machines[index]!.report], proof.machines[index]!.model, proof.machines[index]!.nonce)).map(hexOf);
  return { services, papers, notes, clock, keys };
}
const ownKey = () => textOf(proof.machines[0]!.report, "signing_public_key");
const textOf = (json: Json, name: string) => (json as Record<string, string>)[name];
const quiet = () => new Promise((resolve) => setTimeout(resolve, 5));

test("NEAR's machine holds through the papers, and only what the list of services allows is asked", async () => {
  const { services, keys } = phone(shipped(), { trusted: {} });
  services.list = shipped();
  expect(await keys()).toEqual([ownKey()]);
  await quiet();
  expect(services.asked.toSorted()).toEqual([
    "api.trustedservices.intel.com/sgx/certification/v4/pckcrl?ca=platform&encoding=der", "api.trustedservices.intel.com/tdx/certification/v4/qe/identity", "api.trustedservices.intel.com/tdx/certification/v4/tcb?fmspc=90c06f000000",
    "certificates.trustedservices.intel.com/IntelSGXRootCA.der", "github.com/nearai/golden-measurements/releases/latest/download/golden-measurements.json", "github.com/nearai/golden-measurements/releases/latest/download/golden-measurements.json.sigstore.json",
  ]);
});

test("the app judges by Intel's root and Sigstore's keys, and no others", async () => {
  const intel = await PretendIntel.start(), services = new Services(await intel.papers());
  const papers = new Papers(services.look, new MemoryNotes(), new TestClock(), () => Promise.resolve(shipped()));
  expect(await papers.keys([await machineOf(intel)], usualModel, usualNonce)).toEqual([]);
  // A list that our own Sigstore signed is no list for the app, so it has nothing to judge by.
  const { keys } = phone(newer, { trusted: {} });
  expect(await keys()).toEqual([]);
});

describe("Intel's papers", () => {
  test("are asked for once a day, and kept on the phone for the next time it opens", async () => {
    const { services, keys, notes, clock } = phone(newer);
    expect(await keys()).toEqual([ownKey()]);
    expect(await keys()).toEqual([ownKey()]);
    expect(services.count("intel.com")).toBe(4);
    const kept = JSON.parse(JSON.parse(notes.kept.get(noteNames.intel)!)["90c06f000000"]) as Record<string, unknown>;
    expect([kept.read, typeof kept.pckCrl, kept.tcb]).toEqual([proof.now, "string", proof.papersOf(0).tcb]);
    const again = phone(newer, { notes, clock });
    expect(await again.keys()).toEqual([ownKey()]);
    expect(again.services.count("intel.com"), "the next opening reads them from the phone").toBe(0);
    clock.time += days(1);
    expect(await again.keys()).toEqual([ownKey()]);
    expect(again.services.count("intel.com"), "a day later they are asked for again").toBe(4);
  });
  test("yesterday's still count while Intel is away, until they are three days old, and nothing at all is silence", async () => {
    const { services, keys, clock } = phone(newer);
    await keys();
    clock.time += days(1) + minutes(1);
    services.intelIsDown = true;
    expect(await keys()).toEqual([ownKey()]);
    expect(services.count("intel.com"), "it did ask again").toBe(8);
    clock.time += days(2);
    expect(await keys(), "Intel wrote them on the morning of the day of the proof").toEqual([]);
    const first = phone(newer, { notes: new MemoryNotes(), clock: new TestClock(proof.now) });
    first.services.intelIsDown = true;
    await expect(first.keys()).rejects.toThrow(NoAnswer);
  });
  test("what the phone kept and can't read is asked for again", async () => {
    for (const kept of ["{", '{"read":1}', JSON.stringify({ read: proof.now, tcb: 5 }), JSON.stringify({ read: proof.now, tcb: "", tcbChain: "", qe: "", qeChain: "", pckCrl: "!!", pckCrlChain: "", rootCrl: "" })]) {
      const notes = new MemoryNotes();
      notes.kept.set(noteNames.intel, JSON.stringify({ "90c06f000000": kept }));
      const { services, keys } = phone(newer, { notes });
      expect(await keys(), kept).toEqual([ownKey()]);
      expect(services.count("intel.com"), kept).toBe(4);
    }
  });
  test("a paper that comes back wrong gives no key, and no other machine's papers are taken for it", async () => {
    const { services, keys } = phone(newer);
    services.papers = { ...proof.papersOf(0), tcb: proof.papersOf(1).tcb };
    expect(await keys()).toEqual([]);
  });
});

describe("NEAR's list", () => {
  test("the newer of the one that came with the app and the one the phone kept", async () => {
    const notes = new MemoryNotes();
    notes.kept.set(noteNames.near, JSON.stringify({ asked: proof.now, list: new TextDecoder().decode(newer[0]), signature: new TextDecoder().decode(newer[1]) }));
    expect(await phone(older, { notes }).keys(), "the kept one is newer").toEqual([ownKey()]);
    const old = new MemoryNotes();
    old.kept.set(noteNames.near, JSON.stringify({ asked: proof.now, list: new TextDecoder().decode(older[0]), signature: new TextDecoder().decode(older[1]) }));
    expect(await phone(newer, { notes: old }).keys(), "the shipped one is newer").toEqual([ownKey()]);
  });
  test("a machine that runs something new makes the phone look for a newer list at once, and only so often", async () => {
    const { services, keys, clock } = phone(older);
    services.list = newer;
    expect(await keys()).toEqual([ownKey()]);
    expect(services.count("github.com")).toBe(2);
    // Then nothing newer comes for a while, and a second unknown machine doesn't make it ask again in the same ten minutes.
    const second = phone(older, { clock });
    second.services.list = older;
    expect(await second.keys()).toEqual([]);
    expect(second.services.count("github.com")).toBe(2);
    clock.time += minutes(5);
    expect(await second.keys()).toEqual([]);
    expect(second.services.count("github.com"), "five minutes later").toBe(2);
    clock.time += minutes(6);
    expect(await second.keys()).toEqual([]);
    expect(second.services.count("github.com"), "eleven minutes later").toBe(4);
  });
  test("when it last looked is kept with the list, so a page opened again doesn't ask before the day is over", async () => {
    const { services, notes, clock, keys } = phone(newer);
    services.list = newer;
    await keys();
    await quiet();
    expect(services.count("github.com")).toBe(2);
    expect((JSON.parse(notes.kept.get(noteNames.near)!) as { asked: number }).asked).toBe(proof.now);
    const reopened = phone(newer, { notes, clock });
    reopened.services.list = newer;
    clock.time += minutes(600);
    await reopened.keys();
    await quiet();
    expect(reopened.services.count("github.com")).toBe(0);
    clock.time += days(1);
    await reopened.keys();
    await quiet();
    expect(reopened.services.count("github.com")).toBe(2);
  });
  test("a list never takes the place of a newer one, nor one that somebody else signed", async () => {
    for (const offered of [older, stranger, [newer[0], older[1]] as [Uint8Array, Uint8Array]]) {
      const { services, keys, notes } = phone(newer);
      services.list = offered;
      expect(await keys()).toEqual([ownKey()]);
      await quiet();
      expect(notes.kept.get(noteNames.near), "nothing is kept of it").toBeUndefined();
    }
  });
  test("without any list there is nothing to judge by, and nothing is asked of Intel", async () => {
    const { services, keys } = phone([new Uint8Array(), new Uint8Array()]);
    expect(await keys()).toEqual([]);
    expect(services.count("intel.com")).toBe(0);
  });
});

test("several machines: each key once, and the one that doesn't hold changes nothing for the others", async () => {
  const { papers } = phone(newer), [first] = proof.machines;
  const reports = [first!.report, first!.report, setting(first!.report, ["intel_quote"], "zz"), setting(first!.report, ["request_nonce"], "00".repeat(32)), { intel_quote: "04" }];
  expect((await papers.keys(reports, first!.model, first!.nonce)).map(hexOf)).toEqual([ownKey()]);
});
