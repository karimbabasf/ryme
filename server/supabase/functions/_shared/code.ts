import { hkdf } from "npm:@noble/hashes@2.5.0/hkdf.js"
import { hmac } from "npm:@noble/hashes@2.5.0/hmac.js"
import { sha256 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { base64, fromBase64, join, same, utf8 } from "./bytes.ts"
import { Refusal } from "./http.ts"

/**
 * One-use codes. The server signs each with its own clock in it, so asking for one writes nothing down and nobody can
 * fill the database that way. A code is written down when it is used, and then it can't be used again.
 */
export type Code = { code: string; until: string }

/** Two of this server's machines may be a little apart. */
const life = 5 * 60_000, slack = 10_000, form = /^[A-Za-z0-9+/]{54}==$/

const mark = (secret: string, content: Uint8Array) =>
  hmac(sha256, hkdf(sha256, utf8(secret), undefined, utf8("ryme one-use codes 1"), 32), content).slice(0, 16)

export function makeCode(secret: string, now = Date.now()): string {
  const content = new Uint8Array(24)
  new DataView(content.buffer).setBigUint64(0, BigInt(now))
  crypto.getRandomValues(content.subarray(8))
  return base64(join(content, mark(secret, content)))
}

/** The code, if this server made it in the last five minutes. Whether it was used is the database's to say. */
export function readCode(secret: string, code: string, now = Date.now()): Code {
  const bytes = form.test(code) ? fromBase64(code) : null
  if (!bytes || !same(mark(secret, bytes.slice(0, 24)), bytes.slice(24))) throw new Refusal("code", 401)
  const made = Number(new DataView(bytes.buffer).getBigUint64(0))
  if (made - now > slack || now - made > life) throw new Refusal("code", 401)
  return { code, until: new Date(made + life).toISOString() }
}
