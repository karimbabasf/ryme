import { sha256 } from "@noble/hashes/sha2.js";
import { base64 } from "@scure/base";
import { isObject, type Json, parse, text } from "../../engine/json";
import { dateAt, dig, rows, type Said, textAt } from "../chains/json";
import { certificatesIn, countAt, Der, digitsAt, halves, hexOf, isSame, isSigned, type Key, keyIn, timeOf, Unsound } from "./der";
import { joined } from "./wire";

/**
 * NEAR's public list of what its machines may run (github.com/nearai/golden-measurements): the system images, the model files and the key services. The workflow that publishes it signs it through
 * Sigstore, and the signature goes into a public log. This phone checks all of that by itself, so something new at NEAR needs no new app, and nobody has to take Ryme's word for what is on the list.
 */
export class NearList {
  /** Never goes back from one list to the next. */
  readonly published: number;
  /** The name of NEAR's application for models, and the key services that may give it its keys. */
  readonly app: string;
  readonly keyServices: ReadonlySet<string>;
  private readonly facts: Json;

  /** What a list says, once it is known to be NEAR's. Tests use it by itself for the words of a list, which nobody but NEAR can sign. */
  constructor(facts: Json) {
    const published = dateAt(facts, "published_at"), app = textAt(facts, "keys.app_ids.inference"), services = rows(facts, "keys.accepted_mr_kms").flatMap((one) => text(one) ?? []);
    if (countAt(facts, "schema_version") !== 1 || textAt(facts, "environment") !== "prod" || published === null || app === null || services.length === 0) throw new Unsound("list");
    [this.facts, this.published, this.app, this.keyServices] = [facts, published, app, new Set(services)];
  }

  static async signed(list: Uint8Array, signature: Uint8Array, trusted = sigstore): Promise<NearList> {
    await check(list, signature, trusted);
    return new NearList(parse(list));
  }

  // What is on it

  /** Whether a machine for models may have started like this. `registers` are its four start-up fingerprints, in hex. */
  hasSystem(registers: readonly string[], now: number): boolean {
    const systems = dig(this.facts, "os_images");
    return Object.values(isObject(systems) ? systems : {}).some((system: Json) =>
      textAt(system, "kind") === "inference" && counts(system, now)
      && rows(system, "shapes").some((shape) => ["mrtd", "rtmr0", "rtmr1", "rtmr2"].every((name, index) => textAt(shape, name) === registers[index]) && (dig(shape, "valid_from") === undefined || counts(shape, now))));
  }

  /** Whether this is a file NEAR starts its models from, by the hash of its bytes. */
  hasFile(hash: string, path: string, now: number): boolean {
    const file = inside(inside(this.facts, "compose_files"), hash);
    return textAt(file, "path") === path && counts(file, now);
  }

  /** Whether NEAR lets a program run, by its name and the hash of its image. */
  hasImage(name: string, hash: string, now: number): boolean {
    return counts(inside(inside(inside(this.facts, "images"), name), hash), now);
  }
}

/** One step by a name that can have points in it. */
const inside = (json: Said, name: string): Said => (isObject(json) && Object.hasOwn(json, name) ? json[name] : undefined);

/** New entries count four hours after they are published, and one that was taken back says since when. */
function counts(entry: Said, now: number): boolean {
  const from = dateAt(entry, "valid_from"), end = dateAt(entry, "revoked_at");
  return from !== null && from <= now && (dig(entry, "revoked_at") === undefined || (end !== null && now < end));
}

// Who signed it

/** The one workflow on NEAR's main branch that may, and who vouches for it being that one. */
const signer = "https://github.com/nearai/golden-measurements/.github/workflows/publish.yml@refs/heads/main", voucher = "https://token.actions.githubusercontent.com";
/** Two keys as a certificate has them: the log, and the authority that makes a certificate for each run. */
export interface Sigstore {
  readonly log: Uint8Array;
  readonly authority: Uint8Array;
}
/** Sigstore's own, from its trusted root (sigstore/root-signing). The app never gives others: only a test that plays Sigstore does. */
const sigstore: Sigstore = {
  log: base64.decode("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2G2Y+2tabdTV5BcGiBIx0a9fAFwrkBbmLSGtks4L3qX6yYY0zufBnhC8Ur/iy55GhWP/9A/bY2LhC30M9+RYtw=="),
  authority: base64.decode("MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAE8RVS/ysH+NOvuDZyPIZtilgUF9NlarYpAd9HP1vBBH1U5CV77LSS7s0ZiH4nE7Hv7ptS6LvvR/STk798LVgMzLlJ4HeIfF3tHSaexLcYpSASr1kS0N/RgBJz/9jWCiXn"),
};

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const unsound = (what: string): never => { throw new Unsound(what); };
function bytesAt(json: Said, path: string): Uint8Array {
  try {
    return base64.decode(textAt(json, path) ?? "-");
  } catch {
    return unsound(path);
  }
}

/** As `cosign verify-blob` does it: the log saw this signature at a time when the certificate was good, and the certificate belongs to NEAR. */
async function check(list: Uint8Array, signature: Uint8Array, { log, authority }: Sigstore): Promise<void> {
  const bundle = parse(signature), entry = rows(bundle, "verificationMaterial.tlogEntries")[0], body = textAt(entry, "canonicalizedBody"), time = digitsAt(entry, "integratedTime"), index = digitsAt(entry, "logIndex");
  if (body === null || time === null || index === null) return unsound("bundle");
  const stamp = bytesAt(entry, "inclusionPromise.signedEntryTimestamp"), certificate = bytesAt(bundle, "verificationMaterial.certificate.rawBytes"), mark = bytesAt(bundle, "messageSignature.signature");
  const seen = `{"body":"${body}","integratedTime":${time},"logID":"${hexOf(sha256(log))}","logIndex":${index}}`;
  if (!(await isSigned(halves(stamp, 32), utf8(seen), keyIn(log)))) unsound("log");

  const row = parse(bytesAt(entry, "canonicalizedBody")), [own, ...others] = certificatesIn(new TextDecoder().decode(bytesAt(row, "spec.signature.publicKey.content")));
  const isOurs = textAt(row, "kind") === "hashedrekord" && textAt(row, "spec.data.hash.algorithm") === "sha256" && textAt(row, "spec.data.hash.value") === hexOf(sha256(list)) && isSame(bytesAt(row, "spec.signature.content"), mark);
  if (!isOurs || !own || others.length > 0 || !isSame(own, certificate)) unsound("entry");

  const run = await readRun(certificate, authority), at = Number(time) * 1000;
  if (at < run.from || at > run.until) unsound("time");
  if (!(await isSigned(halves(mark, 32), list, run.key))) unsound("list");
}

/** The certificate of one run of a workflow. It lives ten minutes, and its name is the workflow's. */
export async function readRun(certificate: Uint8Array, authority = sigstore.authority): Promise<{ key: Key; from: number; until: number }> {
  const parts = new Der(new Der(certificate).next(0x30).body), body = parts.next(0x30);
  parts.next(0x30);
  // One byte of unused bits, then the signature in DER.
  if (!(await isSigned(halves(parts.next(0x03).body.subarray(1), 48), body.whole, keyIn(authority)))) unsound("certificate");
  const fields = new Der(body.body);
  // Version, number, algorithm and issuer. The signature already said who issued it.
  for (const tag of [0xa0, 0x02, 0x30, 0x30]) fields.next(tag);
  const life = new Der(fields.next(0x30).body), from = timeOf(life.next()), until = timeOf(life.next());
  fields.next(0x30);
  const key = keyIn(fields.next(0x30).whole), extensions = extensionsIn(fields.next(0xa3).body);
  // Byte for byte, so it has this one name and no other: the workflow as a link, GitHub as the one who vouches, and signing code as its only use.
  const short = (tag: number, inner: Uint8Array) => joined([tag, inner.length], inner), is = (name: string, wanted: Uint8Array) => { const found = extensions.get(name); return found !== undefined && isSame(found.value, wanted); };
  const isNear = is("551d11", short(0x30, short(0x86, utf8(signer)))) && is("2b0601040183bf300108", short(0x0c, utf8(voucher))) && is("551d25", short(0x30, short(0x06, Uint8Array.of(0x2b, 6, 1, 5, 5, 7, 3, 3))));
  return isNear && key.size === 32 ? { key, from, until } : unsound("name");
}

export interface Extension {
  readonly isCritical: boolean;
  readonly value: Uint8Array;
}
/** By their names in hex, each once, and at least one. Nothing may follow anything, and a yes or a no is written in one way only, as iOS reads certificates. */
export function extensionsIn(wrapped: Uint8Array): ReadonlyMap<string, Extension> {
  const outer = new Der(wrapped), list = new Der(outer.next(0x30).body), found = new Map<string, Extension>();
  if (outer.tag !== undefined || list.tag === undefined) unsound("extensions");
  while (list.tag !== undefined) {
    const row = new Der(list.next(0x30).body), name = hexOf(row.next(0x06).body), flag = row.tag === 0x01 ? row.next().body : Uint8Array.of(0);
    if (found.has(name) || flag.length !== 1 || (flag[0] !== 0 && flag[0] !== 0xff)) unsound("extensions");
    found.set(name, { isCritical: flag[0] === 0xff, value: row.next(0x04).body });
    if (row.tag !== undefined) unsound("extensions");
  }
  return found;
}
