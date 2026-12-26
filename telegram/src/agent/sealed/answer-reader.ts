import { sha256 } from "@noble/hashes/sha2.js";
import { hex } from "@scure/base";
import { isObject, type Json, JsonNumber, parse, same } from "../../engine/json";
import { dig, isNone, rows, textAt } from "../chains/json";
import { countAt } from "./der";
import type { ModelCall } from "../door";
import { type Kind, LockTrouble, Opener, type Question } from "./lock";
import { joined } from "./wire";

/** `broken`: something came in the open, or out of its place, or does not open. `cut`: it stopped before its end. `stopped`: the model's machine itself says that it could not go on. */
export class AnswerTrouble extends Error {
  readonly kind: "broken" | "cut" | "stopped";
  constructor(kind: AnswerTrouble["kind"]) {
    super(kind);
    this.name = "AnswerTrouble";
    this.kind = kind;
  }
}
const fail = (kind: AnswerTrouble["kind"]): never => { throw new AnswerTrouble(kind); };

/** All that may be readable around a locked piece: what it takes to bill it. */
const around = new Set(["id", "object", "created", "model", "service_tier", "usage"]);
const names: readonly (readonly [string, Kind])[] = [["encrypted_event", "event"], ["encrypted_end", "end"], ["encrypted_abort", "abort"]];
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Reads one locked answer while it comes in. It opens each piece in its place, gives out the words, puts the tool calls together, and knows whether the end was the real one. Nothing that came in the
 * open is ever believed, and not shown either.
 */
export class AnswerReader {
  /** What the answer is called at NEAR, from inside the lock. */
  id: string | null = null;
  private readonly opener: Opener;
  private readonly seen = sha256.create();
  private line: Uint8Array = new Uint8Array();
  private isOver = false;
  private readonly calls = new Map<number, { id: string; name: string; arguments: string }>();

  constructor(question: Question) {
    this.opener = new Opener(question);
  }

  /** The hash of every byte so far, for the receipt. */
  get hash(): string {
    return hex.encode(this.seen.clone().digest());
  }

  /** The words that came with these bytes. */
  take(bytes: Uint8Array): string {
    this.seen.update(bytes);
    let rest: Uint8Array = this.line.length === 0 ? bytes : joined(this.line, bytes), words = "";
    for (let end = rest.indexOf(0x0a); end >= 0; end = rest.indexOf(0x0a)) {
      words += this.read(rest.subarray(0, rest[end - 1] === 0x0d ? end - 1 : end));
      rest = rest.subarray(end + 1);
    }
    this.line = rest.slice();
    // One piece of an answer is a few words. Whoever sends a line this long wants something else.
    return rest.length < 1_000_000 ? words : fail("broken");
  }

  /** The tool calls, once the last byte is in and the end has proven that nothing is missing. */
  finish(): ModelCall[] {
    this.read(this.line);
    if (!this.isOver) return fail("cut");
    return [...this.calls].sort(([a], [b]) => a - b).map(([index, call]) => (call.name === "" ? fail("broken") : { ...call, id: call.id === "" ? `call_${index}` : call.id }));
  }

  /** One line of the stream (Server-Sent Events): a comment, a field, or nothing. */
  private read(row: Uint8Array): string {
    const text = this.readable(row), colon = text.indexOf(":");
    if (text === "" || colon === 0) return "";
    const field = colon < 0 ? text : text.slice(0, colon), value = colon < 0 ? "" : text.slice(colon + 1).replace(/^ /, "");
    if (field === "event" && value === "error") return fail("broken");
    if (field !== "data") return "";
    if (value === "[DONE]") return this.isOver ? "" : fail("broken");

    const outer = this.json(value), [name, kind] = names.find(([one]) => Object.hasOwn(outer, one)) ?? fail("broken"), locked = textAt(outer, name);
    if (this.isOver || locked === null || Object.keys(outer).some((key) => key !== name && !around.has(key))) return fail("broken");
    const inner = this.json(this.opened(locked, kind)), outerId = dig(outer, "id");
    if (kind === "event") {
      const own = textAt(inner, "id");
      if (own !== null) {
        if (own === "" || (this.id ?? own) !== own) return fail("broken");
        this.id = own;
      }
      return isNone(outerId) || same(outerId, dig(inner, "id")) ? this.words(inner) : fail("broken");
    }
    if (kind !== "end") return fail("stopped");
    const count = dig(inner, "chunk_count");
    if (Object.keys(inner).length !== 1 || !(count instanceof JsonNumber) || count.text !== String(this.opener.count) || !(isNone(outerId) || this.id === null || outerId === this.id)) return fail("broken");
    this.isOver = true;
    return "";
  }

  private readable(row: Uint8Array): string {
    try {
      return strict.decode(row);
    } catch {
      return fail("broken");
    }
  }
  private opened(locked: string, kind: Kind): Uint8Array {
    try {
      return this.opener.open(locked, kind);
    } catch (error) {
      if (error instanceof LockTrouble) return fail("broken");
      throw error;
    }
  }
  private json(source: string | Uint8Array): Json & object {
    let found: Json = null;
    try {
      found = parse(source);
    } catch {
      return fail("broken");
    }
    return isObject(found) ? (found as Json & object) : fail("broken");
  }

  private words(piece: Json): string {
    if (!isNone(dig(piece, "error"))) return fail("stopped");
    const delta = dig(piece, "choices.0.delta");
    for (const part of rows(delta, "tool_calls")) {
      const index = countAt(part, "index") ?? (this.calls.size === 0 ? 0 : fail("broken"));
      if (index >= 64) return fail("broken");
      const call = this.calls.get(index) ?? { id: "", name: "", arguments: "" };
      this.calls.set(index, { id: textAt(part, "id") || call.id, name: call.name + (textAt(part, "function.name") ?? ""), arguments: call.arguments + (textAt(part, "function.arguments") ?? "") });
    }
    // Thinking comes under a name of its own and stays there.
    return textAt(delta, "content") ?? "";
  }
}
