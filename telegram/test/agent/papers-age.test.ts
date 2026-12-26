import { base64 } from "@scure/base";
import { beforeAll, describe, expect, test } from "vitest";
import { days, hours, minutes } from "../../src/engine/clock";
import { parse, stableText } from "../../src/engine/json";
import { hexOf } from "../../src/agent/sealed/der";
import { type IntelPapers, ProofTrouble } from "../../src/agent/sealed/hardware-proof";
import { NearList } from "../../src/agent/sealed/near-list";
import { Papers, type Shipped } from "../../src/agent/sealed/papers";
import { shippedAt } from "../../src/agent/sealed/shipped";
import type { Notes } from "../../src/agent/store";
import { noteNames } from "../../src/agent/store";
import type { LookAnswer, LookQuestion } from "../../src/agent/web";
import { pem, utf8 } from "./der-writer";
import { asJson, boot, bootHash, changed, chipFacts, enclaveFacts, family, listFacts, machineOf, PretendIntel, tcbFacts, usualKey, usualModel, usualNonce } from "./pretend-intel";
import { PretendSigstore } from "./pretend-sigstore";
import { RecordedProof, shipped } from "./recorded-proof";
import { MemoryNotes, TestClock } from "./support";

/**
 * Review 4, M1: Intel's papers come through `look`, so whoever runs Ryme's server could hand back any paper Intel ever signed, such as the one from before a chip was downgraded or taken back. Papers are
 * checked before they are kept, never go back from what the phone saw for a family, and count for three days from the day Intel wrote them (the root's yearly list only never goes back).
 */
let intel: PretendIntel, store: PretendSigstore, list: [Uint8Array, Uint8Array];
beforeAll(async () => {
  [intel, store] = await Promise.all([PretendIntel.start(), PretendSigstore.start()]);
  const bytes = utf8(stableText(asJson(listFacts)));
  list = [bytes, await store.bundle(bytes)];
});

const parts = (...svns: number[]) => Array.from({ length: 16 }, (_, index) => ({ svn: svns[index] ?? 0 }));

/** Intel's service as `look` reaches it, handing back whatever `serving` holds. */
function phone(first: IntelPapers, { notes = new MemoryNotes(), clock = new TestClock() } = {}) {
  const asked: string[] = [];
  let serving = first;
  const look = async ({ to, path }: LookQuestion): Promise<LookAnswer> => {
    asked.push(`${to}${path}`);
    const header = (name: string, chain: string) => ({ [name]: encodeURIComponent(chain) });
    if (to === "github.com") return { status: 404, body: new Uint8Array() };
    if (path.startsWith("/tdx/certification/v4/tcb?fmspc=")) return { status: 200, body: utf8(serving.tcb), headers: header("tcb-info-issuer-chain", serving.tcbChain) };
    if (path === "/tdx/certification/v4/qe/identity") return { status: 200, body: utf8(serving.qe), headers: header("sgx-enclave-identity-issuer-chain", serving.qeChain) };
    if (path.startsWith("/sgx/certification/v4/pckcrl")) return { status: 200, body: serving.pckCrl, headers: header("sgx-pck-crl-issuer-chain", serving.pckCrlChain) };
    return { status: 200, body: serving.rootCrl };
  };
  const papers = new Papers(look, notes, clock, () => Promise.resolve(list), { root: intel.trusted, sigstore: store.trusted });
  const keys = async () => (await papers.keys([await machineOf(intel)], usualModel, usualNonce)).map(hexOf);
  const issued = () => (parse((JSON.parse(JSON.parse(notes.kept.get(noteNames.intel)!)[family]) as { tcb: string }).tcb) as { tcbInfo: { issueDate: string } }).tcbInfo.issueDate;
  return { keys, notes, clock, asked, issued, serve: (papers: IntelPapers) => (serving = papers) };
}

/** Papers of Intel's as it signs them every few hours: the usual facts, written on `on` and good for 30 days, the root's list for a year. */
async function writtenOn(on: string, change: Partial<IntelPapers> = {}): Promise<IntelPapers> {
  const until = (count: number) => new Date(Date.parse(on) + days(count)).toISOString().replace(".000", "");
  const tcb = await intel.says("tcbInfo", { ...tcbFacts, issueDate: on, nextUpdate: until(30) }), qe = await intel.says("enclaveIdentity", { ...enclaveFacts, issueDate: on, nextUpdate: until(30) });
  return intel.papers({ tcb, qe, pckCrl: await intel.tookBack("platform", { serials: [[0x6f, 0xc3]], from: on, until: until(30) }), rootCrl: await intel.tookBack("root", { from: on, until: until(365) }), ...change });
}

describe("Intel's papers never go back", () => {
  test("after Intel marks the chip OutOfDate, the paper from before is not taken again, even while it is still fresh", async () => {
    const before = await writtenOn("2026-12-19T12:00:00Z");
    // A TCB recovery: a newer level exists, and this chip's level is OutOfDate from now on.
    const recovered = changed(tcbFacts, (facts) => {
      facts.issueDate = "2026-12-20T00:00:00Z";
      facts.tcbEvaluationDataNumber = 21;
      facts.tcbLevels = [{ tcb: { sgxtcbcomponents: parts(4, 4, 3, 3, 4, 2, 0, 4), pcesvn: 14, tdxtcbcomponents: parts(5, 0, 4) }, tcbStatus: "UpToDate" }, { ...tcbFacts.tcbLevels[0]!, tcbStatus: "OutOfDate" }, ...tcbFacts.tcbLevels.slice(1)];
    });
    const { keys, clock, issued, serve, asked } = phone({ ...before, tcb: await intel.says("tcbInfo", recovered) });
    expect(await keys(), "the chip is OutOfDate").toEqual([]);
    clock.time += days(1) + minutes(1);
    serve(before);
    expect(await keys(), "look hands back the paper of the day before").toEqual([]);
    expect(asked.filter((one) => one.includes("intel.com")), "it did ask again").toHaveLength(8);
    expect(issued(), "the phone still keeps the newer one").toBe("2026-12-20T00:00:00Z");
  });

  test("a chip that Intel took back stays taken back when the list from before comes again", async () => {
    const before = await writtenOn("2026-12-19T12:00:00Z"), now = await writtenOn("2026-12-20T00:00:00Z");
    const { keys, clock, serve } = phone({ ...now, pckCrl: await intel.tookBack("platform", { serials: [[0x6f, 0xc3], [0xef, 0xae]], from: "2026-12-20T00:00:00Z" }) });
    expect(await keys()).toEqual([]);
    clock.time += days(1) + minutes(1);
    serve(before);
    expect(await keys()).toEqual([]);
  });

  test("nor does a lower number of Intel's evaluation, nor the root's list of a year before, though both were signed", async () => {
    const root = (from: string, serials: number[][] = []) => intel.tookBack("root", { from, until: "2027-02-26T00:00:00Z", serials }), later = "2026-12-20T09:00:00Z";
    // Each pair: what Intel says now, which this chip doesn't pass, and an older word of Intel's, written later than the first, that it would pass.
    const pairs: [string, Partial<IntelPapers>, Partial<IntelPapers>][] = [
      ["TCB info", { tcb: await intel.says("tcbInfo", changed(tcbFacts, (facts) => { facts.tcbEvaluationDataNumber = 21; facts.tcbLevels[0]!.tcbStatus = "OutOfDate"; })) }, { tcb: await intel.says("tcbInfo", { ...tcbFacts, issueDate: later }) }],
      ["QE identity", { qe: await intel.says("enclaveIdentity", changed(enclaveFacts, (facts) => { facts.tcbEvaluationDataNumber = 21; facts.tcbLevels = [{ tcb: { isvsvn: 7 }, tcbStatus: "UpToDate" }, { tcb: { isvsvn: 2 }, tcbStatus: "OutOfDate" }]; })) }, { qe: await intel.says("enclaveIdentity", { ...enclaveFacts, issueDate: later }) }],
      // The platform CA that signed the chip's certificate is taken back.
      ["root list", { rootCrl: await root("2026-02-26T00:00:00Z", [[0x95, 0x6f]]) }, { rootCrl: await root("2025-12-01T00:00:00Z") }],
    ];
    for (const [name, now, back] of pairs) {
      const { keys, clock, serve } = phone(await writtenOn("2026-12-19T00:00:00Z", { rootCrl: await root("2026-02-26T00:00:00Z"), ...now }));
      expect(await keys(), name).toEqual([]);
      clock.time += days(1) + minutes(1);
      serve(await writtenOn("2026-12-19T00:00:00Z", { rootCrl: await root("2026-02-26T00:00:00Z"), ...back }));
      expect(await keys(), name).toEqual([]);
    }
  });
});

describe("Intel's papers count for three days from the day Intel wrote them", () => {
  test("the real papers of 2026-12-20, handed over four days later, give no key", async () => {
    const proof = await RecordedProof.read();
    for (const [later, wanted] of [[hours(1), 1], [days(2), 1], [days(4), 0]] as const) {
      const services = { papers: proof.papersOf(0) }, look = async ({ to, path }: LookQuestion): Promise<LookAnswer> => {
        const header = (name: string, chain: string) => ({ [name]: encodeURIComponent(chain) }), { papers } = services;
        if (to === "github.com") return { status: 404, body: new Uint8Array() };
        if (path.startsWith("/tdx/certification/v4/tcb?fmspc=")) return { status: 200, body: utf8(papers.tcb), headers: header("tcb-info-issuer-chain", papers.tcbChain) };
        if (path === "/tdx/certification/v4/qe/identity") return { status: 200, body: utf8(papers.qe), headers: header("sgx-enclave-identity-issuer-chain", papers.qeChain) };
        if (path.startsWith("/sgx/certification/v4/pckcrl")) return { status: 200, body: papers.pckCrl, headers: header("sgx-pck-crl-issuer-chain", papers.pckCrlChain) };
        return { status: 200, body: papers.rootCrl };
      };
      const papers = new Papers(look, new MemoryNotes(), new TestClock(proof.now + later), () => Promise.resolve(shipped()));
      const machine = proof.machines[0]!;
      expect(await papers.keys([machine.report], machine.model, machine.nonce), `${later / hours(1)} hours later`).toHaveLength(wanted);
    }
  });

  test("kept ones count while Intel is away, until they are three days old", async () => {
    const { keys, clock, serve } = phone(await writtenOn("2026-12-20T00:00:00Z"));
    expect(await keys()).toEqual([hexOf(usualKey)]);
    serve({ ...(await writtenOn("2026-12-20T00:00:00Z")), tcb: "{" });
    clock.time += days(1) + minutes(1);
    expect(await keys(), "34 hours").toEqual([hexOf(usualKey)]);
    clock.time = Date.parse("2026-12-23T00:00:01Z");
    expect(await keys(), "a second past three days").toEqual([]);
  });

  test("a paper is checked before it is kept: one that Intel did not sign, or for another family, is not written down", async () => {
    const other = await PretendIntel.start(), now = await writtenOn("2026-12-20T00:00:00Z");
    for (const wrong of [{ tcb: await intel.says("tcbInfo", tcbFacts, other.keys.signer) }, { tcb: await intel.says("tcbInfo", { ...tcbFacts, fmspc: "00a06d080000" }) }, { pckCrl: await other.tookBack("platform") }]) {
      const { keys, notes } = phone({ ...now, ...wrong });
      expect(await keys()).toEqual([]);
      expect(notes.kept.get(noteNames.intel), Object.keys(wrong)[0]).toBeUndefined();
    }
  });
});

/**
 * Review 4, L3 and L6: NEAR's list comes through `look` too. The one this app was built with is the floor even when its files could not be fetched, a list never writes over a newer one the phone kept,
 * and one over 30 days old means the check is out of date.
 */
describe("NEAR's list", () => {
  const floor = Date.parse(listFacts.published_at), sign = async (facts: unknown): Promise<[Uint8Array, Uint8Array]> => { const bytes = utf8(stableText(asJson(facts))); return [bytes, await store.bundle(bytes)]; };
  // NEAR's list of the build takes back the image this machine runs. One of a week before still has it.
  const revoking = changed(listFacts, (facts) => { facts.images[boot] = { [`sha256:${bootHash}`]: { valid_from: "2026-12-11T20:39:17Z", revoked_at: "2026-12-18T00:00:00Z" } }; });
  const published = (at: string, facts: typeof listFacts = revoking) => ({ ...facts, published_at: at });
  const keptOf = (notes: MemoryNotes) => (JSON.parse((JSON.parse(notes.kept.get(noteNames.near) ?? "{}") as { list?: string }).list ?? "{}") as { published_at?: string }).published_at;
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 20));

  function phoneWith({ atGitHub, shipped, notes = new MemoryNotes(), clock = new TestClock(), papers }: { atGitHub: [Uint8Array, Uint8Array]; shipped: Shipped; notes?: Notes; clock?: TestClock; papers: IntelPapers }) {
    const look = async ({ to, path }: LookQuestion): Promise<LookAnswer> => {
      const header = (name: string, chain: string) => ({ [name]: encodeURIComponent(chain) });
      if (to === "github.com") return { status: 200, body: path.endsWith(".sigstore.json") ? atGitHub[1] : atGitHub[0] };
      if (path.startsWith("/tdx/certification/v4/tcb?fmspc=")) return { status: 200, body: utf8(papers.tcb), headers: header("tcb-info-issuer-chain", papers.tcbChain) };
      if (path === "/tdx/certification/v4/qe/identity") return { status: 200, body: utf8(papers.qe), headers: header("sgx-enclave-identity-issuer-chain", papers.qeChain) };
      if (path.startsWith("/sgx/certification/v4/pckcrl")) return { status: 200, body: papers.pckCrl, headers: header("sgx-pck-crl-issuer-chain", papers.pckCrlChain) };
      return { status: 200, body: papers.rootCrl };
    };
    const proof = new Papers(look, notes, clock, shipped, { root: intel.trusted, sigstore: store.trusted, floor });
    return async () => (await proof.keys([await machineOf(intel)], usualModel, usualNonce)).map(hexOf);
  }
  const missing: Shipped = () => Promise.reject(new Error("The list is missing"));

  test("the floor is written into the build: the day of the list that comes with the app", async () => {
    expect(shippedAt).toBe((await NearList.signed(...shipped())).published);
  });

  test("when the list of the build can't be fetched and nothing is kept, an older one from look is not taken, nor kept", async () => {
    const [older, papers] = await Promise.all([sign(published("2026-12-12T00:00:00Z", listFacts)), writtenOn("2026-12-20T00:00:00Z")]), notes = new MemoryNotes();
    const keys = phoneWith({ atGitHub: older, shipped: missing, notes, papers });
    expect(await keys()).toEqual([]);
    await quiet();
    expect(await keys(), "not even once it was looked for").toEqual([]);
    expect(notes.kept.get(noteNames.near)).toBeUndefined();
  });

  test("a newer list on the phone that could not be read when the page opened is not written over", async () => {
    const [latest, between, older, papers] = await Promise.all([sign(published("2026-12-25T00:00:00Z")), sign(published("2026-12-20T00:00:00Z", listFacts)), sign(published("2026-12-12T00:00:00Z", listFacts)), writtenOn("2026-12-20T00:00:00Z")]);
    for (const [offered, name] of [[older, "older than the build's"], [between, "newer than the build's"]] as const) {
      const kept = new MemoryNotes(), clock = new TestClock();
      kept.kept.set(noteNames.near, JSON.stringify({ asked: clock.time - days(2), list: new TextDecoder().decode(latest[0]), signature: new TextDecoder().decode(latest[1]) }));
      let fails = true;
      const flaky: Notes = { get: (key) => (fails && key === noteNames.near ? Promise.reject(new Error("SILENT")) : kept.get(key)), set: (key, value) => kept.set(key, value), remove: (key) => kept.remove(key) };
      const keys = phoneWith({ atGitHub: offered, shipped: missing, notes: flaky, clock, papers });
      await keys();
      await quiet();
      fails = false;
      await keys();
      await quiet();
      expect(keptOf(kept), name).toBe("2026-12-25T00:00:00Z");
    }
  });

  test("a list over 30 days old says the check is out of date, unless a newer one is found then", async () => {
    const clock = new TestClock(Date.parse("2027-01-20T10:00:00Z")), [built, newer, papers] = await Promise.all([sign(listFacts), sign(published("2027-01-15T00:00:00Z", listFacts)), writtenOn("2027-01-20T00:00:00Z")]);
    const stale = phoneWith({ atGitHub: built, shipped: () => Promise.resolve(built), clock, papers });
    await expect(stale()).rejects.toThrow(ProofTrouble);
    await expect(stale()).rejects.toThrow("outOfDate: list");
    const found = phoneWith({ atGitHub: newer, shipped: () => Promise.resolve(built), clock: new TestClock(clock.time), papers });
    expect(await found()).toEqual([hexOf(usualKey)]);
  });
});

/** Review 4, L4: whoever hands over the proofs could name any family, and each one fetched four papers and wrote a note, with no end and past a log out. */
describe("families", () => {
  /** Intel's papers through `look`, for whichever family is asked about. */
  function intelFor(asked: string[]) {
    return async ({ to, path }: LookQuestion): Promise<LookAnswer> => {
      asked.push(`${to}${path}`);
      const header = (name: string, chain: string) => ({ [name]: encodeURIComponent(chain) }), named = /fmspc=([0-9a-f]+)/.exec(path)?.[1] ?? family;
      const papers = await writtenOn("2026-12-20T00:00:00Z", { tcb: await intel.says("tcbInfo", { ...tcbFacts, fmspc: named, issueDate: "2026-12-20T00:00:00Z" }) });
      if (to === "github.com") return { status: 404, body: new Uint8Array() };
      if (path.startsWith("/tdx/certification/v4/tcb?fmspc=")) return { status: 200, body: utf8(papers.tcb), headers: header("tcb-info-issuer-chain", papers.tcbChain) };
      if (path === "/tdx/certification/v4/qe/identity") return { status: 200, body: utf8(papers.qe), headers: header("sgx-enclave-identity-issuer-chain", papers.qeChain) };
      if (path.startsWith("/sgx/certification/v4/pckcrl")) return { status: 200, body: papers.pckCrl, headers: header("sgx-pck-crl-issuer-chain", papers.pckCrlChain) };
      return { status: 200, body: papers.rootCrl };
    };
  }
  const quoteOf = async (of: PretendIntel, fmspc: string) => hexOf(await of.quote({ chain: pem(await of.chipPaper({}, chipFacts({ fmspc })), await of.platformPaper(), await of.rootPaper()) }));

  test("a family that no chip of Intel's names makes nothing happen: nothing is asked and nothing is kept", async () => {
    const asked: string[] = [], notes = new MemoryNotes(), papers = new Papers(intelFor(asked), notes, new TestClock(), () => Promise.resolve(list), { root: intel.trusted, sigstore: store.trusted });
    // Not a certificate at all, only Intel's name for the family and six bytes, as the review's probe sent 40 of them.
    const junk = (index: number) => {
      const fake = Uint8Array.from([0x06, 0x0a, 0x2a, 0x86, 0x48, 0x86, 0xf8, 0x4d, 0x01, 0x0d, 0x01, 0x04, 0x04, 0x06, 0xee, 0, 0, 0, 0, index]);
      const tail = utf8(`-----BEGIN CERTIFICATE-----\n${base64.encode(fake)}\n-----END CERTIFICATE-----\n`), quote = new Uint8Array(1001 + tail.length);
      quote.set(tail, 1001);
      return asJson({ intel_quote: hexOf(quote) });
    };
    // And a real chain of somebody else's root.
    const other = await PretendIntel.start(), reports = [...Array.from({ length: 40 }, (_, index) => junk(index)), asJson({ intel_quote: await quoteOf(other, "ee0000000099") })];
    expect(await papers.keys(reports, usualModel, usualNonce)).toEqual([]);
    expect([asked.filter((one) => one.includes("intel.com")).length, notes.kept.has(noteNames.intel)]).toEqual([0, false]);
  });

  test("papers are kept for four families at most, the newest, in one note of a bounded size", async () => {
    const asked: string[] = [], notes = new MemoryNotes(), clock = new TestClock(), names = ["b0c06f000001", "b0c06f000002", "b0c06f000003", "b0c06f000004", "b0c06f000005", "b0c06f000006"];
    const papers = new Papers(intelFor(asked), notes, clock, () => Promise.resolve(list), { root: intel.trusted, sigstore: store.trusted });
    for (const name of names) {
      clock.time += minutes(1);
      await papers.keys([asJson({ intel_quote: await quoteOf(intel, name) })], usualModel, usualNonce);
    }
    const note = notes.kept.get(noteNames.intel)!;
    expect(Object.keys(JSON.parse(note) as object).sort()).toEqual(names.slice(2));
    expect(note.length).toBeLessThan(160_000);
    expect(asked.filter((one) => one.includes("intel.com"))).toHaveLength(24);
    // The first family was let go here too, so it is asked for again.
    await papers.keys([asJson({ intel_quote: await quoteOf(intel, names[0]!) })], usualModel, usualNonce);
    expect(asked.filter((one) => one.includes("intel.com"))).toHaveLength(28);
  });
});
