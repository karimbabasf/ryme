import { nearAI } from "../_shared/config.ts"
import { call } from "../_shared/db.ts"
import { checkCaller, countAgentCall } from "../_shared/device.ts"
import { object, readBody, Refusal, serveApp, signedPath } from "../_shared/http.ts"

// Carries the agent's questions to NEAR AI and the answers back. The phone has locked them to the model's own machine, so this function sees how long
// they are and when they pass, and can't read them. It adds two things: the key to NEAR, which would not stay secret inside an app, and a count for each
// phone. The bytes go through as they are, because the phone checks a signature over them. No body, address or name is written down.

/** Comes from the server's secrets and from nowhere else. */
const key = Deno.env.get("NEARAI_API_KEY") ?? ""
const models = ["z-ai/glm-5.3-flash", "Qwen/Qwen3.8-27B"]
/** A day and phone. A proof of the model's machine is half a megabyte, so it has a limit of its own. The app asks for one an hour, and at every start. An
 * answer has one receipt. */
const most = { calls: 150, proofs: 100, receipts: 150 }
/**
 * A day, over all phones together, so the bill has an end whatever happens. Phones that came today share a quarter of each (see `agent_open`).
 * 20,000 usual calls cost about $13. Nobody here can see what is in the box, so a hostile call is as big and as dear as the box may be: $0.008, which makes
 * $160 a day at the very worst (NEAR's prices of 2026-12-20, every byte a token of its own). 10,000 proofs are 5 GB out.
 */
const calls = Number(Deno.env.get("MOST_CALLS_A_DAY") ?? 20_000), mostOfAll = { calls, proofs: Math.floor(calls / 2), receipts: calls * 2 }
/** The Telegram app's own day, a quarter of the iPhone's unless TELEGRAM_CALLS_A_DAY says more. Neither app can use up the other's. */
const telegramCalls = Number(Deno.env.get("TELEGRAM_CALLS_A_DAY") ?? Math.floor(calls / 4))
const mostOfTelegram = { calls: telegramCalls, proofs: Math.floor(telegramCalls / 2), receipts: telegramCalls * 2 }
/** The app's longest question is 120 KB, with a full chat and every lookup an answer may have (`DoorTests` holds it to this number). */
const mostQuestion = 160 * 1024
/** The app asks for 2,000 tokens at most, and each comes locked in 782 bytes. A proof is half a megabyte for two machines, and there may be more of them one day. */
const mostAnswer = { calls: 2 * 1024 * 1024, proofs: 6 * 1024 * 1024, receipts: 64 * 1024 }
type Kind = keyof typeof most

const proofs = new RegExp(`^/v1/attestation/report\\?model=(${models.join("|").replaceAll(".", "\\.")})&provider=near&signing_algo=ed25519&key_mode=ephemeral&nonce=[0-9a-f]{64}$`)
const receipts = /^\/v1\/signature\/[\w-]{4,120}\?signing_algo=ed25519$/
/** What tells the model's machine how the question is locked, each in its one form. No other header of the phone's goes any further. */
const lock = {
  "content-type": /^application\/json$/, "accept": /^text\/event-stream$/, "x-signing-algo": /^ed25519$/, "x-encryption-version": /^4$/, "x-key-mode": /^ephemeral$/,
  "x-client-pub-key": /^[0-9a-f]{64}$/, "x-model-pub-key": /^[0-9a-f]{64}$/,
}

const malformed = () => new Refusal("malformed")

/** Only a locked question may pass: the three fields of the lock and no other, and a box that has the size every box has: a key of 32 bytes, a nonce
 * of 24 and a seal of 16, around blocks of 256. */
const readLocked = object({
  model: (value) => models.includes(value as string) ? value as string : fail(),
  stream: (value) => value === true || fail(),
  encrypted_request: (value) => typeof value === "string" && /^[0-9a-f]+$/.test(value) && value.length > 144 && (value.length - 144) % 512 === 0 || fail(),
})

function fail(): never {
  throw malformed()
}

function checkLocked(request: Request, body: Uint8Array): Record<string, string> {
  let said: unknown
  try {
    said = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body))
  } catch {
    throw malformed()
  }
  readLocked(said)
  return Object.fromEntries(Object.entries(lock).map(([name, form]) => {
    const value = request.headers.get(name) ?? ""
    if (!form.test(value)) throw malformed()
    return [name, value]
  }))
}

/** One request to NEAR and its answer, untouched. Ends when the phone hangs up, so nothing is written for nobody. */
async function pass(path: string, init: RequestInit, kind: Kind): Promise<Response> {
  const stop = new AbortController(), waiting = setTimeout(() => stop.abort(), 60_000)
  const answer = await fetch(nearAI + path, {
    ...init, headers: { ...init.headers, "Accept-Encoding": "identity", "X-No-Aliasing": "true" }, redirect: "error", signal: stop.signal,
  }).catch(() => {
    throw new Refusal("busy", 503)
  }).finally(() => clearTimeout(waiting))
  if (answer.status === 200 && answer.body) {
    let size = 0
    const measured = answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, out) {
        size += piece.length
        if (size > mostAnswer[kind]) out.error(new Error("too large"))
        else out.enqueue(piece)
      },
    }))
    return new Response(measured, { headers: { "Content-Type": answer.headers.get("Content-Type") ?? "application/octet-stream" } })
  }
  // The phone has to hear of a machine that is gone, so it can ask another one. Anything else is between NEAR and the owner of the key.
  const word = (await answer.json().catch(() => null))?.error?.code
  if (answer.status === 409) throw new Refusal("stale_model_key", 409)
  if (word === "ephemeral_replica_unavailable") throw new Refusal(word, 503)
  if (answer.status === 404) throw new Refusal("not_found", 404)
  console.error(`near ${answer.status}`)
  throw new Refusal("busy", 503)
}

serveApp(async (request) => {
  const path = signedPath(request).replace(/^\/relay/, ""), isQuestion = request.method === "POST" && path === "/v1/chat/completions"
  const isProof = request.method === "GET" && proofs.test(path), isReceipt = request.method === "GET" && receipts.test(path)
  if (!isQuestion && !isProof && !isReceipt) throw new Refusal("not_found", 404)
  const kind: Kind = isQuestion ? "calls" : isProof ? "proofs" : "receipts"
  const body = await readBody(request, isQuestion ? mostQuestion : 0), headers = isQuestion ? checkLocked(request, body) : {}
  const phone = await checkCaller(request, body)
  if (!(await call<boolean>("agent_open", { p_phone: phone, p_kind: kind, p_most: (request.headers.has("X-Ryme-Telegram") ? mostOfTelegram : mostOfAll)[kind] }))) {
    console.error(`no ${kind} left today, see MOST_CALLS_A_DAY`)
    throw new Refusal("busy", 503)
  }
  const mayPass = isQuestion ? await countAgentCall(phone, most.calls, request.headers.get("X-Message-Start") === "1") : await call<boolean>("agent_fetch", { p_phone: phone, p_kind: kind, p_most: most[kind] })
  // Days end at midnight in Greenwich, in the database too.
  if (!mayPass) return Response.json({ error: "limit", until: new Date((Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000).toISOString() }, { status: 429 })
  // Proofs are free for everybody.
  if (isProof) return pass(path, {}, kind)
  if (!key) throw new Refusal("closed", 503)
  return pass(path, { method: request.method, headers: { ...headers, Authorization: `Bearer ${key}` }, body: isQuestion ? body as BodyInit : undefined }, kind)
})
