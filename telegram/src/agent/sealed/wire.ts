import { NoAnswer } from "../../engine/http";

export interface WireRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Null for a GET. */
  readonly body: string | null;
  /** How long nothing may come, in milliseconds. */
  readonly timeout: number;
}
export interface WireAnswer {
  readonly status: number;
  readonly pieces: AsyncIterable<Uint8Array>;
}
/** A request whose answer is read while it comes in. A function, so a test can stand in for the network. Throws `NoAnswer` when there is none, and so does the stream when it breaks off. */
export type Wire = (request: WireRequest, signal?: AbortSignal) => Promise<WireAnswer>;

/** Nothing is read past this. */
const most = 8_000_000;

/** Sends no cookie and no address of the page. A redirect is not an answer. */
export const realWire: Wire = async ({ url, headers, body, timeout }, signal) => {
  const stop = new AbortController(), end = () => stop.abort();
  let timer = setTimeout(end, timeout);
  signal?.addEventListener("abort", end, { once: true });
  const over = () => { clearTimeout(timer); signal?.removeEventListener("abort", end); };
  const failed = (): Error => (over(), signal?.aborted ? new DOMException("Called off", "AbortError") : new NoAnswer());
  if (signal?.aborted) throw failed();
  let answer: Response;
  try {
    answer = await fetch(url, { method: body === null ? "GET" : "POST", headers, body, credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", signal: stop.signal });
  } catch {
    throw failed();
  }
  async function* pieces(): AsyncGenerator<Uint8Array> {
    const reader = answer.body?.getReader();
    let size = 0;
    try {
      while (reader) {
        clearTimeout(timer);
        timer = setTimeout(end, timeout);
        const { done, value } = await reader.read();
        if (done) return;
        size += value.length;
        if (size > most) throw new NoAnswer();
        yield value;
      }
    } catch {
      throw failed();
    } finally {
      over();
      // Whoever stops listening stops the request too.
      stop.abort();
    }
  }
  return { status: answer.status, pieces: pieces() };
};

export async function wholeOf(pieces: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const all: Uint8Array[] = [];
  for await (const piece of pieces) all.push(piece);
  return joined(...all);
}
export function joined(...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}
