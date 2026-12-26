import { call } from "../_shared/db.ts"
import { checkCaller } from "../_shared/device.ts"
import { fields, maybe, readBody, Refusal, serveApp, signedPath, text } from "../_shared/http.ts"
import { isLocal } from "../_shared/config.ts"
import { allowed, mostBody, mostPath, readsOnly, services } from "./hosts.ts"

// Asks a public service for the Telegram app: a chain, a price, the news. Only the questions in hosts.ts can be asked, and the answer goes back as it is.
// The service sees this server and never the person. What was asked is in no log and no table, only that something was.

/** A day: for one account, in lookups and in bytes, and for everybody together. One account can't use up a fiftieth of the day, and its bytes end long before the project's. */
const most = 400, mostBytes = 25 * 1024 * 1024, mostOfAll = Number(Deno.env.get("MOST_LOOKS_A_DAY") ?? 20_000)
const mostAnswer = 2 * 1024 * 1024, patience = 12_000

/** Answers that are the same for everybody, in seconds. All accounts come from one address here, and the slow services would soon turn it away. */
const shared: Record<string, number> = {
  "www.theblock.co": 300, "decrypt.co": 300, "blockworks.com": 300, "cointelegraph.com": 300, "thedefiant.io": 300, "crypto.news": 300, "news.google.com": 300, "github.com": 3600,
  "api.trustedservices.intel.com": 3600, "certificates.trustedservices.intel.com": 3600, "coins.llama.fi": 30, "api.exchange.coinbase.com": 30, "api.dexscreener.com": 30, "api.geckoterminal.com": 60,
}
/** Answers about one address or hash, kept a short while: one person asks the same thing from several cards, and the slow services count every question. */
const brief = 30
type Answer = { status: number; type: string; tells: [string, string][]; body: Uint8Array }
const kept = new Map<string, { answer: Answer; until: number }>()

async function ask(to: string, path: string, body: string | undefined): Promise<Answer> {
  const { origin, tells = [], leadsTo = [] } = services[to], signal = AbortSignal.timeout(patience)
  let place = (isLocal && Deno.env.get("TEST_LOOK") || origin) + path
  for (let hop = 0; hop < 3; hop++) {
    const answer = await fetch(place, {
      method: body === undefined ? "GET" : "POST", body, redirect: "manual", signal,
      headers: { Accept: "application/json, application/rss+xml;q=0.9, */*;q=0.5", "User-Agent": "Mozilla/5.0 (compatible; wallet)", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    })
    if (answer.status >= 300 && answer.status < 400) {
      await answer.body?.cancel()
      const next = URL.parse(answer.headers.get("Location") ?? "", place)
      if (body !== undefined || next?.protocol !== "https:" || next.port !== "" || !leadsTo.includes(next.hostname)) break
      place = next.href
      continue
    }
    return {
      status: answer.status, type: answer.headers.get("Content-Type") ?? "application/octet-stream", body: await readAll(answer),
      tells: tells.flatMap((name): [string, string][] => answer.headers.has(name) ? [[name, answer.headers.get(name)!]] : []),
    }
  }
  throw new Refusal("away", 502)
}

/** Counted while it comes in, as with every body here. */
async function readAll(answer: Response): Promise<Uint8Array> {
  return await readBody(answer, mostAnswer).catch(() => {
    throw new Refusal("away", 502)
  })
}

const everything = [...new Set(Object.values(services).flatMap((service) => service.tells ?? []))].join(", ")

// A service's own 400 and 404 mean something to the app, so ours never use them: what may not be asked is a 403, and a refusal of ours always says its word in JSON.
serveApp((request) => work(request).catch((problem) => {
  throw problem instanceof Refusal && (problem.status === 400 || problem.status === 404 || problem.status === 413) ? new Refusal(problem.word, 403) : problem
}))

async function work(request: Request): Promise<Response> {
  if (request.method !== "POST" || signedPath(request) !== "/look") throw new Refusal("not_found", 404)
  const bytes = await readBody(request, mostBody + mostPath + 1024)
  const { to, path, body } = fields(bytes, { to: text(/^[a-z0-9.-]{4,60}$/), path: text(/^\/[\x21-\x7e]*$/), body: maybe(text(/^[^]*$/)) })
  if (!allowed(to, body === undefined ? "GET" : "POST", path, body === undefined ? 0 : new TextEncoder().encode(body).length) || !readsOnly(to, body ?? null)) throw new Refusal("not_found", 404)
  const caller = await checkCaller(request, bytes)
  // Shared answers are the same for everybody. The others are kept for this account only.
  const life = shared[to] ?? brief, name = shared[to] ? `${to} ${path} ${body ?? ""}` : `${caller} ${to} ${path} ${body ?? ""}`, old = kept.get(name)
  let answer = old && old.until > Date.now() ? old.answer : null
  if (!(await call<boolean>("agent_open", { p_phone: caller, p_kind: "looks", p_most: mostOfAll }))) throw new Refusal("busy", 503)
  if (!(await call<boolean>("agent_fetch", { p_phone: caller, p_kind: "looks", p_most: most }))) throw new Refusal("limit", 429)
  if (!(await call<boolean>("look_spend", { p_phone: caller, p_bytes: 0, p_most: mostBytes }))) throw new Refusal("limit", 429)
  if (!answer) {
    answer = await ask(to, path, body).catch((problem) => {
      if (problem instanceof Refusal) throw problem
      throw new Refusal("away", 502)
    })
    if (life && answer.status === 200) {
      if (kept.size >= 200) kept.clear()
      kept.set(name, { answer, until: Date.now() + life * 1000 })
    }
  }
  await call("look_spend", { p_phone: caller, p_bytes: answer.body.length, p_most: Number.MAX_SAFE_INTEGER })
  // Never as a page, whatever a service calls it. 204, 205 and 304 may have no body at all.
  return new Response([204, 205, 304].includes(answer.status) ? null : answer.body as BodyInit, {
    status: answer.status, headers: { "Content-Type": /json/.test(answer.type) ? "application/json" : "application/octet-stream", "X-Content-Type-Options": "nosniff", ...Object.fromEntries(answer.tells), "Access-Control-Expose-Headers": everything },
  })
}
