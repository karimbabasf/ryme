import { sha256, sha384 } from "@noble/hashes/sha2.js";
import { type Json, parse, stableText, tryParse } from "../../engine/json";
import { bytesOf } from "../chains/evm";
import { dateAt, dig, rows, type Said, textAt } from "../chains/json";
import { certificatesIn, countAt, Der, digitsAt, halves, hexOf, isSame, isSigned, type Key, keyIn, timeOf } from "./der";
import { re } from "../pattern";
import { extensionsIn, type NearList } from "./near-list";
import { joined } from "./wire";

/** What Intel publishes about its chips: which are safe, which have been taken back, and who signed that. The whole answers, as they were signed. */
export interface IntelPapers {
  readonly tcb: string;
  readonly tcbChain: string;
  readonly qe: string;
  readonly qeChain: string;
  /** In DER. */
  readonly pckCrl: Uint8Array;
  readonly pckCrlChain: string;
  readonly rootCrl: Uint8Array;
}

/** `notOurs`: it is real, and not the machine, the key or the question it should be about. */
export class ProofTrouble extends Error {
  readonly kind: "unreadable" | "notSigned" | "outOfDate" | "notOurs";
  constructor(kind: ProofTrouble["kind"], what: string) {
    super(`${kind}: ${what}`);
    this.name = "ProofTrouble";
    this.kind = kind;
  }
}
const fail = (kind: ProofTrouble["kind"], what: string): never => { throw new ProofTrouble(kind, what); };

/** The machine's fingerprints, as the chip signed them. */
export interface Machine {
  readonly start: Uint8Array;
  readonly registers: readonly Uint8Array[];
  readonly config: Uint8Array;
  readonly report: Uint8Array;
}

/** Intel SGX Root CA. Everything hangs on this one key. The app never gives another one: only a test that plays Intel does. */
const rootKey = "0ba9c4c0c0c86193a3fe23d6b02cda10a8bbd4e88e48b4458561a36e705525f567918e2edc88e40d860bd0cc4ee26aacc988e505a953558c453f6b0904ae7394";
/** The public key of the key service NEAR's machines get their secrets from. Another copy of the same service would have another one. */
const keyServiceKey = "3059301306072a8648ce3d020106082a8648ce3d03010703420004394aaed2c745e6a457cb835f7f47423f57ff3ead71b92abff6bdc14d905b319f2e13961b42c50740dae4498d9c51dd7a2e227660c9e5c504083cda06b6c11682";

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const hexAt = (json: Said, path: string): Uint8Array | null => { const said = textAt(json, path); return said === null ? null : bytesOf(said); };
/** Little-endian, as Intel writes numbers. */
const numberIn = (bytes: Uint8Array, at: number, count: number): number => Array.from(bytes.subarray(at, at + count)).reverse().reduce((sum, one) => sum * 256 + one, 0);

// A model's report

/**
 * Checks the proof a model's machine gives of itself: that a real Intel chip sealed it, that nothing in it was changed, that it was made for our question just now, and that it runs what NEAR's own key
 * service hands its keys to. The rules are Intel's, as in Phala's dcap-qvl 0.7.5 (Apache-2.0). Gives the model's key, proven to live in the memory of one sealed machine that runs what is on
 * NEAR's list, for this very nonce.
 */
export async function modelKey(report: Json, model: string, nonce: Uint8Array, papers: IntelPapers, list: NearList, now: number, root = rootKey): Promise<Uint8Array> {
  const key = hexAt(report, "signing_public_key");
  if (textAt(report, "signing_algo") !== "ed25519" || textAt(report, "key_mode") !== "ephemeral" || key?.length !== 32 || textAt(report, "signing_address")?.toLowerCase() !== hexOf(key)) return fail("unreadable", "key");
  if (textAt(report, "model_name") !== model || textAt(report, "request_nonce")?.toLowerCase() !== hexOf(nonce)) fail("notOurs", "question");
  // Another kind of evidence in the same answer has rules of its own, and none of them are known here.
  const quote = hexAt(report, "intel_quote"), said = dig(report, "info.tcb_info"), configuration = textAt(typeof said === "string" ? tryParse(said) : said, "app_compose");
  if (dig(report, "dstack_attestation") !== undefined || quote === null) return fail("unreadable", "quote");
  if (configuration === null) return fail("unreadable", "configuration");

  const machine = await checkQuote(quote, papers, now, root);
  if (!isSame(machine.report, joined(binding(key, model), nonce))) fail("notOurs", "key");
  const name = startOf(machine, dig(report, "event_log"), configuration, list, now);
  checkPrograms(configuration, list, now);
  await checkFiles(dig(report, "compose_manager_attestation"), name, configuration, nonce, papers, list, now, root);
  return key;
}

/** What the chip signs for a key that one process made for itself and nobody else has (nearai/inference-proxy, docs/e2ee.md). */
export function binding(key: Uint8Array, model: string): Uint8Array {
  const name = utf8(model), length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, name.length);
  return sha256(joined(utf8("nearai-ephemeral-ed25519-model-key-v1\0"), key, length, name, [0]));
}

/** Everything from the machine's firmware up to its application: one of NEAR's systems, NEAR's application, and secrets from NEAR's key service. Returns the machine's own name. */
function startOf(machine: Machine, log: Said, configuration: string, list: NearList, now: number): string {
  const hash = sha256(utf8(configuration));
  if (!isSame(machine.config, joined([1], hash, new Uint8Array(15)))) fail("notOurs", "configuration");
  const events = replay(log, machine.registers[3]!);
  const event = (name: string): Uint8Array | null => { const found = events.filter((one) => one.name === name); return found.length === 1 ? found[0]!.payload : null; };
  const app = event("app-id"), compose = event("compose-hash"), name = event("instance-id"), service = event("mr-kms"), provider = event("key-provider"), said = provider ? tryParse(provider) : undefined;
  if (!app || hexOf(app) !== list.app || !compose || !isSame(compose, hash) || name?.length !== 20) return fail("notOurs", "application");
  if (!service || !list.keyServices.has(hexOf(service)) || textAt(said, "name") !== "kms" || textAt(said, "id") !== keyServiceKey) fail("notOurs", "key service");
  if (!list.hasSystem([machine.start, ...machine.registers.slice(0, 3)].map(hexOf), now)) fail("notOurs", "system");
  return hexOf(name);
}

/** A program by the hash of its image. The hash ends where a word ends, as Swift sees words: a letter of any writing after it would make it another word. */
export const image = re`(?:\$\{[a-z_][a-z0-9_]*:?-)?([a-z0-9][a-z0-9._:\/\-]*)@(sha256:[0-9a-f]{64})\b`;

/**
 * What `image` finds, in one pass. Tried at every place, it would read a long run of letters again from each of them. A match only begins at a `$`, or at the first letter of a run that can make a name:
 * from any later letter of the run the name ends at the same place, so the first one would have matched already.
 */
export function imagesIn(file: string): RegExpExecArray[] {
  const sticky = new RegExp(image.source, "uy"), found: RegExpExecArray[] = [];
  let at = 0, isFirst = true;
  while (at < file.length) {
    const sign = file[at]!, mayBegin = /[a-z0-9]/.test(sign);
    if (sign === "$" || (mayBegin && isFirst)) {
      sticky.lastIndex = at;
      const match = sticky.exec(file);
      if (match) {
        found.push(match);
        [at, isFirst] = [sticky.lastIndex, true];
        continue;
      }
    }
    if (mayBegin) isFirst = false;
    else if (!/[._:/-]/.test(sign)) isFirst = true;
    at += 1;
  }
  return found;
}

/** The programs it starts with are named by the hash of their image, each one, and every one is on the list. */
function checkPrograms(configuration: string, list: NearList, now: number): void {
  const file = textAt(tryParse(configuration), "docker_compose_file")?.toLowerCase();
  if (file === undefined) return fail("unreadable", "configuration");
  const images = imagesIn(file);
  if (images.length === 0 || images.length !== file.split("@sha256:").length - 1 || !images.every(([, name, hash]) => isListed(name!, hash!, list, now))) fail("notOurs", "programs");
}
const isListed = (name: string, hash: string, list: NearList, now: number): boolean => list.hasImage(name.replace(/^(?:index\.|registry-1\.)?docker\.io\/(?:library\/)?/, "").replace(/:[^/]*$/, ""), hash, now);

/**
 * The machine's own diary of every file it was told to start something from, the model servers too, signed by the same chip for the same question. What runs now has to be on NEAR's list.
 */
async function checkFiles(proof: Said, name: string, configuration: string, nonce: Uint8Array, papers: IntelPapers, list: NearList, now: number, root: string): Promise<void> {
  const quote = hexAt(proof, "quote"), diary = dig(proof, "actions");
  if (quote === null || !Array.isArray(diary)) return fail("unreadable", "files");
  const machine = await checkQuote(quote, papers, now, root);
  if (!isSame(machine.report, joined(sha256(utf8(stableText(diary))), nonce)) || startOf(machine, dig(proof, "event_log"), configuration, list, now) !== name) fail("notOurs", "diary");
  const last = new Map<string, Json>();
  for (const row of diary) {
    const action = textAt(row, "action");
    if (action === "compose_up" || action === "compose_down") last.set(textAt(row, "file") ?? fail("unreadable", "files"), row);
    else if (action === "compose_manager_started") {
      const image = textAt(row, "image") ?? "", at = image.indexOf("@");
      if (at < 0 || !isListed(image.slice(0, at), image.slice(at + 1), list, now)) fail("notOurs", "programs");
    }
  }
  const running = [...last].filter(([, row]) => textAt(row, "action") === "compose_up");
  if (running.length === 0 || !running.every(([path, row]) => list.hasFile(textAt(row, "file_sha256") ?? "", path, now))) fail("notOurs", "files");
}

/** Adds up the log of what the machine started. Only the true log comes to the number the chip signed. */
function replay(log: Said, register: Uint8Array): { name: string; payload: Uint8Array }[] {
  const all = typeof log === "string" ? tryParse(log) : log, events: { name: string; payload: Uint8Array }[] = [];
  if (!Array.isArray(all)) return fail("unreadable", "log");
  let sum: Uint8Array = new Uint8Array(48);
  for (const row of all) {
    if (countAt(row, "imr") !== 3) continue;
    const type = digitsAt(row, "event_type"), name = textAt(row, "event"), payload = bytesOf(textAt(row, "event_payload") ?? ""), said = textAt(row, "digest");
    if (type === null || type > 0xffff_ffffn || name === null || payload === null) return fail("unreadable", "log");
    const digest = sha384(joined(Uint8Array.from([0, 8, 16, 24], (shift) => Number((type >> BigInt(shift)) & 255n)), utf8(":"), utf8(name), utf8(":"), payload));
    if (said && said.toLowerCase() !== hexOf(digest)) fail("notOurs", "log");
    sum = sha384(joined(sum, digest));
    events.push({ name, payload });
  }
  return isSame(sum, register) ? events : fail("notOurs", "log");
}

// Intel's quote

class Reader {
  private rest: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.rest = bytes;
  }
  take(count: number): Uint8Array {
    if (count > this.rest.length) fail("unreadable", "quote");
    const taken = this.rest.subarray(0, count);
    this.rest = this.rest.subarray(count);
    return taken;
  }
  /** As many as the number in front of them says. */
  counted(size: number): Uint8Array {
    return this.take(numberIn(this.take(size), 0, size));
  }
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** Which of Intel's papers are about this chip, in hex. */
export function familyOf(quote: Uint8Array): string | null {
  // The chip's certificate travels as text at the end of the quote, and its name for the family is the same in every one.
  try {
    const leaf = quote.length > 1000 ? certificatesIn(text(quote.subarray(1000)))[0] : undefined, family = leaf && part(leaf, 4);
    return family?.length === 6 ? hexOf(family) : null;
  } catch {
    return null;
  }
}

/** Intel writes the chip's version into its certificate, each part behind a name of its own. */
function part(certificate: Uint8Array, ...tail: number[]): Uint8Array | null {
  const name = [0x06, 9 + tail.length, 0x2a, 0x86, 0x48, 0x86, 0xf8, 0x4d, 0x01, 0x0d, 0x01, ...tail];
  for (let at = certificate.indexOf(0x06); at >= 0; at = certificate.indexOf(0x06, at + 1)) {
    if (!name.every((one, index) => certificate[at + index] === one)) continue;
    const start = at + name.length + 2, length = certificate[start - 1] ?? 255;
    return length < 128 && start + length <= certificate.length ? certificate.slice(start, start + length) : null;
  }
  return null;
}

/** The parts of a quote, as Intel lays them out. Nothing in them is checked yet. */
function partsOf(quote: Uint8Array) {
  const read = new Reader(quote), header = read.take(48), body = read.take(584);
  // Version 4, an ECDSA key, a TDX machine, made by Intel's own quoting enclave.
  if (numberIn(header, 0, 2) !== 4 || numberIn(header, 2, 2) !== 2 || numberIn(header, 4, 4) !== 0x81 || hexOf(header.subarray(12, 28)) !== "939a7233f79c4ca9940a0db3957f0607") fail("unreadable", "quote header");
  const tail = new Reader(read.counted(4)), signature = tail.take(64), key = tail.take(64);
  if (numberIn(tail.take(2), 0, 2) !== 6) fail("unreadable", "certification");
  const proof = new Reader(tail.counted(4)), enclave = proof.take(384), enclaveSignature = proof.take(64), extra = proof.counted(2);
  if (numberIn(proof.take(2), 0, 2) !== 5) fail("unreadable", "certificates");
  return { header, body, signature, key, enclave, enclaveSignature, extra, certificates: text(proof.counted(4)) };
}

/**
 * The family, from a chip certificate that Intel's root vouches for. Papers are fetched and kept by it, so a family that no chip of Intel's has makes nothing happen: whoever hands over the proofs
 * could otherwise make them up by the thousand.
 */
export async function checkedFamily(quote: Uint8Array, now: number, root = rootKey): Promise<string | null> {
  try {
    const [leaf] = await chainOf(partsOf(quote).certificates, now, root), family = leaf && part(leaf.whole, 4);
    return family?.length === 6 ? hexOf(family) : null;
  } catch {
    return null;
  }
}

/** The quote with every signature from the chip's up to Intel's root, and the chip's version against Intel's list. */
export async function checkQuote(quote: Uint8Array, papers: IntelPapers, now: number, root = rootKey): Promise<Machine> {
  const { header, body, signature, key, enclave, enclaveSignature, extra, certificates } = partsOf(quote);
  const chain = await chainOf(certificates, now, root);
  await checkRevoked(chain, papers, now, root);

  if (!(await isSigned(enclaveSignature, enclave, chain[0]!.key))) fail("notSigned", "enclave");
  if (!isSame(enclave.subarray(320, 384), joined(sha256(joined(key, extra)), new Uint8Array(32)))) fail("notSigned", "key of the quote");
  if (!(await isSigned(signature, joined(header, body), { size: 32, raw: key }))) fail("notSigned", "quote");

  const statuses = [await enclaveStatus(enclave, papers, now, root), ...(await chipStatus(body, chain[0]!.whole, papers, now, root))];
  // Anything but the newest level has known holes. Intel gives everybody months to move before it says so.
  if (!statuses.every((one) => one === "UpToDate")) fail("outOfDate", statuses.join(", "));

  const attributes = Array.from(body.subarray(120, 128)).reduceRight((sum, one) => (sum << 8n) | BigInt(one), 0n), isOff = (from: number, to: number) => ((attributes >> BigInt(from)) & ((1n << BigInt(to - from + 1)) - 1n)) === 0n;
  // Nobody may look inside (debug, profiling) or move it elsewhere, and bits without a meaning stay off.
  const isClosed = isOff(0, 15) && isOff(17, 17) && isOff(23, 26) && isOff(29, 29) && isOff(32, 61) && !isOff(28, 28);
  if (!isClosed) fail("notOurs", "debug");
  return { start: body.slice(136, 184), registers: [328, 376, 424, 472].map((at) => body.slice(at, at + 48)), config: body.slice(184, 232), report: body.slice(520, 584) };
}

/** What Intel signed, if it did and it is still good. */
async function signed(paper: string, field: string, chain: string, now: number, root: string): Promise<Json> {
  const { facts, from, until } = await signedPaper(paper, field, chain, now, root);
  return from <= now && now <= until ? facts : fail("outOfDate", field);
}

/** What Intel signed, and for when, whether or not that time has come or gone. */
async function signedPaper(paper: string, field: string, chain: string, now: number, root: string): Promise<{ facts: Json; from: number; until: number }> {
  const head = `{"${field}":`, tail = ',"signature":"', end = paper.lastIndexOf(tail);
  if (!paper.startsWith(head) || end < 0) return fail("unreadable", field);
  const body = paper.slice(head.length, end), rest = paper.slice(end + tail.length), signature = bytesOf(rest.split('"', 1)[0]!);
  if (signature?.length !== 64 || !rest.includes('"')) return fail("unreadable", field);
  const [signer] = await chainOf(chain, now, root);
  if (signer!.name !== "Intel SGX TCB Signing" || !(await isSigned(signature, utf8(body), signer!.key))) fail("notSigned", field);
  const facts = parse(body), from = dateAt(facts, "issueDate"), until = dateAt(facts, "nextUpdate");
  if (from === null || until === null) return fail("unreadable", field);
  return { facts, from, until };
}

/** When Intel wrote each of its papers, and the number of its evaluation in the two that have one. */
export interface PaperDates {
  readonly tcb: number;
  readonly tcbNumber: number;
  readonly qe: number;
  readonly qeNumber: number;
  readonly pckCrl: number;
  readonly rootCrl: number;
}

/**
 * Checks papers as they come in, before anything keeps them: each one signed by Intel, and the chip's own about this family. Not whether they are still good: that is decided where they are used, and
 * by how old they are (`Papers`). Here only because they now come through Ryme's server, which could hand back any paper Intel ever signed.
 */
export async function datesOf(papers: IntelPapers, family: string, now: number, root = rootKey): Promise<PaperDates> {
  const [tcb, qe, [issuer]] = await Promise.all([signedPaper(papers.tcb, "tcbInfo", papers.tcbChain, now, root), signedPaper(papers.qe, "enclaveIdentity", papers.qeChain, now, root), chainOf(papers.pckCrlChain, now, root)]);
  const tcbNumber = countAt(tcb.facts, "tcbEvaluationDataNumber"), qeNumber = countAt(qe.facts, "tcbEvaluationDataNumber");
  if (textAt(tcb.facts, "id") !== "TDX" || textAt(tcb.facts, "fmspc")?.toLowerCase() !== family || textAt(qe.facts, "id") !== "TD_QE") fail("notSigned", "papers");
  if (tcbNumber === null || qeNumber === null) return fail("unreadable", "papers");
  const [pck, top] = await Promise.all([revocations(papers.pckCrl, issuer!.key), revocations(papers.rootCrl, { size: 32, raw: bytesOf(root) ?? new Uint8Array() })]);
  return { tcb: tcb.from, tcbNumber, qe: qe.from, qeNumber, pckCrl: pck.from, rootCrl: top.from };
}

/** Whether the bits that count are the ones that are wanted. */
const fits = (value: Uint8Array, wanted: Uint8Array | null, mask: Uint8Array | null): boolean => wanted?.length === value.length && mask?.length === value.length && value.every((one, index) => (one & mask[index]!) === (wanted[index]! & mask[index]!));

async function enclaveStatus(enclave: Uint8Array, papers: IntelPapers, now: number, root: string): Promise<string> {
  const facts = await signed(papers.qe, "enclaveIdentity", papers.qeChain, now, root);
  const isIntels = textAt(facts, "id") === "TD_QE" && countAt(facts, "version") === 2 && textAt(facts, "mrsigner")?.toLowerCase() === hexOf(enclave.subarray(128, 160)) && countAt(facts, "isvprodid") === numberIn(enclave, 256, 2);
  if (!isIntels || !fits(enclave.slice(16, 20).reverse(), hexAt(facts, "miscselect"), hexAt(facts, "miscselectMask")) || !fits(enclave.subarray(48, 64), hexAt(facts, "attributes"), hexAt(facts, "attributesMask"))) fail("notOurs", "quoting enclave");
  return levelOf(facts, numberIn(enclave, 258, 2)) ?? fail("outOfDate", "quoting enclave");
}
/** The status of the first level that this version reaches. The newest stands first. */
const levelOf = (json: Said, version: number): string | null => textAt(rows(json, "tcbLevels").find((level) => version >= (countAt(level, "tcb.isvsvn") ?? Infinity)), "tcbStatus");

async function chipStatus(body: Uint8Array, leaf: Uint8Array, papers: IntelPapers, now: number, root: string): Promise<string[]> {
  const facts = await signed(papers.tcb, "tcbInfo", papers.tcbChain, now, root), family = part(leaf, 4), chip = part(leaf, 2, 18), service = part(leaf, 2, 17)?.reduce((sum, one) => sum * 256 + one, 0);
  if (family?.length !== 6 || chip?.length !== 16 || service === undefined) return fail("unreadable", "chip");
  if (textAt(facts, "id") !== "TDX" || (countAt(facts, "version") ?? 0) < 3 || textAt(facts, "fmspc")?.toLowerCase() !== hexOf(family)) fail("notOurs", "chip");
  const module = body.subarray(0, 16), major = module[1]!;
  const reaches = (have: Uint8Array, level: Json, path: string, start: number) => {
    const needs = rows(level, path).map((one) => countAt(one, "svn"));
    return needs.length === 16 && needs.every((need, index) => need !== null && (index < start || have[index]! >= need));
  };
  const level = rows(facts, "tcbLevels").find((one) => service >= (countAt(one, "tcb.pcesvn") ?? Infinity) && reaches(chip, one, "tcb.sgxtcbcomponents", 0) && reaches(module, one, "tcb.tdxtcbcomponents", major > 0 ? 2 : 0));
  const statuses = [textAt(level, "tcbStatus") ?? fail("outOfDate", "chip")];

  // The module that runs the machine, by who made it and how new it is.
  let identity = dig(facts, "tdxModule");
  if (major > 0) {
    const name = `TDX_${major.toString(16).toUpperCase().padStart(2, "0")}`;
    identity = rows(facts, "tdxModuleIdentities").find((one) => textAt(one, "id")?.toUpperCase() === name);
    statuses.push(levelOf(identity, module[0]!) ?? fail("outOfDate", "module"));
  }
  const wanted = hexAt(identity, "attributes"), mask = hexAt(identity, "attributesMask"), own = body.subarray(112, 120);
  const isIntels = textAt(identity, "mrsigner")?.toLowerCase() === hexOf(body.subarray(64, 112)) && wanted?.length === 8 && mask?.length === 8 && own.every((one, index) => (one & mask[index]!) === wanted[index] && (one & ~mask[index]!) === 0);
  return isIntels ? statuses : fail("notOurs", "module");
}

// Certificates

interface Certificate {
  readonly whole: Uint8Array;
  readonly key: Key;
  /** The common name in its subject. */
  readonly name: string;
  readonly serial: string;
}

const ecdsa256 = "06082a8648ce3d040302", withoutZeros = (number: Uint8Array): string => hexOf(number).replace(/^(?:00)+/, "");

/**
 * A chain that ends at Intel's root, the only one that is trusted: each certificate signed by the next, in its time, and each but the first allowed to sign others (RFC 5280, the parts that Intel uses).
 * A rule this code doesn't know, and that the certificate calls critical, is a no.
 */
async function chainOf(pem: string, now: number, trusted: string): Promise<Certificate[]> {
  const all = certificatesIn(pem).map((whole) => {
    const outer = new Der(whole), parts = new Der(outer.next(0x30).body), body = parts.next(0x30), algorithm = hexOf(parts.next(0x30).body), bits = parts.next(0x03).body, fields = new Der(body.body);
    const version = hexOf(fields.next(0xa0).body), serial = withoutZeros(fields.next(0x02).body), inner = hexOf(fields.next(0x30).body), issuer = fields.next(0x30).whole, life = new Der(fields.next(0x30).body), from = timeOf(life.next()), until = timeOf(life.next());
    const subject = fields.next(0x30), key = keyIn(fields.next(0x30).whole), extensions = extensionsIn(fields.next(0xa3).body);
    // Nothing after any part, not even after the certificate, where nobody's signature would notice it. A certificate is about somebody.
    const isWhole = outer.tag === undefined && parts.tag === undefined && fields.tag === undefined && life.tag === undefined && subject.body.length > 0;
    if (version !== "020102" || algorithm !== ecdsa256 || inner !== ecdsa256 || bits[0] !== 0 || key.size !== 32 || !isWhole) return fail("unreadable", "certificates");
    return { whole, body: body.whole, signature: halves(bits.subarray(1), 32), serial, issuer, subject: subject.whole, from, until, key, extensions };
  });
  const root = all.at(-1);
  if (all.length < 2 || all.length > 4 || !root || hexOf(root.key.raw) !== trusted) return fail("notSigned", "root");
  for (const [index, one] of all.entries()) {
    const above = all[index + 1] ?? root;
    if (now < one.from || now > one.until || !isSame(one.issuer, above.subject) || !(await isSigned(one.signature, one.body, above.key))) fail("notSigned", "certificates");
    if ([...one.extensions].some(([name, { isCritical }]) => isCritical && name !== "551d13" && name !== "551d0f")) fail("notSigned", "certificates");
    if (index > 0 && !maySign(one.extensions, index - 1)) fail("notSigned", "certificates");
  }
  return all.map(({ whole, key, subject, serial }) => ({ whole, key, name: commonName(subject), serial }));
}

/** Whether it may sign other certificates, with so many more below those. */
function maySign(extensions: ReturnType<typeof extensionsIn>, below: number): boolean {
  const basic = extensions.get("551d13"), use = extensions.get("551d0f");
  if (!basic || !use) return false;
  const fields = new Der(new Der(basic.value).next(0x30).body), isAuthority = fields.tag === 0x01 && fields.next().body[0] === 0xff, most = fields.tag === 0x02 ? numberIn(fields.next().body.slice().reverse(), 0, 1) : Infinity;
  // The sixth bit: signing certificates.
  return isAuthority && below <= most && ((new Der(use.value).next(0x03).body[1] ?? 0) & 0x04) !== 0;
}

function commonName(subject: Uint8Array): string {
  const sets = new Der(new Der(subject).next(0x30).body);
  while (sets.tag !== undefined) {
    const pair = new Der(new Der(sets.next(0x31).body).next(0x30).body);
    if (hexOf(pair.next(0x06).body) === "550403") return text(pair.next().body);
  }
  return "";
}

/** Neither the chip's certificate nor the one that signed it has been taken back. */
async function checkRevoked(chain: readonly Certificate[], papers: IntelPapers, now: number, trusted: string): Promise<void> {
  const [leaf, middle, root] = chain;
  if (chain.length !== 3 || !leaf || !middle || !root) return fail("unreadable", "certificates");
  // Intel keeps a list for each of its two issuers. One for the other would say nothing about this chip.
  const [issuer] = await chainOf(papers.pckCrlChain, now, trusted);
  if (!isSame(issuer!.key.raw, middle.key.raw)) fail("notOurs", "revocation list");
  for (const [list, key, { serial }] of [[papers.rootCrl, root.key, middle], [papers.pckCrl, middle.key, leaf]] as const) if ((await takenBack(list, key, now)).has(serial)) fail("notSigned", "certificate taken back");
}

/** The numbers of the certificates somebody took back. */
async function takenBack(der: Uint8Array, key: Key, now: number): Promise<ReadonlySet<string>> {
  const { serials, from, until } = await revocations(der, key);
  return now < from || now > until ? fail("outOfDate", "revocation list") : serials;
}

/** A list of certificates taken back, if this key signed it, and for when. */
async function revocations(der: Uint8Array, key: Key): Promise<{ serials: ReadonlySet<string>; from: number; until: number }> {
  const list = new Der(new Der(der).next(0x30).body), signed = list.next(0x30), serials = new Set<string>();
  list.next(0x30);
  // One byte of unused bits, then the signature in DER.
  if (!(await isSigned(halves(list.next(0x03).body.subarray(1), 32), signed.whole, key))) fail("notSigned", "revocation list");
  const fields = new Der(signed.body);
  if (fields.tag === 0x02) fields.next(0x02);
  fields.next(0x30);
  fields.next(0x30);
  const from = timeOf(fields.next()), until = timeOf(fields.next());
  if (fields.tag === 0x30) {
    const entries = new Der(fields.next(0x30).body);
    while (entries.tag !== undefined) serials.add(withoutZeros(new Der(entries.next(0x30).body).next(0x02).body));
  }
  return { serials, from, until };
}
