import { assertEquals } from "@std/assert"
import { base64, hash, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { PretendApple } from "../pretend-apple.ts"
import { app, newCode, post, proof, quiet, sql } from "./stack.ts"

const apple = new PretendApple()

/** A phone this server knows. Only the local server takes one Apple never saw. */
async function known() {
  const phone = apple.phone(app)
  const answer = await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })
  assertEquals(answer.status, 200, JSON.stringify(answer.body))
  return phone
}

Deno.test("a phone is taken in once, with a code of this server", quiet, async () => {
  const phone = apple.phone(app), code = await newCode(), body = { key: phone.key, simulator: base64(phone.publicKey), code }
  assertEquals((await post("/device/register", body)).status, 200)
  assertEquals(await post("/device/register", body), { status: 401, body: { error: "code" } })
  assertEquals({ ...(await sql`select place, counter from ryme.phones where id = ${phone.key}`)[0] }, { place: "simulator", counter: "0" })
})

Deno.test("an attestation under any root but Apple's is refused", quiet, async () => {
  const phone = apple.phone(app), code = await newCode()
  const answer = await post("/device/register", { key: phone.key, attestation: base64(phone.attest(hash(utf8(code)))), code })
  assertEquals(answer, { status: 401, body: { error: "device" } })
  assertEquals((await sql`select 1 from ryme.phones where id = ${phone.key}`).length, 0)
})

Deno.test("a request of a known phone goes through once", quiet, async () => {
  const phone = await known(), body = utf8("{}"), headers = proof(phone, "/device/check", body)
  assertEquals((await post("/device/check", body, headers)).status, 200)
  assertEquals(await post("/device/check", body, headers), { status: 401, body: { error: "device" } })
})

Deno.test("requests that overtake each other on the way all count, each once", quiet, async () => {
  const phone = await known(), body = utf8("{}")
  const all = Array.from({ length: 20 }, () => proof(phone, "/device/check", body))
  const answers = await Promise.all([...all.toReversed(), ...all].map((headers) => post("/device/check", body, headers)))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 20)
  assertEquals(answers.filter((answer) => answer.status === 401).length, 20)
})

Deno.test("an old count is refused once the phone is far ahead", quiet, async () => {
  const phone = await known(), body = utf8("{}"), send = async (counter: number) => (await post("/device/check", body, proof(phone, "/device/check", body, counter))).status
  assertEquals([await send(500), await send(400), await send(499), await send(499), await send(5_000_000), await send(500)], [200, 401, 200, 401, 200, 401])
})

Deno.test("another body, path or phone is refused", quiet, async () => {
  const phone = await known(), other = apple.phone(app), body = utf8("{}")
  assertEquals((await post("/device/check", utf8('{"a":1}'), proof(phone, "/device/check", body))).status, 401)
  assertEquals((await post("/device/check?x=1", body, proof(phone, "/device/check", body))).status, 401)
  assertEquals((await post("/device/check", body, proof(other, "/device/check", body))).status, 401)
  assertEquals((await post("/device/check", body, { ...proof(other, "/device/check", body), "X-Ryme-Device": phone.key })).status, 401)
  assertEquals((await post("/device/check", body)).status, 401)
})

Deno.test("a phone's calls to the agent stop at the day's limit, also when they come at once", quiet, async () => {
  const phone = await known()
  const calls = await Promise.all(Array.from({ length: 30 }, (_, at) => sql`select public.agent_call(${phone.key}, 12, ${at % 3 === 0}) as ok`))
  assertEquals(calls.filter((rows) => rows[0].ok).length, 12)
  assertEquals((await sql`select calls from ryme.agent_days where phone = ${phone.key}`)[0].calls, 12)
})

Deno.test("too much, or something else than JSON, is refused at the door", quiet, async () => {
  assertEquals(await post("/device/register", new Uint8Array(40_000).fill(32)), { status: 413, body: { error: "too_large" } })
  for (const bad of ["", "{", "[]", "null", "1", '{"key":1}', '{"code":"x","key":"y","more":1}']) {
    assertEquals((await post("/device/register", utf8(bad))).body.error, "malformed", bad)
  }
})
