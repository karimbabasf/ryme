import type { HttpRequest } from "../src/engine/http";
import { NoAnswer } from "../src/engine/http";
import { at, type Json, parse, stableText } from "../src/engine/json";

export const server = "https://ryme.example/functions/v1";
/** A good answer, with whatever a test changes in it. */
export const good = (more: Record<string, Json> = {}): Record<string, Json> => ({
  balance: "0", swaps: "0", tasks_ready: "0", swapped: "0", now: "1000", drip_from: "1000", tasks: [], told: [], code: "next", ...more,
});

/** Ryme's server as a test wants it: each request is kept, and answered by the next thing in line. */
export class PretendPoints {
  readonly requests: HttpRequest[] = [];
  readonly answers: (readonly [number, Json] | "silent")[] = [];
  readonly http = async (request: HttpRequest) => {
    this.requests.push(request);
    await Promise.resolve();
    const next = request.url.endsWith("/code") ? ([200, { code: "fresh" }] as const) : (this.answers.shift() ?? ([200, good()] as const));
    if (next === "silent") throw new NoAnswer();
    return { status: next[0], body: new TextEncoder().encode(stableText(next[1])) };
  };
  get bodies(): Json[] {
    return this.requests.map(({ body }) => parse(body ?? "null"));
  }
  get paths(): string[] {
    return this.requests.map(({ url }) => url.replace(server, ""));
  }
  codes = (): (Json | undefined)[] => this.bodies.map((body) => at(body, "code")).filter((code) => code !== undefined);
}
