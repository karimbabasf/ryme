import type { Clock } from "./clock";
import { type Json, stableText } from "./json";

/** Services whose silence has a name on the screens. */
export type Service = "NEAR Intents" | "NEAR" | "TON";
const hosts: Readonly<Record<string, Service>> = { "1click.chaindefuser.com": "NEAR Intents", "free.rpc.fastnear.com": "NEAR", "near.drpc.org": "NEAR", "toncenter.com": "TON" };
export const serviceAt = (url: string): Service | null => hosts[/^https:\/\/([^/]+)\//.exec(url)?.[1] ?? ""] ?? null;

/** No reply came back: offline, timed out, or cut off. For a request that moves money this is not a failure. */
export class NoAnswer extends Error {
  /** Who was asked, if it is one that has a name. */
  readonly service: Service | null;
  constructor(service: Service | null = null) {
    super("No answer");
    this.name = "NoAnswer";
    this.service = service;
  }
}

/** An answer that does not say what it should. */
export class Unreadable extends Error {
  constructor() {
    super("Unreadable");
    this.name = "Unreadable";
  }
}

export interface HttpRequest {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly body: string | null;
  readonly timeout: number;
  /** Only Ryme's own server gets any. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The longest answer to read, in bytes. A longer one is no answer, and the rest of it never comes in. */
  readonly most?: number;
}

export interface HttpAnswer {
  readonly status: number;
  readonly body: Uint8Array;
}

/** One request and its answer. A function, so a test can stand in for the network. */
export type Http = (request: HttpRequest) => Promise<HttpAnswer>;

/** Sends no name, no cookie and no address of the page it came from. A redirect is not an answer. */
export const realHttp: Http = async ({ url, method, body, timeout, headers, most }) => {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), timeout);
  try {
    const response = await fetch(url, {
      method,
      body,
      headers: { ...(body === null ? {} : { "Content-Type": "application/json" }), ...headers },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: giveUp.signal,
    });
    let size = 0;
    // Counted while it comes in, so a server can't fill the phone's memory with one answer.
    const counted = most === undefined || !response.body ? response : new Response(response.body.pipeThrough(new TransformStream({ transform: (part, next) => ((size += part.length) > most ? next.error() : next.enqueue(part)) })));
    return { status: response.status, body: new Uint8Array(await counted.arrayBuffer()) };
  } catch {
    throw new NoAnswer(serviceAt(url));
  } finally {
    clearTimeout(timer);
  }
};

export const get = (http: Http, url: string, timeout = 10_000): Promise<HttpAnswer> =>
  http({ url, method: "GET", body: null, timeout });

export const post = (http: Http, url: string, body: Json, timeout = 10_000, headers?: Readonly<Record<string, string>>): Promise<HttpAnswer> =>
  http({ url, method: "POST", body: stableText(body), timeout, ...(headers ? { headers } : {}) });

/** For reads, which are safe to ask again: up to three tries while the service is busy or silent. */
export async function retrying<T>(clock: Clock, ask: (attempt: number) => Promise<T>): Promise<T> {
  for (const [attempt, pause] of [400, 1000].entries()) {
    try {
      return await ask(attempt);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      await clock.pause(pause);
    }
  }
  return ask(2);
}

/** Back, Close and a lock stop an approval with this. */
export const called = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw new DOMException("Called off", "AbortError");
};
