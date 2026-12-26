import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import type { Clock } from "../../src/engine/clock";
import { NoAnswer } from "../../src/engine/http";
import { type Json, num, parse, stableText } from "../../src/engine/json";
import { dig, rows, textAt } from "../../src/agent/chains/json";
import { hexOf } from "../../src/agent/sealed/der";
import { type Judge, NearDoor } from "../../src/agent/sealed/near-door";
import type { Wire, WireAnswer, WireRequest } from "../../src/agent/sealed/wire";
import { type Bytes, fromHex, utf8 } from "./der-writer";
import { setting } from "./recorded-proof";
import { TestClock } from "./support";

/** What one question gets: the pieces of an answer as the model writes them, a refusal, or nobody who answers. */
export type Turn = { readonly says: readonly Json[] } | { readonly refuses: number; readonly body: Json } | "silence";
export const says = (...pieces: readonly Json[]): Turn => ({ says: pieces });
export const refuses = (status: number, body: Json): Turn => ({ refuses: status, body });

export const words = (...all: readonly string[]): Json[] => all.map((text) => ({ choices: [{ index: num(0), delta: { content: text } }] }));
export const call = (index: number, ...parts: readonly (readonly [id: string | null, name: string | null, args: string])[]): Json[] =>
  parts.map(([id, name, args]) => ({
    choices: [{ index: num(0), delta: { tool_calls: [{ index: num(index), ...(id === null ? {} : { id, type: "function" }), function: { arguments: args, ...(name === null ? {} : { name }) } }] } }],
  }));

const all = (...parts: readonly Bytes[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => Array.from(part)));
const big = (value: number, count: number): number[] => Array.from({ length: count }, (_, index) => Math.floor(value / 256 ** (count - 1 - index)) % 256);
const dice = (count: number): Uint8Array => crypto.getRandomValues(new Uint8Array(count));
/** How long a frame is made, as NEAR describes it: rounded up to a whole number of the last few bits, and to whole blocks of 64. */
function filled(length: number): number {
  const top = Math.floor(Math.log2(length)), loose = top - (Math.floor(Math.log2(top)) + 1), step = 2 ** Math.max(0, loose);
  return Math.ceil(Math.max(64, Math.ceil(length / step) * step) / 64) * 64;
}

/** The keys, as a proof would name them. Judging real proofs is for `sealed.test.ts` and `quote.test.ts`. */
export const judge: Judge = (proofs, _, nonce) => Promise.resolve(proofs.flatMap((one) => (textAt(one, "request_nonce") === hexOf(nonce) ? [fromHex(textAt(one, "signing_public_key")!)] : [])));

/**
 * NEAR's side, written from its protocol and not from ours (docs.near.ai, "End-to-End Encrypted Chat Completions", and inference-proxy docs/e2ee.md): machines with a key each, which open what they are
 * sent, answer from a script, and sign a receipt over the bytes that went by. The twin of PretendModel.swift.
 */
export class PretendModel {
  /** The signing seeds of its machines. */
  seeds: Uint8Array[] = [dice(32), dice(32)];
  private readonly turns: Turn[];
  /** What it was sent, in the order it came. `asked` is what was inside the lock. */
  readonly requests: WireRequest[] = [];
  readonly asked: Json[] = [];
  /** Changes the lines on their way out, and the receipt. The receipt signs what left the machine, so a change here is one made on the way. */
  bend: (lines: readonly string[]) => readonly string[] = (lines) => lines;
  bendReceipt: (receipt: Json) => Json = (receipt) => receipt;
  /** Leaves out what closes an answer. */
  cutsOff = false;
  hasReceipts = true;
  /** In bites of an odd size, as a network hands them over. */
  bite = 317;
  /** What the next answer is called, when not its own name. */
  name: string | null = null;
  private readonly receipts = new Map<string, Json>();

  constructor(...turns: readonly Turn[]) {
    this.turns = [...turns];
  }
  static refusing(status: number, body: Json, times: number): PretendModel {
    return new PretendModel(...Array.from({ length: times }, () => refuses(status, body)));
  }

  count(path: string): number {
    return this.requests.filter((one) => new URL(one.url).pathname.includes(path)).length;
  }
  get questions(): WireRequest[] {
    return this.requests.filter((one) => one.body !== null);
  }

  door({ by = judge, clock = new TestClock(), admit = () => Promise.resolve({}), base = "https://model.example" }: { by?: Judge; clock?: Clock; admit?: () => Promise<Record<string, string>>; base?: string } = {}): NearDoor {
    return new NearDoor({ base, admit, wire: this.wire }, by, clock);
  }

  readonly wire: Wire = async (request, signal) => {
    this.requests.push(request);
    signal?.throwIfAborted();
    const url = new URL(request.url);
    if (url.pathname.includes("attestation")) {
      const nonce = url.searchParams.get("nonce")!;
      return this.answer(200, stableText({ model_attestations: this.seeds.map((seed) => ({ signing_public_key: hexOf(ed25519.getPublicKey(seed)), request_nonce: nonce })) }));
    }
    if (url.pathname.includes("signature")) {
      const receipt = this.hasReceipts ? this.receipts.get(url.pathname.split("/").at(-1)!) : undefined;
      return receipt === undefined ? this.answer(404, "{}") : this.answer(200, stableText(this.bendReceipt(receipt)));
    }
    const turn = this.turns.shift() ?? says(...words("Hello."));
    if (turn === "silence") throw new NoAnswer();
    return "refuses" in turn ? this.answer(turn.refuses, stableText(turn.body)) : this.say(turn.says, request);
  };

  private answer(status: number, text: string): WireAnswer {
    const bytes = utf8(text), { bite } = this;
    return { status, pieces: (async function* () { for (let at = 0; at < bytes.length; at += bite) yield bytes.slice(at, at + bite); })() };
  }

  private say(pieces: readonly Json[], { headers, body: sent }: WireRequest): WireAnswer {
    const seed = this.seeds.find((one) => hexOf(ed25519.getPublicKey(one)) === headers["X-Model-Pub-Key"]);
    if (!seed) return this.answer(409, stableText({ error: { code: "stale_model_key", message: "gone" } }));
    const outer = parse(sent!), model = textAt(outer, "model")!, reply = fromHex(headers["X-Client-Pub-Key"]!), blob = fromHex(textAt(outer, "encrypted_request")!);
    // The strict envelope: three fields and no other.
    const isRight = Object.keys(outer as object).sort().join() === "encrypted_request,model,stream" && headers["X-Encryption-Version"] === "4" && headers["X-Signing-Algo"] === "ed25519" && headers["X-Key-Mode"] === "ephemeral" && reply.length === 32;
    if (!isRight) return this.answer(400, "{}");

    // The sender's key 32 | nonce 24 | box, over a frame: 4 | seconds 8 | nonce 16 | length 4 | body | zeros.
    const secret = x25519.getSharedSecret(sha512(seed).slice(0, 32), blob.slice(0, 32)), path = utf8("/v1/chat/completions");
    /** Parts one after the other, with a zero between them. */
    const label = (head: string, ...parts: readonly Bytes[]): Uint8Array => all(utf8(head), [2], ...parts.flatMap((part, index) => (index === 0 ? [part] : [[0], part])));
    const frame = xchacha20poly1305(hkdf(sha256, secret, undefined, utf8("ed25519_encryption"), 32), blob.slice(32, 56), label("nearai-e2ee-request-v4", reply, path, utf8(model), [1])).decrypt(blob.slice(56));
    const length = frame.slice(25, 29).reduce((sum, one) => sum * 256 + one, 0), nonce = frame.slice(9, 25), inner = parse(frame.slice(29, 29 + length));
    if (frame[0] !== 4 || frame.length % 256 !== 0 || frame.slice(29 + length).some((one) => one !== 0) || textAt(inner, "model") !== model || dig(inner, "stream") !== true) return this.answer(400, "{}");
    this.asked.push(inner);

    const salt = dice(16), id = this.name ?? `chatcmpl-${hexOf(dice(8))}`, key = hkdf(sha256, secret, salt, label("nearai-e2ee-response-key-v4", reply, nonce), 32);
    const locked = (said: Json, kind: 2 | 3, place: number): string => {
      const text = utf8(stableText(said)), open = all(big(text.length, 4), text), seal = dice(24);
      const about = label("nearai-e2ee-response-v4", reply, nonce, salt, path, [1], [kind], [...big(place, 8), kind === 2 ? 0 : 1]);
      return hexOf(all(salt, seal, xchacha20poly1305(key, seal, about).encrypt(all(open, new Uint8Array(filled(open.length) - open.length)))));
    };
    const line = (field: string, value: string): string => `data: ${stableText({ id, object: "chat.completion.chunk", created: num(1_797_700_000), model, [field]: value })}\n\n`;
    const lines = pieces.map((piece, place) => line("encrypted_event", locked(setting(piece, ["id"], id), 2, place)));
    if (!this.cutsOff) lines.push(line("encrypted_end", locked({ chunk_count: num(pieces.length) }, 3, pieces.length)), "data: [DONE]\n\n");

    const text = `${model}:${hexOf(sha256(utf8(sent!)))}:${hexOf(sha256(utf8(lines.join(""))))}`;
    this.receipts.set(id, { text, signature: hexOf(ed25519.sign(utf8(text), seed)), signing_address: hexOf(ed25519.getPublicKey(seed)), signing_algo: "ed25519", signature_kind: "provider_tee" });
    return this.answer(200, this.bend(lines).join(""));
  }
}

/** The roles of what was inside the lock, for a test to look at. */
export const rolesOf = (asked: Json | undefined): (string | null)[] => rows(asked, "messages").map((one) => textAt(one, "role"));
