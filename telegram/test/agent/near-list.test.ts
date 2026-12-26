import { beforeAll, describe, expect, test } from "vitest";
import { base64 } from "@scure/base";
import { type Json, parse } from "../../src/engine/json";
import { hexOf } from "../../src/agent/sealed/der";
import { NearList, readRun } from "../../src/agent/sealed/near-list";
import { joined } from "../../src/agent/sealed/wire";
import { asDer, der, extension, newPair, oid, type Pair, pem, row, utf8 } from "./der-writer";
import { asJson, changed, listFacts } from "./pretend-intel";
import { PretendSigstore, runNames, voucher, workflow } from "./pretend-sigstore";
import { shipped } from "./recorded-proof";

/**
 * NEAR's list, as `cosign verify-blob` would take it: the log saw the signature while the certificate of the run was good, the certificate is Sigstore's and made out to NEAR's one workflow, and the
 * list is the one that was signed. Sigstore is played here with keys of our own, so each part can be made wrong by itself.
 */
let store: PretendSigstore, other: Pair, words: Uint8Array;
beforeAll(async () => {
  [store, other] = await Promise.all([PretendSigstore.start(), newPair()]);
  words = utf8(JSON.stringify(listFacts));
});

const why = (work: Promise<unknown>): Promise<string> => work.then(() => "holds", (error: Error) => error.message);
const judged = async (bundle: Uint8Array | Promise<Uint8Array>, list = words): Promise<string> => why(NearList.signed(list, await bundle, store.trusted));
const bundle = (change: Parameters<PretendSigstore["bundle"]>[1] = {}) => store.bundle(words, change);
const entryOf = (all: Record<string, any>) => all.verificationMaterial.tlogEntries[0];

test("a list Sigstore saw NEAR's workflow sign holds", async () => {
  const list = await NearList.signed(words, await bundle(), store.trusted);
  expect([list.app, [...list.keyServices], list.published]).toEqual(["2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b", ["22".repeat(32)], Date.parse("2026-12-19T18:00:00Z")]);
});

test("the app trusts Sigstore's own keys and no others", async () => {
  expect(await why(NearList.signed(words, await bundle()))).toBe("log");
  expect(await why(NearList.signed(...shipped(), store.trusted))).toBe("log");
  expect(await why(NearList.signed(...shipped(), { ...store.trusted, log: (await NearList.signed(...shipped())) && base64.decode("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2G2Y+2tabdTV5BcGiBIx0a9fAFwrkBbmLSGtks4L3qX6yYY0zufBnhC8Ur/iy55GhWP/9A/bY2LhC30M9+RYtw==") }))).toBe("certificate");
});

describe("the log saw it", () => {
  test("its promise is signed by the log, over the entry, the time and the number", async () => {
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).integratedTime = String(Number(entryOf(all).integratedTime) + 1); } }))).toBe("log");
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).logIndex = "1"; } }))).toBe("log");
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).canonicalizedBody = base64.encode(joined(base64.decode(entryOf(all).canonicalizedBody), utf8(" "))); } }))).toBe("log");
    const promise = await (async () => { const own = await bundle(); return entryOf(JSON.parse(new TextDecoder().decode(own))).inclusionPromise.signedEntryTimestamp as string; })();
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).inclusionPromise.signedEntryTimestamp = promise; } })), "a promise about another entry").toBe("log");
  });
  test("its numbers are plain digits, as a number or as text", async () => {
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).integratedTime = Number(entryOf(all).integratedTime); entryOf(all).logIndex = Number(entryOf(all).logIndex); } }))).toBe("holds");
    for (const odd of ["0x6a5b8f3c", "-1", "1.0", "1e9", ""]) expect(await judged(bundle({ bundle: (all) => { entryOf(all).integratedTime = odd; } })), odd).toBe("bundle");
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).logIndex = "0x10"; } }))).toBe("bundle");
  });
  test("something must be there to see", async () => {
    expect(await judged(bundle({ bundle: (all) => { all.verificationMaterial.tlogEntries = []; } }))).toBe("bundle");
    expect(await judged(bundle({ bundle: (all) => { delete entryOf(all).canonicalizedBody; } }))).toBe("bundle");
    expect(await judged(bundle({ bundle: (all) => { delete entryOf(all).inclusionPromise; } }))).toBe("inclusionPromise.signedEntryTimestamp");
    expect(await judged(bundle({ bundle: (all) => { entryOf(all).inclusionPromise.signedEntryTimestamp = "!!"; } }))).toBe("inclusionPromise.signedEntryTimestamp");
    await expect(judged(utf8("{"))).resolves.toBe("Malformed JSON");
  });
});

describe("what the log saw is this list, signed by this run", () => {
  const entry = (change: (body: Record<string, any>) => void) => bundle({ entry: change });
  test("a record of the kind cosign writes, with the hash of these very bytes", async () => {
    expect(await judged(bundle(), joined(words, utf8(" ")))).toBe("entry");
    expect(await judged(bundle({ kind: "rekord" }))).toBe("entry");
    expect(await judged(entry((body) => { body.spec.data.hash.algorithm = "sha512"; }))).toBe("entry");
    expect(await judged(bundle({ hash: "00".repeat(32) }))).toBe("entry");
    expect(await judged(entry((body) => { body.spec.signature.content = base64.encode(asDer(new Uint8Array(64).fill(1))); }))).toBe("entry");
  });
  test("one certificate in the record, and it is the one beside it", async () => {
    const run = await store.runPaper(), second = await store.runPaper({ until: "2026-12-19T18:09:00Z" });
    expect(await judged(bundle({ certificate: run, entry: (body) => { body.spec.signature.publicKey.content = base64.encode(utf8(pem(run, run))); } }))).toBe("entry");
    expect(await judged(bundle({ certificate: run, entry: (body) => { body.spec.signature.publicKey.content = base64.encode(utf8(pem(second))); } }))).toBe("entry");
    expect(await judged(bundle({ certificate: run, bundle: (all) => { all.verificationMaterial.certificate.rawBytes = base64.encode(second); } }))).toBe("entry");
    expect(await judged(bundle({ certificate: run, entry: (body) => { body.spec.signature.publicKey.content = base64.encode(utf8("no certificate")); } }))).toBe("entry");
  });
  test("the log saw it while the run's certificate was good, to the second", async () => {
    expect(await judged(bundle({ time: Date.parse("2026-12-19T18:10:01Z") / 1000 }))).toBe("time");
    expect(await judged(bundle({ time: Date.parse("2026-12-19T17:59:59Z") / 1000 }))).toBe("time");
    expect(await judged(bundle({ time: Date.parse("2026-12-19T18:10:00Z") / 1000 }))).toBe("holds");
    expect(await judged(bundle({ time: Date.parse("2026-12-19T18:00:00Z") / 1000 }))).toBe("holds");
  });
  test("and the list is signed by the run's key", async () => {
    expect(await judged(bundle({ signer: other }))).toBe("list");
    expect(await judged(bundle({ bundle: (all) => { all.messageSignature.signature = base64.encode(asDer(new Uint8Array(64).fill(1))); } }))).toBe("entry");
  });
});

describe("the run's certificate is Sigstore's, made out to NEAR's one workflow", () => {
  const run = (change: Parameters<PretendSigstore["runPaper"]>[0]) => why(readRun(store.runPaper(change) as unknown as Uint8Array, store.trusted.authority));
  const read = async (change: Parameters<PretendSigstore["runPaper"]>[0]) => why(readRun(await store.runPaper(change), store.trusted.authority));
  test("signed by the authority", async () => {
    expect(await read({})).toBe("holds");
    expect(await read({ by: await newPair("P-384") })).toBe("certificate");
    expect(await why(readRun(await store.runPaper({})))).toBe("certificate");
    void run;
  });
  test("for this workflow on this branch, vouched for by GitHub, to sign code, by name and nothing else", async () => {
    for (const [name, extensions] of [
      ["another workflow", runNames(workflow.replace("publish.yml", "other.yml"))], ["another branch", runNames(workflow.replace("refs/heads/main", "refs/heads/dev"))], ["a tag", runNames(workflow.replace("refs/heads/main", "refs/tags/v1"))],
      ["a fork", runNames(workflow.replace("nearai/", "evil/"))], ["another voucher", runNames(workflow, "https://token.actions.example.com")], ["a voucher of the old kind", [...runNames().filter((_, index) => index !== 1), extension("2b0601040183bf300101", utf8(voucher))]],
      ["another use", [...runNames().slice(0, 2), extension("551d25", row(oid("2b06010505070301"))), runNames()[3]!]], ["two uses", [...runNames().slice(0, 2), extension("551d25", row(oid("2b06010505070303"), oid("2b06010505070301"))), runNames()[3]!]],
      ["a name with more", [extension("551d11", row(der(0x86, utf8(workflow)), der(0x86, utf8("https://evil.example"))), true), ...runNames().slice(1)]], ["the name as an email", [extension("551d11", row(der(0x81, utf8(workflow))), true), ...runNames().slice(1)]],
      ["no names", runNames().slice(3)],
    ] as const) expect(await read({ extensions }), name).toBe("name");
    expect(await read({ extensions: [...runNames(), extension("551d11", row(der(0x86, utf8(workflow))))] }), "a name twice").toBe("extensions");
  });
  test("its key is one of P-256, and it is read in one way", async () => {
    expect(await read({ key: await newPair("P-384") })).toBe("name");
    expect(await read({ bend: (parts) => [...parts.slice(0, 4), row(der(0x17, utf8("261319180000Z")), der(0x17, utf8("261319181000Z"))), ...parts.slice(5)] })).toBe("time");
    expect(await read({ bend: (parts) => parts.slice(1) })).toBe("der");
  });
});

describe("what a list says, once it is known to be NEAR's", () => {
  const unsound = (change: (facts: typeof listFacts) => void): string => { try { listOfFacts(changed(listFacts, change)); return "holds"; } catch (error) { return (error as Error).message; } };
  const listOfFacts = (facts: unknown) => new NearList(asJson(facts));
  test("of the first form, for production, with a day, an application and a key service", () => {
    expect(unsound(() => undefined)).toBe("holds");
    for (const change of [(facts: any) => { facts.schema_version = 2; }, (facts: any) => { facts.schema_version = "0x1"; }, (facts: any) => { facts.environment = "staging"; }, (facts: any) => { facts.published_at = "today"; }, (facts: any) => { delete facts.keys.app_ids; }, (facts: any) => { facts.keys.accepted_mr_kms = []; }, (facts: any) => { facts.keys.accepted_mr_kms = [7]; }]) {
      expect(unsound(change), String(change)).toBe("list");
    }
    expect(unsound((facts: any) => { facts.schema_version = "1"; }), "as text it is the same number").toBe("holds");
  });
  const list = new NearList(asJson(listFacts)), day = Date.parse("2026-12-20T10:00:00Z"), image = Object.keys(listFacts.images)[0]!, hash = Object.keys((listFacts.images as Record<string, object>)[image]!)[0]!;
  const withEntry = (entry: Record<string, unknown>) => new NearList(asJson(changed(listFacts, (facts) => { facts.images = { [image]: { [hash]: entry } }; })));
  test("an entry counts from the day it says, until it was taken back", () => {
    expect(list.hasImage(image, hash, day)).toBe(true);
    expect(withEntry({ valid_from: "2026-12-21T00:00:00Z" }).hasImage(image, hash, day)).toBe(false);
    expect(withEntry({ valid_from: "2026-12-20T10:00:00Z" }).hasImage(image, hash, day), "from its very second").toBe(true);
    expect(withEntry({}).hasImage(image, hash, day), "without a day it never counts").toBe(false);
    expect(withEntry({ valid_from: "2026-12-01T00:00:00Z", revoked_at: "2026-12-20T10:00:00Z" }).hasImage(image, hash, day), "taken back now").toBe(false);
    expect(withEntry({ valid_from: "2026-12-01T00:00:00Z", revoked_at: "2026-12-20T10:00:01Z" }).hasImage(image, hash, day)).toBe(true);
    for (const revoked of [null, "soon", 5]) expect(withEntry({ valid_from: "2026-12-01T00:00:00Z", revoked_at: revoked }).hasImage(image, hash, day), String(revoked)).toBe(false);
  });
  test("names are whole names, never a path and never what every object has", () => {
    expect(list.hasImage(image, hash.toUpperCase(), day)).toBe(false);
    for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty", "", `${image}.x`]) expect(list.hasImage(name, hash, day), name).toBe(false);
    expect(list.hasImage(image, "constructor", day)).toBe(false);
    expect(new NearList(asJson(changed(listFacts, (facts) => { facts.images = { "a.b": { [hash]: { valid_from: "2026-12-01T00:00:00Z" } } }; }))).hasImage("a.b", hash, day), "a name with a point in it").toBe(true);
    expect(list.hasFile(Object.keys(listFacts.compose_files)[0]!, "prod/other.yaml", day)).toBe(false);
  });
  test("a system is one for models, and a shape with a day of its own counts from that day", () => {
    const system = (listFacts.os_images as Record<string, any>).system, shape = system.shapes[0], registers = [shape.mrtd, shape.rtmr0, shape.rtmr1, shape.rtmr2];
    const withSystem = (change: (one: any) => void) => new NearList(asJson(changed(listFacts, (facts) => { change((facts.os_images as Record<string, any>).system); })));
    expect(list.hasSystem(registers, day)).toBe(true);
    expect(list.hasSystem(registers.slice(0, 3), day)).toBe(false);
    expect(list.hasSystem([...registers.slice(0, 3), registers[2]], day)).toBe(false);
    expect(withSystem((one) => { one.shapes[0].valid_from = "2026-12-21T00:00:00Z"; }).hasSystem(registers, day)).toBe(false);
    expect(withSystem((one) => { one.shapes[0].valid_from = "2026-12-01T00:00:00Z"; }).hasSystem(registers, day)).toBe(true);
    expect(withSystem((one) => { one.kind = "cloud_api"; }).hasSystem(registers, day)).toBe(false);
    expect(new NearList(asJson(changed(listFacts, (facts) => { facts.os_images = [system] as unknown as Record<string, unknown>; }))).hasSystem(registers, day), "a list of systems is none, as on iPhone").toBe(false);
  });
  test("the real list knows NEAR's machines for both models", async () => {
    const real = await NearList.signed(...shipped()), facts = parse(shipped()[0]) as Record<string, Json>;
    expect(Object.keys(facts.os_images as object).length).toBeGreaterThan(2);
    expect(real.hasImage("nearaidev/compose-manager", Object.keys((facts.images as Record<string, object>)["nearaidev/compose-manager"]!)[0]!, Date.parse("2026-12-20T00:00:00Z"))).toBe(true);
    void hexOf;
  });
});
