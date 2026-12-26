import { p256, p384 } from "npm:@noble/curves@2.5.0/nist.js"
import { sha256, sha384 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { hex, same } from "./bytes.ts"

/** As much of X.509 as Apple's App Attest needs, and nothing that it doesn't. Everything throws on what it doesn't know. */
type Element = { tag: number; content: Uint8Array; whole: Uint8Array }

/** Every DER element in these bytes. Lengths have to be written the one right way and end exactly at the end. */
function elements(bytes: Uint8Array): Element[] {
  const found: Element[] = []
  let at = 0
  while (at < bytes.length) {
    const start = at, tag = bytes[at++]
    let length = bytes[at++]
    if ((tag & 0x1F) === 0x1F || length === undefined) throw new Error("der")
    if (length >= 0x80) {
      const count = length & 0x7F
      if (count === 0 || count > 2) throw new Error("der")
      length = 0
      for (let index = 0; index < count; index++) length = length * 256 + (bytes[at++] ?? NaN)
      if (!(length >= (count === 1 ? 0x80 : 0x100))) throw new Error("der")
    }
    if (at + length > bytes.length) throw new Error("der")
    found.push({ tag, content: bytes.subarray(at, at + length), whole: bytes.subarray(start, at + length) })
    at += length
  }
  return found
}

function inside(element: Element | undefined, tag: number): Element[] {
  if (element?.tag !== tag) throw new Error("der")
  return elements(element.content)
}

function plain(element: Element | undefined, tag: number): Uint8Array {
  if (element?.tag !== tag) throw new Error("der")
  return element.content
}

/** A bit string of whole bytes. */
function bits(element: Element | undefined): Uint8Array {
  const content = plain(element, 0x03)
  if (content[0] !== 0) throw new Error("der")
  return content.subarray(1)
}

/** "260420181312Z", or with four digits for the year. */
function date(element: Element | undefined): number {
  const text = new TextDecoder().decode(element?.content), short = element?.tag === 0x17
  const parts = (short ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/).exec(text)?.slice(1).map(Number)
  if (!parts || (!short && element?.tag !== 0x18)) throw new Error("der")
  const [year, month, day, hour, minute, second] = parts
  return Date.UTC(short ? year + (year < 50 ? 2000 : 1900) : year, month - 1, day, hour, minute, second)
}

const ecKey = "2a8648ce3d0201", curves: Record<string, [string, number]> = { "2a8648ce3d030107": ["P-256", 65], "2b81040022": ["P-384", 97] }
const digests: Record<string, (message: Uint8Array) => Uint8Array> = { "2a8648ce3d040302": sha256, "2a8648ce3d040303": sha384 }

export class Certificate {
  readonly issuer: Uint8Array
  readonly subject: Uint8Array
  readonly from: number
  readonly until: number
  readonly curve: string
  /** The public key as X9.62 writes it, uncompressed. */
  readonly point: Uint8Array
  private readonly body: Uint8Array
  private readonly signature: Uint8Array
  private readonly digest: (message: Uint8Array) => Uint8Array
  private readonly extensions = new Map<string, Uint8Array>()

  constructor(bytes: Uint8Array) {
    const [whole, ...more] = elements(bytes)
    const [body, algorithm, signature, ...rest] = inside(whole, 0x30)
    if (more.length || rest.length) throw new Error("der")
    const named = hex(plain(inside(algorithm, 0x30)[0], 0x06))
    if (!digests[named]) throw new Error("algorithm")
    ;[this.body, this.signature, this.digest] = [body.whole, bits(signature), digests[named]]

    const [version, , inner, issuer, life, subject, key, ...optional] = inside(body, 0x30)
    if (version?.tag !== 0xA0 || !same(inner.whole, algorithm.whole)) throw new Error("der")
    ;[this.issuer, this.subject] = [issuer.whole, subject.whole]
    const [from, until] = inside(life, 0x30)
    ;[this.from, this.until] = [date(from), date(until)]

    const [kind, point] = inside(key, 0x30), [family, curve] = inside(kind, 0x30)
    const known = curves[hex(plain(curve, 0x06))]
    if (hex(plain(family, 0x06)) !== ecKey || !known) throw new Error("key")
    ;[this.curve, this.point] = [known[0], bits(point)]
    if (this.point.length !== known[1] || this.point[0] !== 4) throw new Error("key")

    const listed = optional.find((element) => element.tag === 0xA3)
    for (const entry of listed ? inside(inside(listed, 0xA3)[0], 0x30) : []) {
      const parts = inside(entry, 0x30), id = hex(plain(parts[0], 0x06))
      if (this.extensions.has(id)) throw new Error("der")
      this.extensions.set(id, plain(parts[parts.length - 1], 0x04))
    }
  }

  /** Whether `authority` signed this one, is named as its issuer and may sign others. */
  isFrom(authority: Certificate): boolean {
    return authority.maySign && same(this.issuer, authority.subject) &&
      (authority.curve === "P-384" ? p384 : p256).verify(this.signature, this.digest(this.body), authority.point, { prehash: false, format: "der", lowS: false })
  }

  isGood(now: Date): boolean {
    return this.from <= now.getTime() && now.getTime() <= this.until
  }

  private get maySign(): boolean {
    const limits = this.extensions.get("551d13")
    if (!limits) return false
    const first = inside(elements(limits)[0], 0x30)[0]
    return first?.tag === 0x01 && first.content.length === 1 && first.content[0] === 0xFF
  }

  /** The hash Apple put in: a lone octet string in a sequence. */
  get nonce(): Uint8Array {
    const value = this.extensions.get("2a864886f763640802")
    if (!value) throw new Error("nonce")
    const [only, ...more] = inside(elements(value)[0], 0x30)
    if (more.length) throw new Error("der")
    return plain(inside(only, 0xA1)[0], 0x04)
  }
}
