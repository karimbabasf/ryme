import { p256 } from "npm:@noble/curves@2.5.0/nist.js"
import { base64, fromBase64, hash, join, same, utf8 } from "./bytes.ts"
import { Certificate } from "./certificate.ts"
import { app, appleKey } from "./config.ts"
import { Refusal } from "./http.ts"

// How many keys one phone has made for this app in the last 30 days, as Apple counts them ("Assessing fraud risk"). A phone that was tampered with proves
// itself like any other and can make a new key every few seconds, so it comes back as a new phone as often as it likes. Only Apple knows that all of
// them live in the same one. Off until the server has a DeviceCheck key. developer.apple.com/account > Keys makes one.

/** A new install makes one key, and so does a phone that was wiped. */
export const mostKeys = 5

/** "Apple Root CA - G3", from apple.com/certificateauthority. Its SHA-256 is 63343abf...c3653e9179. */
const appleRoot = fromBase64(
  "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTET" +
    "MBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFw" +
    "cGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHc" +
    "FBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr" +
    "MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK" +
    "1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==",
)!

type Element = { tag: number; content: Uint8Array; whole: Uint8Array; inside: Element[] }

function need(isTrue: unknown): asserts isTrue {
  if (!isTrue) throw new Error("receipt")
}

/** BER, the loose form Apple writes receipts in: a length may be left open, and then two zeros end it. Returns where it stopped as well. */
function read(bytes: Uint8Array, at = 0, isOpen = false, depth = 0): [Element[], number] {
  const found: Element[] = []
  need(depth < 12)
  while (at < bytes.length) {
    const start = at, tag = bytes[at++]
    let size = bytes[at++]
    if (isOpen && tag === 0 && size === 0) return [found, at]
    need(size !== undefined && (tag & 0x1F) !== 0x1F)
    if (size === 0x80) {
      const [inside, end] = read(bytes, at, true, depth + 1)
      found.push({ tag, content: bytes.subarray(at, end - 2), whole: bytes.subarray(start, end), inside })
      at = end
      continue
    }
    if (size > 0x80) {
      const count = size & 0x7F
      need(count <= 3)
      size = 0
      for (let index = 0; index < count; index++) size = size * 256 + (bytes[at++] ?? NaN)
    }
    need(at + size <= bytes.length)
    const content = bytes.subarray(at, at + size)
    at += size
    found.push({ tag, content, whole: bytes.subarray(start, at), inside: tag & 0x20 ? read(content, 0, false, depth + 1)[0] : [] })
  }
  need(!isOpen)
  return [found, at]
}

/** A long text comes in pieces. */
const text = (element: Element): Uint8Array => element.tag === 0x24 ? join(...element.inside.map(text)) : element.content
const contains = (whole: Uint8Array, part: Uint8Array) => whole.some((_, at) => at + part.length <= whole.length && same(whole.subarray(at, at + part.length), part))

/** What a receipt says, by the numbers Apple gives its fields, if Apple signed it. Throws if not. */
export function readReceipt(bytes: Uint8Array, now: Date, root = appleRoot): Map<number, Uint8Array> {
  const signed = read(bytes)[0][0].inside[1].inside[0].inside, payload = text(signed[2].inside[1].inside[0])
  const certificates = signed.find((part) => part.tag === 0xA0)!.inside.map((part) => new Certificate(part.whole))
  const signature = signed[signed.length - 1].inside[0].inside.find((part) => part.tag === 0x04)!.content
  const leaf = certificates.find((one) => one.curve === "P-256" && p256.verify(signature, hash(payload), one.point, { prehash: false, format: "der", lowS: false }))
  const middle = certificates.find((one) => leaf?.isFrom(one))
  need(leaf?.isGood(now) && middle?.isGood(now) && middle.isFrom(new Certificate(root)))
  return new Map(read(payload)[0][0].inside.map(({ inside: [number, , value] }) => [number.content.reduce((sum, byte) => sum * 256 + byte, 0), text(value)]))
}

const url64 = (bytes: Uint8Array) => base64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
let token: { text: string; made: number } | null = null

/** Shows Apple whose server this is. Good for an hour, and Apple doesn't want a new one for every call. */
async function makeToken(apple: AppleKey): Promise<string> {
  if (token && Date.now() - token.made < 30 * 60_000) return token.text
  const part = (value: unknown) => url64(utf8(JSON.stringify(value))), made = Date.now()
  const content = `${part({ alg: "ES256", kid: apple.id })}.${part({ iss: app.split(".")[0], iat: Math.floor(made / 1000) })}`
  const secret = fromBase64(apple.key.replace(/-----[^-]+-----|\s/g, ""))
  if (!secret) throw new Error("DEVICECHECK_KEY is not the text of a .p8 file")
  const key = await crypto.subtle.importKey("pkcs8", secret as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(content) as BufferSource)
  token = { text: `${content}.${url64(new Uint8Array(signature))}`, made }
  return token.text
}

export type AppleKey = { key: string; id: string }

/** Refuses a phone that Apple counts more than `mostKeys` on. */
export async function checkKeys(
  given: { receipt: Uint8Array | null; publicKey: Uint8Array; place: "production" | "development" },
  { apple = appleKey, root = appleRoot, now = new Date() }: { apple?: AppleKey | null; root?: Uint8Array; now?: Date } = {},
): Promise<void> {
  if (!apple) return
  const ours = (bytes: Uint8Array) => {
    const said = readReceipt(bytes, now, root)
    need(same(said.get(2) ?? new Uint8Array(), utf8(app)) && contains(said.get(3) ?? new Uint8Array(), given.publicKey))
    return said
  }
  // Nothing in an attestation vouches for the receipt beside it, so it could be somebody else's, or junk that makes Apple stumble.
  try {
    ours(given.receipt!)
  } catch {
    throw new Refusal("device", 401)
  }
  let count: number
  try {
    const answer = await fetch(`https://${given.place === "production" ? "data" : "data-development"}.appattest.apple.com/v1/attestationData`, {
      method: "POST", headers: { Authorization: await makeToken(apple) }, body: base64(given.receipt!), redirect: "error", signal: AbortSignal.timeout(8000),
    })
    const said = await answer.text()
    if (answer.status !== 200) throw new Error(`${answer.status}`)
    count = Number(new TextDecoder().decode(ours(fromBase64(said.trim())!).get(17)) || NaN)
    need(Number.isInteger(count))
  } catch (problem) {
    // The phone's part was good, so this is between Apple and this server. A phone that is turned away makes a new key the next time, so saying no
    // here would run up the count of honest ones. Whoever looks at the log sees it.
    console.error(`no count from Apple: ${problem instanceof Error ? problem.message : problem}`)
    return
  }
  if (count > mostKeys) throw new Refusal("keys", 403)
}
