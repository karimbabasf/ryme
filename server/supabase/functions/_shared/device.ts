import { type Attested, checkAssertion, checkAttestation, keyName } from "./attest.ts"
import { fromBase64, fromHex, hash, hex, utf8 } from "./bytes.ts"
import { readCode } from "./code.ts"
import { allowsDevelopment, allowsSimulator, app, bot, telegramKey } from "./config.ts"
import { call, secretKey } from "./db.ts"
import { Refusal, signedPath } from "./http.ts"
import { checkKeys } from "./receipt.ts"
import { readPerson } from "./telegram.ts"

const keyForm = /^[A-Za-z0-9+/]{43}=$/

/** Takes in a phone Apple vouches for, with a fresh code. */
export async function registerPhone(given: { key: string; code: string; attestation?: string; simulator?: string }): Promise<void> {
  const code = readCode(secretKey, given.code), bytes = fromBase64(given.attestation ?? given.simulator ?? "")
  if (!keyForm.test(given.key) || !bytes) throw new Refusal("device", 401)
  let publicKey = bytes, place: string = "simulator", found: Attested | undefined
  if (given.attestation !== undefined) {
    found = checkAttestation({
      attestation: bytes, key: given.key, app, clientDataHash: hash(utf8(given.code)), now: new Date(), allowsDevelopment,
    })
    ;[publicKey, place] = [found.publicKey, found.place]
  } else if (!allowsSimulator || bytes.length !== 65 || keyName(bytes) !== given.key) {
    throw new Refusal("device", 401)
  }
  // Used up before Apple is asked, so one good attestation can't be played back to ask it again and again.
  await call("code_use", { p_code: code.code, p_until: code.until })
  if (found) await checkKeys(found)
  await call("phone_add", { p_id: given.key, p_public_key: hex(publicKey), p_place: place })
}

/** A key never changes, so each is read once for as long as this copy of the function lives. */
const known = new Map<string, Uint8Array>()

async function publicKey(id: string): Promise<Uint8Array> {
  const seen = known.get(id)
  if (seen) return seen
  const found = await call<string | null>("phone_key", { p_id: id })
  if (!found) throw new Refusal("device", 401)
  if (known.size > 5000) known.clear()
  known.set(id, fromHex(found))
  return known.get(id)!
}

/**
 * The phone this request comes from, if a real copy of the app on a known phone signed exactly this method, path and body, and signed it
 * once. Anything else is a 401 "device": the phone registers again, or goes without where that is allowed.
 */
export async function checkDevice(request: Request, body: Uint8Array): Promise<string> {
  const id = request.headers.get("X-Ryme-Device") ?? "", assertion = fromBase64(request.headers.get("X-Ryme-Assertion") ?? "")
  if (!keyForm.test(id) || !assertion) throw new Refusal("device", 401)
  const clientData = utf8(`${request.method} ${signedPath(request)}\n${hex(hash(body))}`)
  const counter = checkAssertion({ assertion, clientData, publicKey: await publicKey(id), app })
  if (!(await call<boolean>("phone_use", { p_id: id, p_counter: counter }))) throw new Refusal("device", 401)
  return id
}

/** Telegram numbers become names with a secret of their own, so that rotating the project's key after a leak doesn't make everybody new, and that key can't turn names back. */
const namesKey = Deno.env.get("TELEGRAM_NAMES_KEY") ?? ""

/**
 * The phone a request comes from: an iPhone by Apple's proof, or somebody in the Telegram app by Telegram's signature. Both are one "phone" with the same
 * limits from here on. Telegram's is good for every request of a day and not tied to this one, so it only opens what costs us something, never anything of a wallet.
 */
export async function checkCaller(request: Request, body: Uint8Array): Promise<string> {
  const said = request.headers.get("X-Ryme-Telegram")
  if (said === null) return checkDevice(request, body)
  if (request.headers.has("X-Ryme-Device")) throw new Refusal("device", 401)
  if (namesKey.length < 32) throw new Error("TELEGRAM_NAMES_KEY is not set")
  const name = readPerson(said, { bot, key: telegramKey, secret: namesKey, now: Date.now() })
  // Every time, and not once for each copy of the function: a row that was cleared away must never be taken for one that is there.
  await call("phone_add", { p_id: name, p_public_key: null, p_place: "telegram" })
  return name
}

/** Counts one call to the model. False once this phone has had `most` of them today. `starts` marks the first call of a message. */
export function countAgentCall(phone: string, most = 150, starts = false): Promise<boolean> {
  return call<boolean>("agent_call", { p_phone: phone, p_most: most, p_starts: starts })
}

