import { isOurPage } from "./config.ts"

// What every function shares at its door: how much it reads, how it says no, and what it answers.

/** A no with one word for the phone. Anything else that goes wrong is "trouble" and says nothing about the inside. */
export class Refusal extends Error {
  constructor(readonly word: string, readonly status = 400) {
    super(word)
  }
}

/** No request of the app comes close to this. */
export const mostBytes = 32 * 1024

/** The body, counted while it comes in. What the sender says about its length is not believed. */
export async function readBody(request: { body: ReadableStream<Uint8Array> | null }, most = mostBytes): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  if (request.body) {
    const reader = request.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > most) {
        await reader.cancel().catch(() => {})
        throw new Refusal("too_large", 413)
      }
      parts.push(value)
    }
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    body.set(part, at)
    at += part.length
  }
  return body
}

type Shape<T> = { [K in keyof T]: (value: unknown) => T[K] }

/** The body as an object with exactly these fields. */
export function fields<T>(body: Uint8Array, shape: Shape<T>): T {
  let found: unknown
  try {
    found = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body))
  } catch {
    throw new Refusal("malformed")
  }
  return object(shape)(found)
}

/** Each field passes its own check. Any other shape, and any field nobody asked for, is refused. */
export function object<T>(shape: Shape<T>): (value: unknown) => T {
  return (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Refusal("malformed")
    const given = value as Record<string, unknown>, read = {} as T
    if (Object.keys(given).some((name) => !Object.hasOwn(shape, name))) throw new Refusal("malformed")
    for (const name of Object.keys(shape) as (keyof T & string)[]) read[name] = shape[name](Object.hasOwn(given, name) ? given[name] : undefined)
    return read
  }
}

export function text(pattern: RegExp): (value: unknown) => string {
  return (value) => {
    if (typeof value !== "string" || value.length > 16_384 || !pattern.test(value)) throw new Refusal("malformed")
    return value
  }
}

export function maybe<T>(check: (value: unknown) => T): (value: unknown) => T | undefined {
  return (value) => value === undefined ? undefined : check(value)
}

export function list<T>(check: (value: unknown) => T, most: number): (value: unknown) => T[] {
  return (value) => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > most) throw new Refusal("malformed")
    return value.map(check)
  }
}

/** The path as the phone signed it: from the function's own name on, whatever the gateway puts before it. */
export function signedPath(request: Request): string {
  const url = new URL(request.url)
  return url.pathname.replace(/^\/functions\/v1/, "") + url.search
}

/** What the Telegram app may ask with. A browser asks first whether it may, and any other page hears no. */
const forPage = {
  "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Max-Age": "86400",
  "Access-Control-Allow-Headers": "content-type, accept, x-ryme-telegram, x-ryme-signature, x-signing-algo, x-encryption-version, x-key-mode, x-client-pub-key, x-model-pub-key, x-message-start, x-no-aliasing",
}

/** For the functions our own page may ask from inside Telegram. Everybody else there gets an answer his browser won't let him read. */
export function serveApp(work: (request: Request) => Promise<Response>): void {
  serve(async (request) => {
    if (request.method !== "OPTIONS") return work(request)
    if (!isOurPage(request.headers.get("Origin"))) throw new Refusal("not_found", 404)
    return new Response(null, { status: 204, headers: forPage })
  }, {}, true)
}

/** Runs a function's work. The log gets the kind of trouble and never a body, an address or a name. */
export function serve(work: (request: Request) => Promise<Response>, headers: Record<string, string> = {}, isForApp = false): void {
  Deno.serve(async (request) => {
    const answer = await work(request).catch((problem) => {
      if (problem instanceof Refusal) return Response.json({ error: problem.word }, { status: problem.status })
      console.error(problem instanceof Error ? `${problem.name}: ${problem.message}` : "unknown trouble")
      return Response.json({ error: "trouble" }, { status: 500 })
    })
    for (const [name, value] of Object.entries(headers)) answer.headers.set(name, value)
    answer.headers.set("Cache-Control", "no-store")
    const origin = request.headers.get("Origin")
    if (isForApp) answer.headers.set("Vary", "Origin")
    if (isForApp && isOurPage(origin)) answer.headers.set("Access-Control-Allow-Origin", origin!)
    return answer
  })
}
