import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import { type Http, type HttpRequest, NoAnswer } from "../src/engine/http";
import { at, type Json, list, parse, stableText, text } from "../src/engine/json";
import { tick } from "./pretend-phone";

export const bookServer = "https://ryme.example/functions/v1";

type Shelf = { version: number; records: Map<string, { version: number; blob: string }> };

/**
 * Ryme's book of moves in memory, as strict as server/supabase/functions/book: every request signed by the key the book is named by, every code once, and
 * only what was written after the cursor comes back. It can also be the server nobody should trust.
 */
export class PretendBook {
  readonly books = new Map<string, Shelf>();
  /** Every request, with its headers, as it came. */
  readonly requests: HttpRequest[] = [];
  /** Writes a page of `since` may hold. */
  perPage = 100;
  isSilent = false;
  /** Reads go on, and no write is taken. */
  takesNothing = false;
  /** Answers every request with this, when set. */
  refusal: readonly [number, string] | null = null;
  /** Holds every answer back until it opens. */
  gate: Promise<void> | null = null;
  /** Records nobody can open, put in every page of `since`: the server nobody should trust, making its answers as long as it likes. */
  padding = 0;
  private codes = 0;
  private readonly used = new Set<string>();

  /** The network as the app sees it, with this book at Ryme's server. */
  wrap(next: Http): Http {
    return async (request) => {
      if (!request.url.startsWith(`${bookServer}/book/`)) return next(request);
      const answer = await this.answer(request);
      // As realHttp does: an answer longer than the request reads is no answer.
      if (request.most !== undefined && answer.body.length > request.most) throw new NoAnswer();
      return answer;
    };
  }

  get actions(): string[] {
    return this.requests.map(({ url }) => url.slice(`${bookServer}/book/`.length));
  }

  shelf(book: string): Shelf {
    const found = this.books.get(book) ?? { version: 0, records: new Map() };
    this.books.set(book, found);
    return found;
  }

  private async answer(request: HttpRequest): Promise<{ status: number; body: Uint8Array }> {
    this.requests.push(request);
    await tick();
    if (this.gate) await this.gate;
    if (this.isSilent) throw new NoAnswer();
    const reply = (status: number, json: Json) => ({ status, body: new TextEncoder().encode(stableText(json)) });
    const action = request.url.slice(`${bookServer}/book/`.length), next = () => `code ${++this.codes}`;
    if (this.refusal) return reply(this.refusal[0], { error: this.refusal[1] });
    if (action === "code") return reply(200, { code: next() });
    const body = request.body ?? "", given = parse(body), book = text(at(given, "book")) ?? "", code = text(at(given, "code")) ?? "";
    const signed = new TextEncoder().encode(`Ryme book request\n/book/${action}\n${hex.encode(sha256(new TextEncoder().encode(body)))}`);
    let isSigned = false;
    try {
      isSigned = ed25519.verify(base64.decode(request.headers?.["X-Ryme-Signature"] ?? ""), signed, hex.decode(book));
    } catch {
      // No key, or no signature: nobody signed it.
    }
    if (!isSigned) return reply(401, { error: "signature" });
    if (!code.startsWith("code ") || this.used.has(code)) return reply(401, { error: "code" });
    this.used.add(code);
    if (action === "put") {
      if (this.takesNothing) return reply(503, { error: "trouble" });
      const shelf = this.shelf(book), records = list(at(given, "records")) ?? [];
      if (records.length < 1 || records.length > 20) return reply(400, { error: "malformed" });
      shelf.version += 1;
      for (const one of records) shelf.records.set(text(at(one, "id"))!, { version: shelf.version, blob: text(at(one, "blob"))! });
      return reply(200, { code: next() });
    }
    const shelf = this.books.get(book), cursor = Number(text(at(given, "cursor")));
    if (!shelf) return reply(200, { records: [], cursor: "0", more: false, code: next() });
    const after = [...shelf.records].filter(([, one]) => one.version > cursor).sort(([a, x], [b, y]) => x.version - y.version || a.localeCompare(b));
    const versions = [...new Set(after.map(([, one]) => one.version))].slice(0, this.perPage), last = versions.at(-1);
    const page = after.filter(([, one]) => versions.includes(one.version)), more = last !== undefined && after.some(([, one]) => one.version > last);
    const junk = Array.from({ length: this.padding }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, blob: "A".repeat(16_384) }));
    return reply(200, { records: [...page.map(([id, one]) => ({ id, blob: one.blob })), ...junk], cursor: String(more ? last : shelf.version), more, code: next() });
  }
}
