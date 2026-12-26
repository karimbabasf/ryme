import { sha256 } from "@noble/hashes/sha2.js";
import { base64 } from "@scure/base";
import { hexOf } from "../../src/agent/sealed/der";
import type { Sigstore } from "../../src/agent/sealed/near-list";
import { joined } from "../../src/agent/sealed/wire";
import { asDer, der, ecdsa, extension, newPair, oid, type Pair, pem, row, signed, time, utf8, whole } from "./der-writer";

/** Sigstore played with keys of our own: a log, an authority that makes out a certificate for each run of a workflow, and one run that signs a list. Real signatures, so one thing can be made wrong. */
export const workflow = "https://github.com/nearai/golden-measurements/.github/workflows/publish.yml@refs/heads/main", voucher = "https://token.actions.githubusercontent.com";
const short = (tag: number, inside: Uint8Array): Uint8Array => joined([tag, inside.length], inside);
/** Who the certificate is for, as Fulcio writes it: the workflow, who vouches for it, and what it may do. */
export const runNames = (name = workflow, by = voucher): Uint8Array[] => [
  extension("551d11", short(0x30, short(0x86, utf8(name))), true), extension("2b0601040183bf300108", short(0x0c, utf8(by))), extension("551d25", row(oid("2b06010505070303"))), extension("551d0f", der(0x03, [7], [0x80]), true),
];

export interface RunWish {
  readonly from: string;
  readonly until: string;
  readonly extensions: readonly Uint8Array[];
  readonly key: Pair;
  readonly by: Pair;
}
export interface BundleWish {
  /** In seconds, when the log saw it. */
  readonly time: number;
  readonly index: number;
  readonly certificate: Uint8Array;
  /** Who signs the list itself. */
  readonly signer: Pair;
  readonly kind: string;
  readonly hash: string;
  /** Changes the entry of the log before the log signs it. */
  readonly entry: (body: Record<string, any>) => void;
  /** Changes the whole bundle after everything is signed. */
  readonly bundle: (bundle: Record<string, any>) => void;
}

export class PretendSigstore {
  readonly log: Pair;
  readonly authority: Pair;
  readonly run: Pair;
  private constructor(log: Pair, authority: Pair, run: Pair) {
    [this.log, this.authority, this.run] = [log, authority, run];
  }
  static async start(): Promise<PretendSigstore> {
    const [log, authority, run] = await Promise.all([newPair(), newPair("P-384"), newPair()]);
    return new PretendSigstore(log, authority, run);
  }
  /** Its two keys, in the form the app is given them. */
  get trusted(): Sigstore {
    return { log: this.log.info, authority: this.authority.info };
  }

  /** The certificate of one run, ten minutes long. */
  async runPaper(change: Partial<RunWish> & { readonly bend?: (parts: Uint8Array[]) => readonly Uint8Array[] } = {}): Promise<Uint8Array> {
    const { from = "2026-12-19T18:00:00Z", until = "2026-12-19T18:10:00Z", extensions = runNames(), key = this.run, by = this.authority, bend = (parts) => parts } = change;
    const issuer = row(der(0x31, row(oid("55040a"), der(0x0c, utf8("sigstore.dev")))), der(0x31, row(oid("550403"), der(0x0c, utf8("sigstore-intermediate")))));
    const body = row(...bend([der(0xa0, whole([2])), whole([0x27, 0xc6]), ecdsa(by), issuer, row(time(from), time(until)), row(), key.info, der(0xa3, row(...extensions))]));
    return row(body, ecdsa(by), der(0x03, [0], asDer(await signed(by, body))));
  }

  /** The bundle that goes beside a list, as `cosign sign-blob` writes it. */
  async bundle(list: Uint8Array, change: Partial<BundleWish> = {}): Promise<Uint8Array> {
    const { time: seen = Date.parse("2026-12-19T18:05:00Z") / 1000, index = 7_000_000, signer = this.run, kind = "hashedrekord", hash = hexOf(sha256(list)) } = change, certificate = change.certificate ?? (await this.runPaper());
    const mark = asDer(await signed(signer, list));
    const entry: Record<string, any> = { apiVersion: "0.0.1", kind, spec: { data: { hash: { algorithm: "sha256", value: hash } }, signature: { content: base64.encode(mark), publicKey: { content: base64.encode(utf8(pem(certificate))) } } } };
    change.entry?.(entry);
    const body = base64.encode(utf8(JSON.stringify(entry))), logId = hexOf(sha256(this.log.info));
    const promise = asDer(await signed(this.log, utf8(`{"body":"${body}","integratedTime":${seen},"logID":"${logId}","logIndex":${index}}`)));
    const bundle: Record<string, any> = {
      mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json",
      verificationMaterial: {
        certificate: { rawBytes: base64.encode(certificate) },
        tlogEntries: [{ logIndex: String(index), logId: { keyId: base64.encode(sha256(this.log.info)) }, kindVersion: { kind, version: "0.0.1" }, integratedTime: String(seen), inclusionPromise: { signedEntryTimestamp: base64.encode(promise) }, canonicalizedBody: body }],
      },
      messageSignature: { messageDigest: { algorithm: "SHA2_256", digest: base64.encode(sha256(list)) }, signature: base64.encode(mark) },
    };
    change.bundle?.(bundle);
    return utf8(JSON.stringify(bundle));
  }
}
