import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { hkdf } from "npm:@noble/hashes@2.5.0/hkdf.js"
import { hmac } from "npm:@noble/hashes@2.5.0/hmac.js"
import { sha256 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { base64, fromBase64, fromHex, utf8 } from "./bytes.ts"
import { Refusal } from "./http.ts"

/** Telegram signs who somebody is once, when the app opens. Whoever got hold of it could ask the agent in that person's place, so it is good for a day. */
const life = 24 * 3_600_000, slack = 5 * 60_000

/**
 * Who opened the Mini App, by Telegram's own Ed25519 signature for this bot. Comes back as a name that only this server can make out of the
 * person's number, so the database can't say who anybody is on Telegram. It has the form of a phone's name and can't be one: a phone's is the hash of a key.
 */
export function readPerson(initData: string, given: { bot: string; key: string; secret: string; now: number }): string {
  const no = () => new Refusal("device", 401)
  if (initData.length > 4096) throw no()
  const fields = new URLSearchParams(initData), names = [...fields.keys()], signature = fields.get("signature") ?? ""
  if (new Set(names).size !== names.length) throw no()
  const signed = [...fields].filter(([name]) => name !== "hash" && name !== "signature").map(([name, value]) => `${name}=${value}`).sort().join("\n")
  const bytes = /^[\w-]{86}$/.test(signature) ? fromBase64(signature.replaceAll("-", "+").replaceAll("_", "/") + "==") : null
  let isTrue = false
  try {
    isTrue = bytes !== null && ed25519.verify(bytes, utf8(`${given.bot}:WebAppData\n${signed}`), fromHex(given.key), { zip215: false })
  } catch { /* No point on the curve, so nobody signed it. */ }
  if (!isTrue) throw no()
  const at = fields.get("auth_date") ?? "", age = given.now - Number(at) * 1000
  if (!/^\d{9,11}$/.test(at) || age > life || age < -slack) throw no()
  let id: unknown
  try {
    id = JSON.parse(fields.get("user") ?? "").id
  } catch { /* Telegram sends one for everybody who opens the app. */ }
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw no()
  return base64(hmac(sha256, hkdf(sha256, utf8(given.secret), undefined, utf8("ryme telegram names 1"), 32), utf8(String(id))))
}
