import { decodeCbor } from "jsr:@std/cbor@0.1.10"
import { p256 } from "npm:@noble/curves@2.5.0/nist.js"
import { base64, fromBase64, hash, join, same, utf8 } from "./bytes.ts"
import { Certificate } from "./certificate.ts"
import { Refusal } from "./http.ts"

/**
 * Apple's word that a key lives in a real iPhone and belongs to a real copy of the app, checked as Apple describes it in "Validating apps
 * that connect to your server". It says nothing about who holds the phone.
 */
export type Attested = { publicKey: Uint8Array; place: "production" | "development"; /** Not vouched for by anything here. See receipt.ts. */ receipt: Uint8Array | null }

/** "Apple App Attestation Root CA", from apple.com/certificateauthority/private. Its SHA-256 is 1cb9823b...6242c932. */
const appleRoot = fromBase64(
  "MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYwJAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwKQXBwbGUg" +
    "SW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNaFw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlvbiBSb290IENB" +
    "MRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9ybmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdhNbJhFs/Ii2FdCgAH" +
    "GbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9auYen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBSskRBT" +
    "M72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn53O5+FRXgeLhpJ06ysC5PrOy" +
    "AjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijVoyFraWVIyd/dganmrduC1bmTBGwD",
)!

const places = { production: join(utf8("appattest"), new Uint8Array(7)), development: utf8("appattestdevelop") }
/** How a copy may have come onto the phone: TestFlight and the App Store, or Xcode. Only newer phones say it. */
const ways = { production: [2, 4], development: [3] }

/** Runs a check that may trip over anything in what a stranger sent. However it fails, the answer is the same no. */
function only<T>(work: () => T): T {
  try {
    return work()
  } catch {
    throw new Refusal("device", 401)
  }
}

function need(isTrue: boolean): asserts isTrue {
  if (!isTrue) throw new Error("no")
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The way in `extensions`, which newer phones put behind the rest. Nothing there is an older phone. */
function checkWay(extensions: Uint8Array, allowed: number[]): void {
  if (extensions.length === 0) return
  const said = decodeCbor(extensions)
  need(isMap(said))
  const way = said.apple_validation_category_01
  if (way === undefined) return
  need(way instanceof Uint8Array && way.length === 4)
  need(allowed.includes(new DataView(way.buffer, way.byteOffset, 4).getUint32(0, true)))
}

export function checkAttestation(given: {
  attestation: Uint8Array
  /** The name the phone gives its key: the hash of the public half. */
  key: string
  /** The team and the bundle, as in "35Z6P26CBD.com.rymewallet.app". */
  app: string
  clientDataHash: Uint8Array
  now: Date
  allowsDevelopment: boolean
  root?: Uint8Array
  categories?: number[]
}): Attested {
  return only(() => {
    const said = decodeCbor(given.attestation)
    need(isMap(said) && said.fmt === "apple-appattest" && isMap(said.attStmt) && said.authData instanceof Uint8Array)
    const chain = said.attStmt.x5c, data = said.authData
    need(Array.isArray(chain) && chain.length === 2 && chain.every((link) => link instanceof Uint8Array))

    // 1. The chain, from the pinned root down. Two links and no more, so nothing Apple signed for a phone can sign for another.
    const root = new Certificate(given.root ?? appleRoot), [leaf, middle] = chain.map((link) => new Certificate(link as Uint8Array))
    need(middle.isFrom(root) && leaf.isFrom(middle) && middle.isGood(given.now) && leaf.isGood(given.now) && leaf.curve === "P-256")
    // 2 to 4. It was made for this very code.
    need(same(leaf.nonce, hash(data, given.clientDataHash)))
    // 5. The key it vouches for is the one that was named.
    const key = fromBase64(given.key)
    need(key !== null && same(hash(leaf.point), key))
    // 6 to 9. This app, a key that has signed nothing yet, the right place, and the same key again.
    need(data.length >= 164 && same(data.subarray(0, 32), hash(utf8(given.app))))
    const view = new DataView(data.buffer, data.byteOffset)
    need(view.getUint32(33) === 0)
    const place = same(data.subarray(37, 53), places.production) ? "production" : "development"
    need(place === "production" || (given.allowsDevelopment && same(data.subarray(37, 53), places.development)))
    need(view.getUint16(53) === 32 && same(data.subarray(55, 87), key))
    checkWay(data.subarray(164), given.categories ?? ways[place])
    return { publicKey: leaf.point.slice(), place, receipt: said.attStmt.receipt instanceof Uint8Array ? said.attStmt.receipt : null }
  })
}

/** Returns how many times the phone has used its key. The caller makes sure that the same count is never taken twice. */
export function checkAssertion(given: { assertion: Uint8Array; clientData: Uint8Array; publicKey: Uint8Array; app: string }): number {
  return only(() => {
    const said = decodeCbor(given.assertion)
    need(isMap(said) && said.signature instanceof Uint8Array && said.authenticatorData instanceof Uint8Array)
    const data = said.authenticatorData
    need(data.length >= 37 && same(data.subarray(0, 32), hash(utf8(given.app))))
    const nonce = hash(data, hash(given.clientData))
    need(p256.verify(said.signature, hash(nonce), given.publicKey, { prehash: false, format: "der", lowS: false }))
    const counter = new DataView(data.buffer, data.byteOffset).getUint32(33)
    need(counter > 0)
    return counter
  })
}

export const keyName = (publicKey: Uint8Array): string => base64(hash(publicKey))
