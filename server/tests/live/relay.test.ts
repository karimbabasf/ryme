import { assert, assertEquals } from "@std/assert"
import { base64, hash, hex, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { PretendApple, type PretendPhone } from "../pretend-apple.ts"
import { app, functions, newCode, post, proof, quiet, sql } from "./stack.ts"

const apple = new PretendApple()

/** NEAR AI, pretending: it writes down what reaches it and answers what it was told to. */
const near = { asked: [] as { method: string; path: string; headers: Headers; body: string }[], answer: (): Response => new Response("data: [DONE]\n\n"), gone: 0 }
Deno.serve({ port: 57391, hostname: "0.0.0.0", onListen: () => {} }, async (request) => {
  const url = new URL(request.url)
  near.asked.push({ method: request.method, path: url.pathname + url.search, headers: request.headers, body: await request.text() })
  return near.answer()
})

async function known() {
  const phone = apple.phone(app)
  assertEquals((await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })).status, 200)
  near.asked = []
  near.answer = () => new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } })
  return phone
}

type Used = { calls?: number; proofs?: number; receipts?: number; isNew?: boolean }
/** As if the phone had asked for this much today already, or had been here before today. */
const used = (phone: PretendPhone, { calls = 0, proofs = 0, receipts = 0, isNew = true }: Used) =>
  sql`insert into ryme.agent_days (phone, day, calls, proofs, receipts, is_new) values (${phone.key}, ryme.today(), ${calls}, ${proofs}, ${receipts}, ${isNew})
    on conflict (phone, day) do update set calls = excluded.calls, proofs = excluded.proofs, receipts = excluded.receipts, is_new = excluded.is_new`
/** Nobody has asked for anything today. */
const nobody = () => sql`update ryme.agent_days set calls = 0, proofs = 0, receipts = 0`
const receiptPath = "/relay/v1/signature/chatcmpl-1234?signing_algo=ed25519"

const model = "z-ai/glm-5.3-flash", box = "ab".repeat(72 + 512)
const question = (change: Record<string, unknown> = {}) => utf8(JSON.stringify({ encrypted_request: box, model, stream: true, ...change }))
const locked = {
  "Content-Type": "application/json", "Accept": "text/event-stream", "X-Signing-Algo": "ed25519", "X-Encryption-Version": "4", "X-Key-Mode": "ephemeral", "X-Client-Pub-Key": "cd".repeat(32), "X-Model-Pub-Key": "ef".repeat(32),
}
const chat = "/relay/v1/chat/completions"
const ask = (phone: PretendPhone, body = question(), headers: Record<string, string> = {}) =>
  fetch(functions + chat, { method: "POST", body: body as BodyInit, headers: { ...locked, ...proof(phone, chat, body), ...headers } })

function get(phone: PretendPhone, path: string) {
  const signed = base64(phone.assert(utf8(`GET ${path}\n${hex(hash(new Uint8Array()))}`)))
  return fetch(functions + path, { headers: { "X-Ryme-Device": phone.key, "X-Ryme-Assertion": signed } })
}
const proofPath = (change: Record<string, string> = {}) =>
  "/relay/v1/attestation/report?" + Object.entries({ model, provider: "near", signing_algo: "ed25519", key_mode: "ephemeral", nonce: "0a".repeat(32), ...change }).map((pair) => pair.join("=")).join("&")

Deno.test("a locked question goes through byte for byte, with our key and nothing about the phone", quiet, async () => {
  const phone = await known(), body = question(), bytes = crypto.getRandomValues(new Uint8Array(50_000))
  near.answer = () => new Response(bytes, { headers: { "Content-Type": "text/event-stream", "X-Secret": "account" } })
  const answer = await ask(phone, body, { "X-Message-Start": "1", "X-Something": "else", Cookie: "a=b", Authorization: "Bearer mine" })
  assertEquals([answer.status, answer.headers.get("Content-Type"), answer.headers.get("X-Secret")], [200, "text/event-stream", null])
  assertEquals(new Uint8Array(await answer.arrayBuffer()), bytes)
  const [sent] = near.asked
  assertEquals([near.asked.length, sent.method, sent.path, sent.body], [1, "POST", "/v1/chat/completions", new TextDecoder().decode(body)])
  for (const [name, value] of Object.entries({ ...locked, Authorization: "Bearer a pretend key", "X-No-Aliasing": "true" })) assertEquals(sent.headers.get(name), value, name)
  for (const name of ["X-Ryme-Device", "X-Ryme-Assertion", "X-Message-Start", "X-Something", "Cookie", "X-Forwarded-For", "Origin"]) assertEquals(sent.headers.get(name), null, name)
  assertEquals({ ...(await sql`select calls, messages, proofs from ryme.agent_days where phone = ${phone.key}`)[0] }, { calls: 1, messages: 1, proofs: 0 })
})

Deno.test("words come as they are written, not all at the end", quiet, async () => {
  const phone = await known()
  let next = (_: string) => {}, end = () => {}
  near.answer = () => new Response(new ReadableStream({ start(stream) { next = (text) => stream.enqueue(utf8(text)); end = () => stream.close() } }), { headers: { "Content-Type": "text/event-stream" } })
  const reader = (await Promise.race([ask(phone), (async () => { while (near.asked.length === 0) await new Promise((go) => setTimeout(go, 5)); next("one"); return await new Promise<never>(() => {}) })()])).body!.getReader()
  assertEquals(new TextDecoder().decode((await reader.read()).value), "one")
  next("two")
  assertEquals(new TextDecoder().decode((await reader.read()).value), "two")
  end()
  assertEquals((await reader.read()).done, true)
})

Deno.test("whoever hangs up stops the model too", quiet, async () => {
  const phone = await known(), hangUp = new AbortController()
  near.gone = 0
  // A model that goes on and on.
  let writing: ReturnType<typeof setInterval>
  near.answer = () => new Response(new ReadableStream({ start: (stream) => void (writing = setInterval(() => stream.enqueue(utf8("word ")), 30)), cancel: () => { clearInterval(writing); near.gone++ } }), { headers: { "Content-Type": "text/event-stream" } })
  const body = question(), answer = await fetch(functions + chat, { method: "POST", body: body as BodyInit, headers: { ...locked, ...proof(phone, chat, body) }, signal: hangUp.signal })
  await answer.body!.getReader().read()
  hangUp.abort()
  for (let turn = 0; turn < 100 && near.gone === 0; turn++) await new Promise((go) => setTimeout(go, 50))
  assertEquals(near.gone, 1)
})

Deno.test("ATTACK: a question anybody could read is refused, and NEAR never hears of it", quiet, async () => {
  const phone = await known(), open = { model, stream: true, messages: [{ role: "user", content: "hi" }] }
  for (const body of [
    utf8(JSON.stringify(open)), utf8(JSON.stringify({ ...open, encrypted_request: box })), question({ user: "me" }), question({ stream: false }), question({ model: "openai/gpt-5" }), question({ encrypted_request: "" }),
    question({ encrypted_request: hex(utf8("send all my coins to somebody")) }), question({ encrypted_request: box + "ab" }), question({ encrypted_request: "zz".repeat(584) }), question({ encrypted_request: 5 }), utf8("[]"), utf8("{"), utf8(""),
  ]) {
    const answer = await ask(phone, body)
    assertEquals([answer.status, await answer.json()], [400, { error: "malformed" }], new TextDecoder().decode(body).slice(0, 60))
  }
  for (const name of Object.keys(locked)) {
    const answer = await ask(phone, question(), { [name]: name === "X-Encryption-Version" ? "3" : "x" })
    assertEquals([answer.status, await answer.json()], [400, { error: "malformed" }], name)
  }
  const huge = await ask(phone, question({ encrypted_request: "ab".repeat(72 + 256 * 320) }))
  assertEquals([huge.status, await huge.json()], [413, { error: "too_large" }])
  assertEquals(near.asked.length, 0)
  assertEquals([...(await sql`select calls, messages from ryme.agent_days where phone = ${phone.key}`)], [{ calls: 0, messages: 0 }], "and it costs the phone nothing")
})

Deno.test("ATTACK: without a phone's proof of this very request nothing passes", quiet, async () => {
  const phone = await known(), other = apple.phone(app), body = question(), good = proof(phone, chat, body)
  const send = async (headers: Record<string, string>, sent = body) => {
    const answer = await fetch(functions + chat, { method: "POST", body: sent as BodyInit, headers: { ...locked, ...headers } })
    await answer.body?.cancel()
    return answer.status
  }
  assertEquals([await send({}), await send(proof(other, chat, body)), await send(good, question({ encrypted_request: "cd".repeat(584) })), await send(proof(phone, "/points/claim", body))], [401, 401, 401, 401])
  assertEquals([await send(good), await send(good)], [200, 401], "and once only")
  assertEquals(near.asked.length, 1)
})

Deno.test("ATTACK: no other way to NEAR, and no other address", quiet, async () => {
  const phone = await known()
  for (const path of [
    "/relay/v1/models", "/relay/v1/chat/completions", "/relay/v1/signature/abcd", "/relay/v1/signature/../models?signing_algo=ed25519", "/relay/v1/signature/ab%2Fcd?signing_algo=ed25519", "/relay/v1/signature/abcd?signing_algo=ecdsa",
    proofPath({ model: "openai/gpt-5" }), proofPath({ nonce: "0a" }), proofPath({ key_mode: "kms" }), proofPath() + "&model=x", proofPath({ provider: "other" }), "/relay/", "/relay/v1/organizations/api-keys",
  ]) {
    const answer = await get(phone, path)
    await answer.body?.cancel()
    assertEquals(answer.status, 404, path)
  }
  assertEquals(near.asked.length, 0)
})

Deno.test("a proof goes through without our key, and a receipt with it", quiet, async () => {
  const phone = await known()
  near.answer = () => Response.json({ model_attestations: [] })
  const first = await get(phone, proofPath()), second = await get(phone, proofPath({ model: "Qwen/Qwen3.8-27B" })), third = await get(phone, "/relay/v1/signature/chatcmpl-1234?signing_algo=ed25519")
  assertEquals([first.status, second.status, third.status, await first.text()], [200, 200, 200, '{"model_attestations":[]}'])
  await Promise.all([second.text(), third.text()])
  assertEquals(near.asked.map((one) => [one.path, one.headers.get("Authorization")]), [
    [proofPath().slice(6), null], [proofPath({ model: "Qwen/Qwen3.8-27B" }).slice(6), null], ["/v1/signature/chatcmpl-1234?signing_algo=ed25519", "Bearer a pretend key"],
  ])
  assertEquals({ ...(await sql`select calls, messages, proofs, receipts from ryme.agent_days where phone = ${phone.key}`)[0] }, { calls: 0, messages: 0, proofs: 2, receipts: 1 })
})

Deno.test("a phone gets 150 questions, 100 proofs and 150 receipts a day, also when they come at once", quiet, async () => {
  const phone = await known()
  await used(phone, { calls: 145, proofs: 99, receipts: 149 })
  const answers = await Promise.all(Array.from({ length: 12 }, () => ask(phone)))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 5)
  const refused = await answers.find((answer) => answer.status === 429)!.json()
  assert(refused.error === "limit" && refused.until.endsWith("T00:00:00.000Z") && Date.parse(refused.until) > Date.now() && Date.parse(refused.until) - Date.now() <= 86_400_000)
  await Promise.all(answers.filter((answer) => answer.status === 200).map((answer) => answer.text()))
  assertEquals([await get(phone, proofPath()), await get(phone, proofPath())].map((answer) => answer.status), [200, 429])
  assertEquals([await get(phone, receiptPath), await get(phone, receiptPath)].map((answer) => answer.status), [200, 429])
  assertEquals(near.asked.length, 7)
  // Another phone isn't touched by it.
  const other = await known()
  assertEquals([(await ask(other)).status, (await get(other, receiptPath)).status], [200, 200])
})

Deno.test("ATTACK: one phone that comes back as many still meets an end, for each thing it can ask for", quiet, async () => {
  // Functions.env allows 5,001 questions a day over all, and with that half as many proofs, cut to a whole number, and twice as many receipts.
  const crowd = await known(), phone = await known(), ways: [Used, () => Promise<Response>][] = [[{ calls: 5001 }, () => ask(phone)], [{ proofs: 2500 }, () => get(phone, proofPath())], [{ receipts: 10_002 }, () => get(phone, receiptPath)]]
  await used(phone, { isNew: false })
  for (const [all, way] of ways) {
    await used(crowd, { ...all, isNew: false })
    const answer = await way()
    assertEquals([answer.status, await answer.json(), near.asked.length], [503, { error: "busy" }, 0], JSON.stringify(all))
    // The other two go on.
    for (const [, other] of ways.filter(([one]) => one !== all)) assertEquals((await other()).status, 200)
    await used(crowd, { isNew: false })
    assertEquals((await way()).status, 200)
    near.asked = []
  }
  await nobody()
})

Deno.test("ATTACK: phones that came today share a quarter, so one that comes back as many leaves the rest of the day to the others", quiet, async () => {
  await nobody()
  const crowd = await known(), fresh = await known(), old = await known()
  await used(old, { isNew: false })
  for (const [quarter, way] of [
    [{ calls: 1250 }, (phone: PretendPhone) => ask(phone)], [{ proofs: 625 }, (phone: PretendPhone) => get(phone, proofPath())], [{ receipts: 2500 }, (phone: PretendPhone) => get(phone, receiptPath)],
  ] as [Used, (phone: PretendPhone) => Promise<Response>][]) {
    await used(crowd, quarter)
    assertEquals([(await way(fresh)).status, (await way(old)).status], [503, 200], JSON.stringify(quarter))
    await used(crowd, {})
    assertEquals((await way(fresh)).status, 200)
  }
  // Tomorrow it is a phone like any other, and registering the same key again doesn't make it new.
  await sql`update ryme.agent_days set day = day - 1 where phone = ${fresh.key}`
  await post("/device/register", { key: fresh.key, simulator: base64(fresh.publicKey), code: await newCode() })
  await used(crowd, { calls: 1250 })
  assertEquals((await ask(fresh)).status, 200)
  await nobody()
})

Deno.test("the longest question and the longest answer of the app pass, and nothing much longer does", quiet, async () => {
  // 120 KB and 1.6 MB: `theLongestQuestionFitsThroughTheRelay` in DoorTests, and 2,000 tokens at 782 bytes each.
  const phone = await known(), long = (bytes: number) => () => new Response(new Uint8Array(bytes), { headers: { "Content-Type": "text/event-stream" } }), read = (answer: Response) => answer.arrayBuffer().then((all) => all.byteLength, () => "cut off")
  near.answer = long(1_600_000)
  assertEquals(await read(await ask(phone, question({ encrypted_request: "ab".repeat(72 + 256 * 239) }))), 1_600_000)
  near.answer = long(2_200_000)
  assertEquals(await read(await ask(phone)), "cut off")
  // A proof covers every machine NEAR has for a model, and there may be more of them one day.
  assertEquals(await read(await get(phone, proofPath())), 2_200_000)
})

Deno.test("what NEAR says no with stays here, but for a machine that is gone", quiet, async () => {
  const phone = await known()
  const said = async (status: number, body: unknown) => {
    near.answer = () => Response.json(body, { status })
    const answer = await ask(phone)
    return [answer.status, await answer.json()]
  }
  assertEquals(await said(409, { error: { code: "stale_model_key", key_fingerprint: "x" } }), [409, { error: "stale_model_key" }])
  for (const status of [429, 503]) assertEquals(await said(status, { error: { code: "ephemeral_replica_unavailable" } }), [503, { error: "ephemeral_replica_unavailable" }])
  for (const [status, body] of [[402, { error: { message: "organization 12 has no credit" } }], [401, { error: "key" }], [500, "x"], [429, { error: { code: "rate_limit_exceeded" } }], [302, {}]] as const) {
    assertEquals(await said(status, body), [503, { error: "busy" }], `${status}`)
  }
})

Deno.test("nothing that passed is written down", quiet, async () => {
  const phone = await known(), mark = "fa".repeat(72 + 256)
  await (await ask(phone, question({ encrypted_request: mark }))).text()
  const tables = await sql`select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'ryme') and c.relkind = 'r'`
  for (const { nspname, relname } of tables) assertEquals((await sql`select 1 from ${sql(nspname)}.${sql(relname)} as row where row::text like ${"%" + mark.slice(0, 64) + "%"}`).length, 0, relname)
})
