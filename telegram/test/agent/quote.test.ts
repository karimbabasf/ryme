import { sha256 } from "@noble/hashes/sha2.js";
import { beforeAll, describe, expect, test } from "vitest";
import { type Json, parse, stableText } from "../../src/engine/json";
import { joined } from "../../src/agent/sealed/wire";
import { hexOf } from "../../src/agent/sealed/der";
import { binding, checkQuote, familyOf, image, imagesIn, type IntelPapers, modelKey } from "../../src/agent/sealed/hardware-proof";
import { all } from "../../src/agent/pattern";
import { NearList } from "../../src/agent/sealed/near-list";
import { bent, fromHex, newPair, type Pair, utf8 } from "./der-writer";
import {
  asJson, boot, bootHash, changed, chipFacts, configurationOf, enclaveFacts, type Event, event, family, fileHash, filePath, listFacts, listOf, little, machineOf, type MachineParts, now, PretendIntel, put, tcbFacts,
  usualBody, usualDiary, usualEnclave, usualFile, usualHeader, usualKey, usualModel, usualNonce,
} from "./pretend-intel";
import { at, RecordedProof, setting } from "./recorded-proof";

/**
 * Intel's rules for a quote, and NEAR's for a machine, each one tried by itself: everything else in the proof is right and signed for real by an Intel of our own. The rules are those of dcap-qvl
 * 0.7.5 and of the iPhone, which is stricter in places (only version 4, only Intel's newest level, only TD_QE of version 2).
 */
let intel: PretendIntel, papers: IntelPapers, other: Pair;
beforeAll(async () => {
  intel = await PretendIntel.start();
  [papers, other] = await Promise.all([intel.papers(), newPair()]);
});

const why = (work: Promise<unknown>): Promise<string> => work.then(() => "holds", (error: Error) => error.message);
const judged = async (quote: Uint8Array | Promise<Uint8Array>, own: Partial<IntelPapers> = {}, time = now): Promise<string> => why(checkQuote(await quote, { ...papers, ...own }, time, intel.trusted));
const quote = (change: Parameters<PretendIntel["quote"]>[0] = {}) => intel.quote(change);
/** The usual body with bytes of its own at these places, signed again by the quote's key. */
const body = (...changes: Parameters<typeof put>[1][]) => quote({ body: put(usualBody, ...changes) });
const enclave = (...changes: Parameters<typeof put>[1][]) => quote({ enclave: put(usualEnclave, ...changes) });
const tcb = (change: (facts: typeof tcbFacts) => void) => intel.says("tcbInfo", changed(tcbFacts, change));
const qe = (change: (facts: typeof enclaveFacts) => void) => intel.says("enclaveIdentity", changed(enclaveFacts, change));

test("a quote as Intel's chip makes it holds, and says what the chip signed", async () => {
  const machine = await checkQuote(await quote(), papers, now, intel.trusted);
  expect([hexOf(machine.start), hexOf(machine.config), hexOf(machine.report)]).toEqual([hexOf(usualBody.subarray(136, 184)), hexOf(usualBody.subarray(184, 232)), hexOf(usualBody.subarray(520, 584))]);
  expect(machine.registers.map(hexOf)).toEqual([328, 376, 424, 472].map((place) => hexOf(usualBody.subarray(place, place + 48))));
  expect(familyOf(await quote())).toBe(family);
});

describe("the head of the quote", () => {
  test("version 4, an ECDSA key over P-256, a TDX machine, Intel's quoting enclave", async () => {
    for (const [place, value] of [[0, [3, 0]], [0, [5, 0]], [2, [3, 0]], [4, [0, 0, 0, 0]], [4, [0x81, 0, 0, 1]], [12, [0x93, 0x9a, 0x72, 0x34]]] as const) {
      expect(await judged(quote({ header: put(usualHeader, [place, value]) })), `${place}: ${value.join()}`).toBe("unreadable: quote header");
    }
    expect(await judged(quote({ header: put(usualHeader, [8, [9, 9, 9, 9]], [28, new Uint8Array(20)]) })), "the rest of the head is the chip's own").toBe("holds");
  });
  test("its certification comes as a report of the quoting enclave, with the chip's chain inside", async () => {
    expect(await judged(quote({ kinds: [5, 5] }))).toBe("unreadable: certification");
    expect(await judged(quote({ kinds: [6, 4] }))).toBe("unreadable: certificates");
  });
  test("a quote cut short anywhere, or longer than it says", async () => {
    const whole = await quote();
    for (let size = 0; size < whole.length; size += 41) expect(await judged(whole.slice(0, size)), String(size)).not.toBe("holds");
    expect(await judged(whole.slice(0, -1))).not.toBe("holds");
    // As on iPhone, what comes after the quote is not read. Real quotes carry some 70 zeros there.
    expect(await judged(joined(whole, new Uint8Array(70).fill(1)))).toBe("holds");
    const counted = new DataView(whole.buffer, whole.byteOffset).getUint32(632, true);
    expect(await judged(put(whole, [632, little(counted + 1, 4)]))).toBe("unreadable: quote");
  });
});

describe("every signature, from the quote's to the chip's", () => {
  test("the quote is signed by the key in it, over its head and its body", async () => {
    expect(await judged(quote({ signer: other }))).toBe("notSigned: quote");
    const whole = await quote();
    for (const place of [1, 30, 48, 200, 600, 631]) expect(await judged(bent(whole, place)), String(place)).not.toBe("holds");
    expect(await judged(put(whole, [636 + 64, new Uint8Array(64)]))).not.toBe("holds");
  });
  test("the quoting enclave vouches for that key, and the chip for the enclave", async () => {
    expect(await judged(quote({ chipKey: other }))).toBe("notSigned: enclave");
    expect(await judged(quote({ bound: joined(sha256(joined(other.raw, new Uint8Array(32).fill(7))), new Uint8Array(32)) }))).toBe("notSigned: key of the quote");
    expect(await judged(quote({ bound: joined(sha256(joined(intel.keys.quote.raw, new Uint8Array(32).fill(7))), new Uint8Array(32).fill(1)) }))).toBe("notSigned: key of the quote");
    expect(await judged(quote({ bound: joined(sha256(joined(intel.keys.quote.raw, new Uint8Array(32))), new Uint8Array(32)) })), "with other data of the enclave's").toBe("notSigned: key of the quote");
  });
  test("as on iPhone, the enclave's own data can be of any length", async () => {
    // dcap-qvl wants 32 bytes. What counts is that its hash, with the key, is what the enclave signed.
    expect(await judged(quote({ extra: new Uint8Array() }))).toBe("holds");
    expect(await judged(quote({ extra: new Uint8Array(100).fill(3) }))).toBe("holds");
  });
});

describe("the quoting enclave is Intel's, and up to date", () => {
  test("who made it, what it is, and how it was started", async () => {
    expect(await judged(enclave([128, new Uint8Array(32).fill(1)]))).toBe("notOurs: quoting enclave");
    expect(await judged(enclave([256, little(3, 2)]))).toBe("notOurs: quoting enclave");
    expect(await judged(enclave([16, [1, 0, 0, 0]]))).toBe("notOurs: quoting enclave");
    expect(await judged(enclave([48, [0x17]])), "looked into: debug").toBe("notOurs: quoting enclave");
    expect(await judged(enclave([48, [0x10]])), "not started").toBe("notOurs: quoting enclave");
    expect(await judged(enclave([48, [0x19]]))).toBe("notOurs: quoting enclave");
    expect(await judged(enclave([48, [0x11]])), "a bit nobody looks at").toBe("holds");
    expect(await judged(enclave([56, [0xff]])), "nor at these").toBe("holds");
  });
  test("its version against Intel's levels", async () => {
    expect(await judged(enclave([258, little(3, 2)]))).toBe("outOfDate: OutOfDate, UpToDate, UpToDate");
    expect(await judged(enclave([258, little(1, 2)]))).toBe("outOfDate: quoting enclave");
    expect(await judged(enclave([258, little(9, 2)]))).toBe("holds");
  });
  test("the paper about it is Intel's, about this kind, and in its time", async () => {
    expect(await judged(quote(), { qe: await qe((facts) => { facts.id = "QE"; }) })).toBe("notOurs: quoting enclave");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.version = 3; }) }), "dcap-qvl takes version 3, the iPhone doesn't").toBe("notOurs: quoting enclave");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.miscselectMask = "FFFFFF"; }) })).toBe("notOurs: quoting enclave");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.mrsigner = facts.mrsigner.toUpperCase(); }) }), "in capitals it is the same").toBe("holds");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.nextUpdate = "2026-12-20T09:59:59Z"; }) })).toBe("outOfDate: enclaveIdentity");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.issueDate = "2026-12-20T10:00:01Z"; }) })).toBe("outOfDate: enclaveIdentity");
    expect(await judged(quote(), { qe: await qe((facts) => { facts.issueDate = "yesterday"; }) })).toBe("unreadable: enclaveIdentity");
    expect(await judged(quote(), { qe: papers.qe.replace('"isvprodid":2', '"isvprodid":3') })).toBe("notSigned: enclaveIdentity");
  });
});

describe("Intel's paper about the chip", () => {
  test("is signed by Intel, whole, in one way", async () => {
    const paper = papers.tcb;
    expect(await judged(quote(), { tcb: paper.replace("UpToDate", "OutOfDate") })).toBe("notSigned: tcbInfo");
    expect(await judged(quote(), { tcb: paper.replace('{"tcbInfo":', '{ "tcbInfo":') })).toBe("unreadable: tcbInfo");
    expect(await judged(quote(), { tcb: paper.slice(0, paper.lastIndexOf(',"signature"')) + "}" })).toBe("unreadable: tcbInfo");
    expect(await judged(quote(), { tcb: paper.replace(/"signature":"[0-9a-f]{2}/, '"signature":"') })).toBe("unreadable: tcbInfo");
    expect(await judged(quote(), { tcb: paper.replace(/"[0-9a-f]{128}"/, (found) => found.toUpperCase()) }), "a signature in capitals is the same").toBe("holds");
    expect(await judged(quote(), { tcb: paper.replace(/"}$/, '","signature":"00"}') })).not.toBe("holds");
    expect(await judged(quote(), { tcb: paper.replace("tcbInfo", "enclaveIdentity") })).toBe("unreadable: tcbInfo");
  });
  test("is about a TDX machine of this family, in a version that knows TDX", async () => {
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.id = "SGX"; }) })).toBe("notOurs: chip");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.version = 2; }) })).toBe("notOurs: chip");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.fmspc = "90c06f000000"; }) }), "papers of another family").toBe("notOurs: chip");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.fmspc = family.toUpperCase(); }) })).toBe("holds");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.nextUpdate = "2026-12-20T09:59:59Z"; }) })).toBe("outOfDate: tcbInfo");
  });
  test("and the chip reaches its newest level, by all its parts", async () => {
    const chip = (facts: Parameters<typeof chipFacts>[0]) => intel.chain({ chip: { extensions: [] } }).then(async () => quote({ chain: await chainWith(facts) }));
    expect(await judged(chip({ versions: [2, 3, 2, 2, 3, 1, 0, 3, 3, 3, 3, 3, 3, 3, 3, 3] }))).toBe("outOfDate: UpToDate, OutOfDate, UpToDate");
    expect(await judged(chip({ service: 12 }))).toBe("outOfDate: UpToDate, OutOfDate, UpToDate");
    expect(await judged(chip({ versions: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], service: 5 }))).toBe("outOfDate: UpToDate, Revoked, UpToDate");
    expect(await judged(chip({ versions: new Array(16).fill(0) }))).toBe("outOfDate: chip");
    expect(await judged(body([2, [3]]))).toBe("outOfDate: UpToDate, OutOfDate, UpToDate");
    expect(await judged(body([3, [0]])), "a part the levels don't ask about").toBe("holds");
  });
  test("a level with a part missing is no level", async () => {
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.tcbLevels[0]!.tcb.sgxtcbcomponents.pop(); }) })).toBe("outOfDate: UpToDate, OutOfDate, UpToDate");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.tcbLevels[0]!.tcb.tdxtcbcomponents.push({ svn: 0 }); }) })).toBe("outOfDate: UpToDate, OutOfDate, UpToDate");
  });
  test("the module that runs the machine, by its maker and version", async () => {
    expect(await judged(body([0, [6]]))).toBe("outOfDate: UpToDate, UpToDate, OutOfDate");
    expect(await judged(body([0, [5]]))).toBe("outOfDate: module");
    expect(await judged(body([1, [2]])), "a module nobody wrote a paper about").toBe("outOfDate: module");
    expect(await judged(body([1, [3]]))).toBe("holds");
    // Version 1.0 has no identity of its own: then all of its parts count.
    expect(await judged(body([0, [5, 0]]))).toBe("holds");
    expect(await judged(body([0, [4, 0]]))).toBe("outOfDate: UpToDate, Revoked");
    expect(await judged(body([64, [1]]))).toBe("notOurs: module");
    expect(await judged(body([112, [1]]))).toBe("notOurs: module");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.tdxModuleIdentities[1]!.attributesMask = "FFFFFFFFFFFFFF"; }) })).toBe("notOurs: module");
    expect(await judged(quote(), { tcb: await tcb((facts) => { facts.tdxModuleIdentities[1]!.attributesMask = "FFFFFFFFFFFFFF00"; }) }), "a bit outside the mask is still no").toBe("holds");
    expect(await judged(body([119, [1]]), { tcb: await tcb((facts) => { facts.tdxModuleIdentities[1]!.attributesMask = "FFFFFFFFFFFFFF00"; }) })).toBe("notOurs: module");
  });
  test("the chip's certificate says which chip it is", async () => {
    for (const facts of [chipFacts({ fmspc: "b0c06f0000" }), chipFacts({ versions: new Array(15).fill(3) })]) {
      expect(await judged(quote({ chain: await chainWith(undefined, facts) }))).toBe("unreadable: chip");
    }
    expect(await judged(quote({ chain: await chainWith(undefined, new Uint8Array()) }))).toBe("unreadable: chip");
  });
});
async function chainWith(facts?: Parameters<typeof chipFacts>[0], raw?: Uint8Array): Promise<string> {
  const { pem } = await import("./der-writer");
  const { uses, noAuthority } = await import("./der-writer");
  return pem(await intel.chipPaper({ extensions: [uses(0xc0), noAuthority, ...(raw?.length === 0 ? [] : [raw ?? chipFacts(facts)])] }), await intel.platformPaper(), await intel.rootPaper());
}

test("nobody may look inside the machine or move it, and bits without a meaning stay off", async () => {
  // dcap-qvl's rules, which the iPhone has too: debug, profiling and every bit Intel keeps for later are off, the machine can't be moved or given helpers, and SEPT_VE_DISABLE is on.
  const free = new Set([16, 18, 19, 20, 21, 22, 27, 28, 30, 31, 62, 63]), usual = 1n << 28n;
  for (let bit = 0; bit < 64; bit += 1) {
    const attributes = bit === 28 ? 0n : usual | (1n << BigInt(bit)), bytes = Uint8Array.from({ length: 8 }, (_, index) => Number((attributes >> BigInt(8 * index)) & 0xffn));
    expect(await judged(body([120, bytes])), `bit ${bit}`).toBe(free.has(bit) && bit !== 28 ? "holds" : "notOurs: debug");
  }
});

// A machine of NEAR's

const listed = listOf();
const machine = async (change: Partial<MachineParts> = {}, list: NearList = listed, nonce = usualNonce, model = usualModel): Promise<string> =>
  why(modelKey(await machineOf(intel, change), model, nonce, papers, list, now, intel.trusted));
const withEvents = (change: (events: Event[]) => Event[]): Partial<MachineParts> => ({ events: (all) => change([...all]) });
const without = (name: string) => withEvents((all) => all.filter((one) => one.event !== name));
const replaced = (name: string, payload: Uint8Array) => withEvents((all) => all.map((one) => (one.event === name ? event(name, payload) : one)));
const listWith = (change: (facts: typeof listFacts) => void): NearList => listOf(changed(listFacts, change));

test("a machine of NEAR's holds, and gives its key", async () => {
  expect(hexOf(await modelKey(await machineOf(intel), usualModel, usualNonce, papers, listed, now, intel.trusted))).toBe(hexOf(usualKey));
});

test("the app judges by Intel's own root and no other", async () => {
  await expect(modelKey(await machineOf(intel), usualModel, usualNonce, papers, listed, now)).rejects.toThrow("notSigned: root");
});

describe("the key, the question and the evidence", () => {
  const report = (change: (all: Record<string, any>) => void) => machine({ report: change });
  test("a key of its own, made by one process for this model", async () => {
    expect(await report((all) => { all.signing_algo = "ecdsa"; })).toBe("unreadable: key");
    expect(await report((all) => { delete all.key_mode; }), "the key every machine shares").toBe("unreadable: key");
    expect(await report((all) => { all.signing_public_key = all.signing_public_key.slice(2); })).toBe("unreadable: key");
    expect(await report((all) => { all.signing_address = "00".repeat(32); })).toBe("unreadable: key");
    expect(await report((all) => { all.signing_address = all.signing_address.toUpperCase(); }), "in capitals it is the same").toBe("holds");
  });
  test("for this model and this very number", async () => {
    expect(await machine({}, listed, usualNonce, "Qwen/Qwen3.8-27B")).toBe("notOurs: question");
    expect(await machine({}, listed, new Uint8Array(32))).toBe("notOurs: question");
    expect(await report((all) => { all.request_nonce = all.request_nonce.toUpperCase(); })).toBe("holds");
    // An old proof shown again, its number written over everywhere but in what the chip signed.
    const fresh = new Uint8Array(32).fill(1);
    expect(await machine({ report: (all) => { all.request_nonce = hexOf(fresh); } }, listed, fresh)).toBe("notOurs: key");
    expect(await machine({ key: fromHex("aa".repeat(32)), report: (all) => { all.signing_public_key = hexOf(usualKey); all.signing_address = hexOf(usualKey); } })).toBe("notOurs: key");
    expect(await machine({ body: (own) => put(own, [520, joined(binding(usualKey, "another/model"), usualNonce)]) })).toBe("notOurs: key");
  });
  test("one kind of evidence only, all of it there", async () => {
    expect(await report((all) => { all.dstack_attestation = {}; })).toBe("unreadable: quote");
    expect(await report((all) => { all.dstack_attestation = null; })).toBe("unreadable: quote");
    expect(await report((all) => { all.intel_quote = `${all.intel_quote}0`; })).toBe("unreadable: quote");
    expect(await report((all) => { delete all.info.tcb_info.app_compose; })).toBe("unreadable: configuration");
    expect(await report((all) => { all.info.tcb_info = JSON.stringify(all.info.tcb_info); }), "written as text it is the same").toBe("holds");
  });
});

describe("from the firmware up: NEAR's system, NEAR's application, NEAR's key service", () => {
  test("the configuration it was started with is the one it shows", async () => {
    expect(await machine({ report: (all) => { all.info.tcb_info.app_compose = configurationOf(`${usualFile} `); } })).toBe("notOurs: configuration");
    expect(await machine({ body: (own) => put(own, [184, [2]]) })).toBe("notOurs: configuration");
  });
  test("its log adds up to what the chip signed, and nothing in it is out of place", async () => {
    expect(await machine({ report: (all) => { all.event_log = all.event_log.slice(0, -1); } })).toBe("notOurs: log");
    expect(await machine({ report: (all) => { all.event_log = all.event_log.toReversed(); } })).toBe("notOurs: log");
    expect(await machine({ report: (all) => { all.event_log[3].digest = "00".repeat(48); } })).toBe("notOurs: log");
    expect(await machine({ report: (all) => { all.event_log = JSON.stringify(all.event_log); } }), "written as text it is the same").toBe("holds");
    expect(await machine({ report: (all) => { all.event_log = {}; } })).toBe("unreadable: log");
    for (const type of [-1, "0x8000001", 2 ** 32, "x"]) expect(await machine({ report: (all) => { all.event_log[3].event_type = type; } }), String(type)).toBe("unreadable: log");
    expect(await machine({ report: (all) => { all.event_log[3].event_payload = "zz"; } })).toBe("unreadable: log");
    expect(await machine({ report: (all) => { all.event_log[3].imr = "0x3"; } }), "a number in hex is no number, and the rest doesn't add up").toBe("notOurs: log");
  });
  test("a name that comes twice, or once in another place, counts once or not at all", async () => {
    expect(await machine(withEvents((all) => [...all, event("app-id", fromHex(listFacts.keys.app_ids ? "2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b" : ""))]))).toBe("notOurs: application");
    const elsewhere = withEvents((all) => [...all, { ...event("app-id", new Uint8Array(20)), imr: 2 }]);
    expect(await machine(elsewhere), "what another register holds isn't in this log").toBe("holds");
  });
  test("NEAR's application, with the configuration it shows, and a name of its own", async () => {
    expect(await machine(without("app-id"))).toBe("notOurs: application");
    expect(await machine(replaced("app-id", new Uint8Array(20)))).toBe("notOurs: application");
    expect(await machine(replaced("compose-hash", new Uint8Array(32)))).toBe("notOurs: application");
    expect(await machine(replaced("instance-id", new Uint8Array(19)))).toBe("notOurs: application");
    expect(await machine({}, listWith((facts) => { facts.keys = { ...facts.keys, app_ids: { inference: "00" } }; }))).toBe("notOurs: application");
  });
  test("its secrets from NEAR's key service, by its measure and by its key", async () => {
    expect(await machine(without("mr-kms"))).toBe("notOurs: key service");
    expect(await machine({}, listWith((facts) => { facts.keys = { ...facts.keys, accepted_mr_kms: ["33".repeat(32)] }; }))).toBe("notOurs: key service");
    expect(await machine(replaced("key-provider", utf8('{"name":"kms","id":"3059"}')))).toBe("notOurs: key service");
    expect(await machine(replaced("key-provider", utf8("not json")))).toBe("notOurs: key service");
    const provider = JSON.parse(new TextDecoder().decode(fromHex((await machineOf(intel).then((one) => (one as { event_log: { event: string; event_payload: string }[] }).event_log)).find((one) => one.event === "key-provider")!.event_payload)));
    expect(await machine(replaced("key-provider", utf8(JSON.stringify({ ...provider, name: "local" }))))).toBe("notOurs: key service");
  });
  test("one of NEAR's systems for models, which still counts", async () => {
    for (const place of [136, 328, 376, 424]) expect(await machine({ body: (own) => bent(own, place) }), String(place)).toBe("notOurs: system");
    expect(await machine({}, listWith((facts) => { facts.os_images = { system: { ...(facts.os_images.system as object), kind: "cloud_api" } }; }))).toBe("notOurs: system");
    expect(await machine({}, listWith((facts) => { facts.os_images = { system: { ...(facts.os_images.system as object), revoked_at: "2026-12-19T00:00:00Z" } }; }))).toBe("notOurs: system");
    expect(await machine({}, listWith((facts) => { facts.os_images = { system: { ...(facts.os_images.system as object), valid_from: "2026-12-21T00:00:00Z" } }; }))).toBe("notOurs: system");
  });
});

describe("what it starts with, and what runs now, is on NEAR's list", () => {
  const file = (text: string) => machine({ configuration: configurationOf(text) });
  test("every program it starts with is named by its hash, and listed", async () => {
    expect(await file(usualFile.replace(bootHash, "00".repeat(32)))).toBe("notOurs: programs");
    expect(await file(`${usualFile}  other:\n    image: nginx:latest\n`), "a program without a hash is no program").toBe("holds");
    expect(await file(`${usualFile}  other:\n    image: evil/x@sha256:${"11".repeat(32)}\n`)).toBe("notOurs: programs");
    expect(await file(usualFile.replace(`@sha256:${bootHash}`, `@sha256:${bootHash}a`)), "a hash with more after it").toBe("notOurs: programs");
    expect(await file(usualFile.replace(`@sha256:${bootHash}`, `@sha256:${bootHash}é`)), "also when it is a letter of another kind, as Swift's word ends say").toBe("notOurs: programs");
    expect(await file(usualFile.replace(`${boot}@`, `\${MANAGER:-${boot}}@`).replace(`}@sha256:${bootHash}`, `@sha256:${bootHash}}`)), "with a default in front").toBe("holds");
    expect(await file(usualFile.replace(bootHash, bootHash.toUpperCase()))).toBe("holds");
    expect(await file("services: {}\n"), "a file that starts nothing").toBe("notOurs: programs");
    expect(await machine({ configuration: JSON.stringify({ name: "inference" }) })).toBe("unreadable: configuration");
  });
  test("a long run of letters in a configuration is read in one pass", async () => {
    // 100 KB of them took 4 s when each place was tried. Sizes such that reading it twice per letter fails here in seconds, and doesn't hang.
    const begun = performance.now();
    expect(await file(`${usualFile}${"a".repeat(100_000)}\n`)).toBe("holds");
    expect(await file(`${usualFile}${"a.".repeat(50_000)}@sha256:${"11".repeat(32)}\n`)).toBe("notOurs: programs");
    expect(performance.now() - begun).toBeLessThan(1500);
  });
  test("its diary is signed by the same chip for the same question", async () => {
    expect(await machine({ diaryBody: (own) => put(own, [520, new Uint8Array(64)]) })).toBe("notOurs: diary");
    expect(await machine({ report: (all) => { all.compose_manager_attestation.actions = all.compose_manager_attestation.actions.slice(1); } })).toBe("notOurs: diary");
    expect(await machine({ report: (all) => { all.compose_manager_attestation.actions[0].file = "prod/other.yaml"; } })).toBe("notOurs: diary");
    expect(await machine({ diaryEvents: (all) => all.map((one) => (one.event === "instance-id" ? event("instance-id", new Uint8Array(20).fill(7)) : one)) }), "another machine's diary").toBe("notOurs: diary");
    expect(await machine({ diaryBody: (own) => put(own, [136, new Uint8Array(48)]) }), "on another system").toBe("notOurs: system");
    expect(await machine({ report: (all) => { delete all.compose_manager_attestation; } })).toBe("unreadable: files");
    expect(await machine({ report: (all) => { all.compose_manager_attestation.actions = {}; } })).toBe("unreadable: files");
    expect(await machine({ report: (all) => { all.compose_manager_attestation.quote = all.intel_quote; } })).toBe("notOurs: diary");
  });
  test("the file that runs now is on the list, and so is the manager that starts it", async () => {
    expect(await machine({ diary: [...usualDiary, { action: "compose_down", file: filePath }] }), "nothing runs").toBe("notOurs: files");
    expect(await machine({ diary: [...usualDiary, { action: "compose_up", file: "prod/evil.yaml", file_sha256: "11".repeat(32) }] })).toBe("notOurs: files");
    expect(await machine({ diary: [...usualDiary, { action: "compose_up", file: filePath, file_sha256: "11".repeat(32) }] }), "the same name with other bytes").toBe("notOurs: files");
    expect(await machine({ diary: [...usualDiary, { action: "compose_up", file: "prod/evil.yaml", file_sha256: "11".repeat(32) }, { action: "compose_down", file: "prod/evil.yaml" }] }), "stopped again").toBe("holds");
    expect(await machine({ diary: [...usualDiary, { action: "compose_up", file_sha256: fileHash }] })).toBe("unreadable: files");
    expect(await machine({ diary: [...usualDiary, { action: "compose_manager_started", image: `evil/manager@sha256:${"11".repeat(32)}` }] })).toBe("notOurs: programs");
    expect(await machine({ diary: [...usualDiary, { action: "compose_manager_started", image: `${boot}:latest` }] })).toBe("notOurs: programs");
    expect(await machine({ diary: [...usualDiary, { action: "something_else", file: "prod/evil.yaml" }] }), "what the list knows nothing about isn't asked").toBe("holds");
    expect(await machine({}, listWith((facts) => { facts.compose_files = { [fileHash]: { path: "prod/other.yaml", valid_from: "2026-12-11T20:39:17Z" } }; }))).toBe("notOurs: files");
  });
});

describe("each part of one proof put into another", () => {
  /** What a part of the answer is used for when nothing reads it: these say nothing more than other parts do, and the app reads them not. */
  const unread = new Set(["info.instance_id", "compose_manager_attestation.actions_hash", "compose_manager_attestation.nonce", "compose_manager_attestation.nonce_source", "compose_manager_attestation.report_data", "compose_manager_attestation.vm_config"]);
  const fields = (json: Json, path: string[] = []): string[][] => Object.entries(json as Record<string, Json>).flatMap(([name, value]) => (value !== null && typeof value === "object" && !Array.isArray(value) && !("text" in value) ? fields(value, [...path, name]) : [[...path, name]]));
  const valueAt = (json: Json, path: readonly string[]): Json | undefined => path.reduce<Json | undefined>((here, name) => (here as Record<string, Json> | undefined)?.[name], json);

  test("two of NEAR's real machines", async () => {
    const proof = await RecordedProof.read(), [first, second] = proof.machines;
    let tried = 0;
    for (const path of fields(first!.report)) {
      const theirs = valueAt(second!.report, path);
      if (stableText(theirs ?? null) === stableText(valueAt(first!.report, path) ?? null)) continue;
      tried += 1;
      const said = await why(proof.key(0, setting(first!.report, path, theirs)));
      expect(said, path.join(".")).toBe(unread.has(path.join(".")) ? "holds" : said === "holds" ? "not this" : said);
    }
    expect(tried).toBe(15);
  });
  test("two machines of the same model, asked the same question", async () => {
    const [first, second] = [await machineOf(intel), await machineOf(intel, { key: fromHex("aa".repeat(32)), events: (all) => all.map((one) => (one.event === "instance-id" ? event("instance-id", new Uint8Array(20).fill(7)) : one)) })];
    let tried = 0;
    for (const path of fields(first)) {
      const theirs = valueAt(second, path);
      if (stableText(theirs ?? null) === stableText(valueAt(first, path) ?? null)) continue;
      tried += 1;
      expect(await why(modelKey(setting(first, path, theirs), usualModel, usualNonce, papers, listed, now, intel.trusted)), path.join(".")).not.toBe("holds");
    }
    expect(tried).toBeGreaterThanOrEqual(6);
  });
});

test("the family of a quote, or none", async () => {
  expect(familyOf(new Uint8Array(900))).toBeNull();
  expect(familyOf(joined(new Uint8Array(1100), utf8("-----BEGIN CERTIFICATE-----\n!!\n-----END CERTIFICATE-----")))).toBeNull();
  const proof = await RecordedProof.read();
  expect([familyOf(proof.quoteOf(0)), familyOf(proof.quoteOf(1))]).toEqual(["90c06f000000", "00a06d080000"]);
  void at; void parse; void asJson;
});

test("the names of programs are read in one pass, and as the pattern reads them", () => {
  // Tried at every place, the pattern reads a long run of letters again from each of them: 40 KB took 0.7 s. In one pass it finds the same, in the same order.
  const hash = "ab".repeat(32), pieces = ["a", "0", ".", ":", "/", "-", "_", "$", "{", "}", "${x:-", "${my_var-", "@", "@sha256:", `@sha256:${hash}`, `@sha256:${hash.slice(1)}`, " ", "\n", "é", "中", "\u0301", "'", "x:", ".y"];
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, show = (found: RegExpExecArray[]) => found.map((one) => `${one.index}:${one[1]}@${one[2]}`).join(" ");
  for (const text of [`image: \${manager:-${boot}@sha256:${hash}}`, `${boot}@sha256:${hash}-x@sha256:${hash}`, `a.b-c@sha256:${hash}é`, `-x@sha256:${hash}`, `\${a:--b@sha256:${hash}`]) expect(show(imagesIn(text)), text).toBe(show(all(text, image)));
  for (let round = 0; round < 3000; round += 1) {
    const text = Array.from({ length: 1 + Math.floor(random() * 12) }, () => pieces[Math.floor(random() * pieces.length)]!).join("");
    expect(show(imagesIn(text)), text).toBe(show(all(text, image)));
  }
  const begun = performance.now();
  for (const text of ["a".repeat(100_000), "${a:-".repeat(20_000), "a-".repeat(50_000)]) expect(imagesIn(text)).toEqual([]);
  expect(performance.now() - begun).toBeLessThan(300);
});
