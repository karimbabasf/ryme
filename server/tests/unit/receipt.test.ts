import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { decodeCbor } from "jsr:@std/cbor@0.1.10"
import { fromBase64, hash, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { Refusal } from "../../supabase/functions/_shared/http.ts"
import { checkKeys, mostKeys, readReceipt } from "../../supabase/functions/_shared/receipt.ts"
import { PretendApple } from "../pretend-apple.ts"

const app = "35Z6P26CBD.com.rymewallet.app", apple = new PretendApple(), now = new Date()
const words = (bytes?: Uint8Array) => new TextDecoder().decode(bytes)

// A real one: it comes with the attestation in Apple's own guide, from 21 April 2026.
const real = (decodeCbor(fromBase64(Deno.readTextFileSync(new URL("../fixtures/apple-attestation.txt", import.meta.url)).trim())!) as { attStmt: { receipt: Uint8Array; x5c: Uint8Array[] } }).attStmt
const then = new Date("2026-04-21T18:13:12Z")

Deno.test("Apple's own receipt is read and its signature holds", () => {
  const said = readReceipt(real.receipt, then)
  assertEquals([2, 6, 7, 12, 21].map((field) => words(said.get(field))), ["1234567890.com.example.myapp", "ATTEST", "production", "2026-04-21T18:13:12.153Z", "2026-07-20T18:13:12.153Z"])
  assertEquals([said.get(3), said.has(17)], [real.x5c[0], false], "the key it is about, and no count yet")
})

Deno.test("ATTACK a receipt with one byte changed, cut short, out of time or under another root", () => {
  const good = readReceipt(real.receipt, then)
  for (let at = 0; at < real.receipt.length; at += 23) {
    const bent = real.receipt.slice()
    bent[at] ^= 1
    // Some bytes say nothing, such as the version of the list. Whatever is still read is still word for word what Apple signed.
    let said
    try {
      said = readReceipt(bent, then)
    } catch { /* Refused. */ }
    if (said) assertEquals(said, good, `${at}`)
  }
  for (const size of [0, 1, 2, 100, 2000, real.receipt.length - 80]) assertThrows(() => readReceipt(real.receipt.slice(0, size), then))
  assertThrows(() => readReceipt(real.receipt, new Date("2040-01-01")))
  assertThrows(() => readReceipt(real.receipt, then, apple.root))
  assertThrows(() => readReceipt(new Uint8Array(30_000).fill(0x30), then))
  assertThrows(() => readReceipt(new Uint8Array(30_000).map((_, at) => at % 2 ? 0x80 : 0x30), then))
})

/** A key for Apple's service like the one the owner downloads, and what Apple would check with it. */
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
const written = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))))
const key = { id: "ABC123DEFG", key: `-----BEGIN PRIVATE KEY-----\n${written.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n` }

/** Asks about a phone with `answer` in Apple's place. Returns what reached Apple. */
async function ask(phone: ReturnType<PretendApple["phone"]>, answer: () => Response | Promise<Response>, change: { receipt?: Uint8Array | null; place?: "production" | "development"; off?: boolean } = {}) {
  const asked: { url: string; init: RequestInit }[] = [], [usual, said] = [globalThis.fetch, console.error]
  globalThis.fetch = (url, init) => {
    asked.push({ url: String(url), init: init! })
    return Promise.resolve().then(answer)
  }
  const log: string[] = []
  console.error = (line) => void log.push(line)
  try {
    const receipt = change.receipt === undefined ? apple.receipt({ 2: app, 3: phone.publicKey, 6: "ATTEST" }) : change.receipt
    await checkKeys({ receipt, publicKey: phone.publicKey, place: change.place ?? "production" }, { apple: change.off ? null : key, root: apple.root, now })
  } finally {
    ;[globalThis.fetch, console.error] = [usual, said]
  }
  return { asked, log, receipt: change.receipt }
}
const counted = (publicKey: Uint8Array, count: string, more = {}) => () => new Response(btoa(String.fromCharCode(...apple.receipt({ 2: app, 3: publicKey, 6: "RECEIPT", 17: count, ...more }))))

Deno.test("up to five keys on a phone in 30 days are fine, the sixth is refused", async () => {
  const phone = apple.phone(app)
  for (let count = 1; count <= mostKeys; count++) assertEquals((await ask(phone, counted(phone.publicKey, `${count}`))).log, [])
  for (const count of ["6", "40"]) {
    const refusal = await assertRejects(() => ask(phone, counted(phone.publicKey, count)), Refusal)
    assertEquals([refusal.word, refusal.status], ["keys", 403])
  }
})

Deno.test("Apple gets the receipt as it is, and a token its DeviceCheck key vouches for", async () => {
  const phone = apple.phone(app), receipt = apple.receipt({ 2: app, 3: phone.publicKey, 6: "ATTEST" })
  for (const [place, host] of [["production", "data"], ["development", "data-development"]] as const) {
    const { asked: [{ url, init }] } = await ask(phone, counted(phone.publicKey, "1"), { receipt, place })
    assertEquals([url, init.method, fromBase64(init.body as string)], [`https://${host}.appattest.apple.com/v1/attestationData`, "POST", receipt])
    const token = new Headers(init.headers).get("Authorization")!, [head, claims, signature] = token.split("."), plain = (part: string) => atob(part.replaceAll("-", "+").replaceAll("_", "/"))
    assertEquals(JSON.parse(plain(head)), { alg: "ES256", kid: "ABC123DEFG" })
    const { iss, iat } = JSON.parse(plain(claims))
    assert(iss === "35Z6P26CBD" && Math.abs(Date.now() / 1000 - iat) < 5)
    const signed = Uint8Array.from(plain(signature), (letter) => letter.charCodeAt(0)) as BufferSource
    assert(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, signed, utf8(`${head}.${claims}`) as BufferSource))
  }
})

Deno.test("ATTACK somebody else's receipt, another app's, a home-made one, junk or none: refused before Apple hears of it", async () => {
  const phone = apple.phone(app), other = apple.phone(app), thief = hash(utf8("a key of his own"))
  for (const receipt of [
    apple.receipt({ 2: app, 3: other.publicKey }), apple.receipt({ 2: "1234567890.com.example.myapp", 3: phone.publicKey }), apple.receipt({ 3: phone.publicKey }), apple.receipt({ 2: app }),
    apple.receipt({ 2: app, 3: phone.publicKey }, thief), new PretendApple().receipt({ 2: app, 3: phone.publicKey }), utf8("receipt"), new Uint8Array(), null,
  ]) {
    let asked = 0
    const refusal = await assertRejects(() => ask(phone, () => { asked++; return new Response() }, { receipt }), Refusal)
    assertEquals([refusal.word, refusal.status, asked], ["device", 401, 0])
  }
})

Deno.test("when Apple doesn't answer, or nobody can read it, honest phones still come in and the log says so", async () => {
  const phone = apple.phone(app), answers: [string, () => Response][] = [
    ["away", () => { throw new TypeError("network") }], ...[304, 400, 401, 404, 429, 500, 503].map((status) => [`${status}`, () => new Response(null, { status })] as [string, () => Response]),
    ["html", () => new Response("<html>")], ["empty", () => new Response("")], ["another phone", counted(apple.phone(app).publicKey, "1")], ["no number", counted(phone.publicKey, "many")], ["no count", counted(phone.publicKey, "")],
  ]
  for (const [name, answer] of answers) {
    const { asked, log } = await ask(phone, answer)
    assert(asked.length === 1 && log.length === 1 && log[0].startsWith("no count from Apple"), name)
  }
})

Deno.test("without a DeviceCheck key nobody is asked and nobody is turned away", async () => {
  const phone = apple.phone(app)
  for (const receipt of [undefined, null, utf8("receipt")]) assertEquals((await ask(phone, () => new Response(), { receipt, off: true })).asked, [])
})
