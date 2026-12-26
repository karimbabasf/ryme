import { sha256, sha384 } from "@noble/hashes/sha2.js";
import { type Json, parse, stableText } from "../../src/engine/json";
import { hexOf } from "../../src/agent/sealed/der";
import { binding, type IntelPapers } from "../../src/agent/sealed/hardware-proof";
import { NearList } from "../../src/agent/sealed/near-list";
import { joined } from "../../src/agent/sealed/wire";
import { authority, type Bytes, certificate, extension, fromHex, newPair, noAuthority, octets, oid, type Pair, pem, revocationList, row, signed, type Taken, uses, utf8, whole, type Wish } from "./der-writer";

/**
 * Intel and NEAR, played with keys of our own: a root, the two who sign for it, one chip, the papers about it, and a machine that proves itself with all of that. Every signature in here is real, so a
 * test can make one thing wrong and leave everything else right. Only a verifier that was told to trust this very root believes any of it.
 */
export const now = Date.parse("2026-12-20T10:00:00Z"), family = "b0c06f000000";
export const names = { root: "Intel SGX Root CA", platform: "Intel SGX PCK Platform CA", signer: "Intel SGX TCB Signing", chip: "Intel SGX PCK Certificate" };

/** Numbers from the small end, as Intel writes them. */
export const little = (value: number, count: number): Uint8Array => Uint8Array.from({ length: count }, (_, index) => Math.floor(value / 256 ** index) & 0xff);
/** The same bytes with others in some places. */
export function put(bytes: Uint8Array, ...changes: readonly (readonly [at: number, value: Bytes])[]): Uint8Array {
  const out = bytes.slice();
  for (const [at, value] of changes) out.set(value, at);
  return out;
}
/** Changes a copy of anything that is made of plain objects. */
export function changed<T>(value: T, change: (copy: T) => void): T {
  const copy = structuredClone(value);
  change(copy);
  return copy;
}
/** As the app reads it: numbers keep the way they were written. */
export const asJson = (value: unknown): Json => parse(JSON.stringify(value));

// What Intel says

const seamSigner = "00".repeat(48), enclaveSigner = "dc9e2a7c6f948f17474e34a7fc43ed030f7c1563f1babddf6340c82e0e54a8c5";
const parts = (...svns: number[]) => Array.from({ length: 16 }, (_, index) => ({ svn: svns[index] ?? 0 }));
const closed = { mrsigner: seamSigner, attributes: "0000000000000000", attributesMask: "FFFFFFFFFFFFFFFF" };
/** Three levels, the newest first, for a chip of which every part has the number 3. */
export const tcbFacts = {
  id: "TDX", version: 3, issueDate: "2026-12-19T00:00:00Z", nextUpdate: "2027-01-09T00:00:00Z", fmspc: family, pceId: "0000", tcbType: 0, tcbEvaluationDataNumber: 20, tdxModule: closed,
  tdxModuleIdentities: [
    { id: "TDX_03", ...closed, tcbLevels: [{ tcb: { isvsvn: 9 }, tcbStatus: "UpToDate" }] },
    { id: "TDX_01", ...closed, tcbLevels: [{ tcb: { isvsvn: 11 }, tcbStatus: "UpToDate" }, { tcb: { isvsvn: 6 }, tcbStatus: "OutOfDate" }] },
  ],
  tcbLevels: [
    { tcb: { sgxtcbcomponents: parts(3, 3, 2, 2, 3, 1, 0, 3), pcesvn: 13, tdxtcbcomponents: parts(5, 0, 4) }, tcbStatus: "UpToDate" },
    { tcb: { sgxtcbcomponents: parts(2, 2, 2, 2, 2, 1, 0, 2), pcesvn: 11, tdxtcbcomponents: parts(5, 0, 3) }, tcbStatus: "OutOfDate" },
    { tcb: { sgxtcbcomponents: parts(1, 1), pcesvn: 5, tdxtcbcomponents: parts(3) }, tcbStatus: "Revoked" },
  ],
};
export const enclaveFacts = {
  id: "TD_QE", version: 2, issueDate: "2026-12-19T00:00:00Z", nextUpdate: "2027-01-09T00:00:00Z", tcbEvaluationDataNumber: 20, miscselect: "00000000", miscselectMask: "FFFFFFFF", attributes: "11000000000000000000000000000000",
  attributesMask: "FBFFFFFFFFFFFFFF0000000000000000", mrsigner: enclaveSigner, isvprodid: 2, tcbLevels: [{ tcb: { isvsvn: 4 }, tcbStatus: "UpToDate" }, { tcb: { isvsvn: 2 }, tcbStatus: "OutOfDate" }],
};

/** What Intel writes into a chip's certificate, each part behind its name. */
const about = (tail: string, value: Uint8Array): Uint8Array => row(oid(`2a864886f84d010d01${tail}`), value);
export const chipFacts = ({ fmspc = family, versions = Array<number>(16).fill(3), service = 13 }: { fmspc?: string; versions?: Bytes; service?: number } = {}): Uint8Array =>
  extension("2a864886f84d010d01", row(
    about("01", octets(new Uint8Array(16).fill(0xab))),
    about("02", row(...Array.from(versions, (one, index) => about(`02${hexOf(Uint8Array.of(index + 1))}`, whole([one]))), about("0211", whole([service])), about("0212", octets(versions)))),
    about("03", octets([0, 0])), about("04", octets(fromHex(fmspc))), about("05", Uint8Array.of(0x0a, 1, 1)),
  ));

type Change = Partial<Wish>;
export interface QuoteParts {
  readonly header: Uint8Array;
  readonly body: Uint8Array;
  readonly enclave: Uint8Array;
  readonly extra: Uint8Array;
  readonly chain: string;
  /** What the enclave's report says about the key of the quote. */
  readonly bound: Uint8Array;
  readonly quoteKey: Pair;
  /** Who signs the quote, when not the key in it. */
  readonly signer: Pair;
  /** Who signs the enclave's report. */
  readonly chipKey: Pair;
  readonly kinds: readonly [outer: number, inner: number];
}

export class PretendIntel {
  readonly keys: Readonly<Record<"root" | "platform" | "signer" | "chip" | "quote", Pair>>;
  /** Each usual certificate is made once, so the same root is the same bytes everywhere, as a verifier that holds the root itself wants it. */
  private readonly usual = new Map<string, Promise<Uint8Array>>();
  private constructor(keys: PretendIntel["keys"]) {
    this.keys = keys;
  }
  private once(name: string, change: Change, make: () => Promise<Uint8Array>): Promise<Uint8Array> {
    if (Object.keys(change).length > 0) return make();
    const made = this.usual.get(name) ?? make();
    this.usual.set(name, made);
    return made;
  }
  static async start(): Promise<PretendIntel> {
    const [root, platform, signer, chip, quote] = await Promise.all(Array.from({ length: 5 }, () => newPair())) as [Pair, Pair, Pair, Pair, Pair];
    return new PretendIntel({ root, platform, signer, chip, quote });
  }
  /** Its root, in the form the verifier is given one. */
  get trusted(): string {
    return hexOf(this.keys.root.raw);
  }

  // Its certificates, each to be made with something changed

  rootPaper(change: Change = {}): Promise<Uint8Array> {
    const { root } = this.keys;
    return this.once("root", change, () => certificate({ subject: names.root, of: root, issuer: names.root, by: root, serial: [0x22, 0x65], until: "2049-12-31T23:59:59Z", extensions: [uses(0x06), authority(1)], ...change }));
  }
  platformPaper(change: Change = {}): Promise<Uint8Array> {
    return this.once("platform", change, () => certificate({ subject: names.platform, of: this.keys.platform, issuer: names.root, by: this.keys.root, serial: [0x95, 0x6f], extensions: [uses(0x06), authority(0)], ...change }));
  }
  signerPaper(change: Change = {}): Promise<Uint8Array> {
    return this.once("signer", change, () => certificate({ subject: names.signer, of: this.keys.signer, issuer: names.root, by: this.keys.root, serial: [0x7e, 0x38], extensions: [uses(0xc0), noAuthority], ...change }));
  }
  chipPaper(change: Change = {}, facts?: Uint8Array): Promise<Uint8Array> {
    const make = () => certificate({ subject: names.chip, of: this.keys.chip, issuer: names.platform, by: this.keys.platform, serial: [0xef, 0xae], extensions: [uses(0xc0), noAuthority, facts ?? chipFacts()], ...change });
    return facts === undefined ? this.once("chip", change, make) : make();
  }
  /** The chip's own chain, as it travels in every quote. */
  async chain(change: { chip?: Change; platform?: Change; root?: Change } = {}): Promise<string> {
    return pem(await this.chipPaper(change.chip), await this.platformPaper(change.platform), await this.rootPaper(change.root));
  }

  // Its papers

  /** Something it says, signed by whoever signs such things, or by somebody else. */
  async says(field: "tcbInfo" | "enclaveIdentity", facts: unknown, by = this.keys.signer): Promise<string> {
    const body = JSON.stringify(facts);
    return `{"${field}":${body},"signature":"${hexOf(await signed(by, utf8(body)))}"}`;
  }
  tookBack(from: "root" | "platform", change: Partial<Taken> = {}): Promise<Uint8Array> {
    return revocationList({ issuer: names[from], by: this.keys[from], ...change });
  }
  async papers(change: Partial<IntelPapers> = {}): Promise<IntelPapers> {
    const root = await this.rootPaper(), signers = pem(await this.signerPaper(), root);
    return {
      tcb: await this.says("tcbInfo", tcbFacts), tcbChain: signers, qe: await this.says("enclaveIdentity", enclaveFacts), qeChain: signers,
      pckCrl: await this.tookBack("platform", { serials: [[0x6f, 0xc3]] }), pckCrlChain: pem(await this.platformPaper(), root), rootCrl: await this.tookBack("root"), ...change,
    };
  }

  // Its quotes

  async quote(change: Partial<QuoteParts> = {}): Promise<Uint8Array> {
    const quoteKey = change.quoteKey ?? this.keys.quote, extra = change.extra ?? new Uint8Array(32).fill(7), header = change.header ?? usualHeader, body = change.body ?? usualBody, chain = utf8(change.chain ?? (await this.chain()));
    const enclave = put(change.enclave ?? usualEnclave, [320, change.bound ?? joined(sha256(joined(quoteKey.raw, extra)), new Uint8Array(32))]), [outer, inner] = change.kinds ?? [6, 5];
    const proof = joined(enclave, await signed(change.chipKey ?? this.keys.chip, enclave), little(extra.length, 2), extra, little(inner, 2), little(chain.length, 4), chain);
    const tail = joined(await signed(change.signer ?? quoteKey, joined(header, body)), quoteKey.raw, little(outer, 2), little(proof.length, 4), proof);
    return joined(header, body, little(tail.length, 4), tail);
  }
}

/** Version 4, an ECDSA key, a TDX machine, and Intel's name. */
export const usualHeader = joined([4, 0, 2, 0, 0x81, 0, 0, 0, 0, 0, 0, 0], fromHex("939a7233f79c4ca9940a0db3957f0607"), new Uint8Array(20).fill(9));
/** The enclave that signs quotes, at version 6. */
export const usualEnclave = put(new Uint8Array(384), [0, new Uint8Array(16).fill(3)], [48, [0x15, 0, 0, 0, 0, 0, 0, 0, 0xe7]], [64, new Uint8Array(32).fill(5)], [128, fromHex(enclaveSigner)], [256, little(2, 2)], [258, little(6, 2)]);
const print = (name: string): Uint8Array => sha384(utf8(name));
/** A module of version 1.11, nobody may look inside, and a fingerprint of its own in every place for one. */
export const usualBody = put(new Uint8Array(584), [0, [11, 1, 4]], [16, print("module")], [120, [0, 0, 0, 0x10]], [128, [0xe7, 2, 6]], [136, print("start")], [184, print("configuration")], [328, joined(...["0", "1", "2", "3"].map(print))], [520, new Uint8Array(64).fill(1)]);

// A machine of NEAR's

/** The key service NEAR's machines get their secrets from, as a real machine names it. The app has its public key built in. */
const service = { name: "kms", id: "3059301306072a8648ce3d020106082a8648ce3d03010703420004394aaed2c745e6a457cb835f7f47423f57ff3ead71b92abff6bdc14d905b319f2e13961b42c50740dae4498d9c51dd7a2e227660c9e5c504083cda06b6c11682" };
export const boot = "nearaidev/compose-manager", bootHash = "ab".repeat(32), helperHash = "cd".repeat(32), fileHash = "ef".repeat(32), filePath = "prod/model.yaml";
const day = "2026-12-11T20:39:17Z";
/** NEAR's list, for this one machine. */
export const listFacts = {
  schema_version: 1, environment: "prod", published_at: "2026-12-19T18:00:00Z", keys: { app_ids: { inference: "2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b" }, accepted_mr_kms: ["22".repeat(32)] } as Record<string, unknown>,
  os_images: { system: { kind: "inference", valid_from: day, shapes: [{ mrtd: hexOf(print("start")), rtmr0: hexOf(print("0")), rtmr1: hexOf(print("1")), rtmr2: hexOf(print("2")) }] } } as Record<string, unknown>,
  images: { [boot]: { [`sha256:${bootHash}`]: { valid_from: day } }, "certbot/dns-cloudflare": { [`sha256:${helperHash}`]: { valid_from: day } } } as Record<string, unknown>,
  compose_files: { [fileHash]: { path: filePath, valid_from: day } } as Record<string, unknown>,
};
export const listOf = (facts: unknown = listFacts): NearList => new NearList(asJson(facts));

export interface Event {
  readonly imr: number;
  readonly event_type: number;
  readonly event: string;
  readonly event_payload: string;
  readonly digest?: string;
}
const type = 134217729;
export const event = (name: string, payload: Uint8Array): Event => ({ imr: 3, event_type: type, event: name, event_payload: hexOf(payload), digest: "" });
/** What the chip's fourth register holds after all of these. */
export const sumOf = (events: readonly Event[]): Uint8Array =>
  events.filter((one) => one.imr === 3).reduce<Uint8Array>((sum, one) => sha384(joined(sum, sha384(joined(little(one.event_type, 4), utf8(`:${one.event}:`), fromHex(one.event_payload))))), new Uint8Array(48));

export const usualFile = `services:\n  manager:\n    image: ${boot}@sha256:${bootHash}\n  certbot:\n    image: docker.io/certbot/dns-cloudflare:v3@sha256:${helperHash}\n`;
export const configurationOf = (file: string): string => JSON.stringify({ manifest_version: 2, name: "inference", docker_compose_file: file });
/** What it was told to start, in order. The first of these is over. */
export const usualDiary: readonly Record<string, unknown>[] = [
  { action: "compose_up", file: "prod/old.yaml", file_sha256: "00".repeat(32) }, { action: "compose_down", file: "prod/old.yaml" }, { action: "compose_manager_started", image: `${boot}@sha256:${bootHash}` }, { action: "compose_up", file: filePath, file_sha256: fileHash },
];

export interface MachineParts {
  readonly model: string;
  readonly key: Uint8Array;
  readonly nonce: Uint8Array;
  readonly configuration: string;
  readonly diary: readonly unknown[];
  /** Changes the events on their way into the chip. */
  readonly events: (events: readonly Event[]) => readonly Event[];
  /** The same for the second quote alone, the one about the diary. */
  readonly diaryEvents: (events: readonly Event[]) => readonly Event[];
  /** Changes what the chip signs, for the first quote and for the one about the diary. */
  readonly body: (body: Uint8Array) => Uint8Array;
  readonly diaryBody: (body: Uint8Array) => Uint8Array;
  /** Changes the whole answer after everything is signed. */
  readonly report: (report: Record<string, any>) => void;
}
export const usualNonce = new Uint8Array(32).fill(0x5a), usualKey = fromHex("d759793bbc13a2819a827c76adb6fba8a49aee007f49f2d0992d99b825ad2c48"), usualModel = "z-ai/glm-5.3-flash";

/** The whole proof of one machine, right in every part but for what was asked to be wrong. */
export async function machineOf(intel: PretendIntel, change: Partial<MachineParts> = {}): Promise<Json> {
  const { model = usualModel, key = usualKey, nonce = usualNonce, configuration = configurationOf(usualFile), diary = usualDiary, events = (all) => all, diaryEvents = (all) => all, body = (all) => all, diaryBody = (all) => all } = change;
  const hash = sha256(utf8(configuration)), log: readonly Event[] = events([
    { imr: 0, event_type: 2147483659, event: "", event_payload: "", digest: "00" }, event("system-preparing", new Uint8Array()), event("app-id", fromHex(listFacts.keys.app_ids ? "2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b" : "")),
    event("compose-hash", hash), event("instance-id", new Uint8Array(20).fill(0x19)), event("mr-kms", fromHex("22".repeat(32))), event("key-provider", utf8(JSON.stringify(service))), event("system-ready", new Uint8Array()),
  ]), second = diaryEvents(log), chain = await intel.chain();
  const machine = put(usualBody, [184, joined([1], hash, new Uint8Array(15))]), quote = (all: readonly Event[], report: Uint8Array, bend: (body: Uint8Array) => Uint8Array) => intel.quote({ chain, body: bend(put(machine, [472, sumOf(all)], [520, report])) });
  const report: Record<string, any> = {
    model_name: model, signing_address: hexOf(key), signing_algo: "ed25519", signing_public_key: hexOf(key), key_mode: "ephemeral", request_nonce: hexOf(nonce), intel_quote: hexOf(await quote(log, joined(binding(key, model), nonce), body)),
    event_log: log, info: { instance_id: "19".repeat(20), tcb_info: { app_compose: configuration } },
    compose_manager_attestation: { actions: diary, nonce: hexOf(nonce), quote: hexOf(await quote(second, joined(sha256(utf8(stableText(asJson(diary)))), nonce), diaryBody)), event_log: JSON.stringify(second) },
  };
  // A copy, so a test that changes it changes nothing for the next one.
  const copy = structuredClone(report);
  change.report?.(copy);
  return asJson(copy);
}
