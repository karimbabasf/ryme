// A made-up App Attest: the same shapes as Apple's, under a root of its own, so every way to cheat can be tried.
import { encodeCbor } from "jsr:@std/cbor@0.1.10"
import { p256, p384 } from "npm:@noble/curves@2.5.0/nist.js"
import { sha256, sha384 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { base64, hash, join, utf8 } from "../supabase/functions/_shared/bytes.ts"

const length = (size: number) => size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255]
const der = (tag: number, ...parts: Uint8Array[]) => {
  const content = join(...parts)
  return join(Uint8Array.from([tag, ...length(content.length)]), content)
}
const bytes = (...values: number[]) => Uint8Array.from(values)
const bits = (content: Uint8Array) => der(0x03, bytes(0), content)
const oid = { key: [0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01], p256: [0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07], p384: [0x2B, 0x81, 0x04, 0x00, 0x22],
  sha256: [0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x02], sha384: [0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x03], ca: [0x55, 0x1D, 0x13],
  nonce: [0x2A, 0x86, 0x48, 0x86, 0xF7, 0x63, 0x64, 0x08, 0x02] }
const name = (text: string) => der(0x30, der(0x31, der(0x30, der(0x06, bytes(0x55, 0x04, 0x03)), der(0x0C, utf8(text)))))
const time = (date: Date) => der(0x17, utf8(date.toISOString().replace(/[-:T]|\.\d+/g, "").slice(2)))
const extension = (id: number[], value: Uint8Array) => der(0x30, der(0x06, bytes(...id)), der(0x04, value))

type Signer = { name: string; key: Uint8Array; hash: "sha256" | "sha384"; isSmall?: boolean }
export type Wishes = Partial<{
  app: string; place: string; counter: number; credential: Uint8Array; category: number; from: Date; until: Date; isAuthority: boolean; chain: (leaf: Uint8Array, middle: Uint8Array) => Uint8Array[]
  middleSignedBy: Uint8Array; format: string
}>

function certificate(subject: string, point: Uint8Array, curve: number[], signer: Signer, extensions: Uint8Array[], from: Date, until: Date): Uint8Array {
  const algorithm = der(0x30, der(0x06, bytes(...oid[signer.hash])))
  const body = der(0x30, der(0xA0, der(0x02, bytes(2))), der(0x02, bytes(7)), algorithm, name(signer.name), der(0x30, time(from), time(until)), name(subject),
    der(0x30, der(0x30, der(0x06, bytes(...oid.key)), der(0x06, bytes(...curve))), bits(point)), der(0xA3, der(0x30, ...extensions)))
  const digest = signer.hash === "sha256" ? sha256(body) : sha384(body)
  return der(0x30, body, algorithm, bits((signer.isSmall ? p256 : p384).sign(digest, signer.key, { prehash: false, format: "der" })))
}

export class PretendApple {
  private readonly rootKey = p384.utils.randomSecretKey()
  private readonly middleKey = p384.utils.randomSecretKey()
  readonly root: Uint8Array

  constructor(private readonly now = new Date()) {
    this.root = certificate("Root", p384.getPublicKey(this.rootKey, false), oid.p384, { name: "Root", key: this.rootKey, hash: "sha384" },
      [extension(oid.ca, der(0x30, der(0x01, bytes(255))))], this.day(-30), this.day(30))
  }

  private day(count: number) { return new Date(this.now.getTime() + count * 86_400_000) }

  phone(app: string) { return new PretendPhone(this, app) }

  private readonly counterKey = p256.utils.randomSecretKey()
  private readonly signerKey = p256.utils.randomSecretKey()

  /** A receipt as Apple writes one: lengths left open, the text in two pieces, and fields by their number. `signedBy` is for somebody who isn't Apple. */
  receipt(fields: Record<number, string | Uint8Array>, signedBy: Uint8Array = this.signerKey): Uint8Array {
    const open = (tag: number, ...parts: Uint8Array[]) => join(bytes(tag, 0x80), ...parts, bytes(0, 0))
    const payload = der(0x31, ...Object.entries(fields).map(([number, value]) =>
      der(0x30, der(0x02, bytes(Number(number))), der(0x02, bytes(1)), der(0x04, typeof value === "string" ? utf8(value) : value))))
    const authority = [extension(oid.ca, der(0x30, der(0x01, bytes(255))))]
    const middle = certificate("Counter", p256.getPublicKey(this.counterKey, false), oid.p256, { name: "Root", key: this.rootKey, hash: "sha384" }, authority, this.day(-20), this.day(20))
    const leaf = certificate("Receipts", p256.getPublicKey(this.signerKey, false), oid.p256, { name: "Counter", key: this.counterKey, hash: "sha256", isSmall: true }, [], this.day(-10), this.day(10))
    const data = [0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x07], signature = p256.sign(sha256(payload), signedBy, { prehash: false, format: "der" })
    const content = open(0x30, der(0x06, bytes(...data, 1)), open(0xA0, open(0x24, der(0x04, payload.subarray(0, 100)), der(0x04, payload.subarray(100)))))
    const signer = der(0x31, der(0x30, der(0x02, bytes(1)), der(0x30, name("Counter"), der(0x02, bytes(7))), der(0x30, der(0x06, bytes(...oid.sha256))), der(0x30, der(0x06, bytes(...oid.sha256))), der(0x04, signature)))
    return open(0x30, der(0x06, bytes(...data, 2)), open(0xA0, open(0x30, der(0x02, bytes(1)), der(0x31), content, open(0xA0, leaf, middle), signer)))
  }

  attest(publicKey: Uint8Array, app: string, clientDataHash: Uint8Array, wishes: Wishes = {}): Uint8Array {
    const id = wishes.credential ?? hash(publicKey), place = new Uint8Array(16)
    place.set(utf8(wishes.place ?? "appattest"))
    const counter = new Uint8Array(4)
    new DataView(counter.buffer).setUint32(0, wishes.counter ?? 0)
    const category = new Uint8Array(4)
    category[0] = wishes.category ?? 4
    const authData = join(hash(utf8(wishes.app ?? app)), bytes(0x40), counter, place, bytes(0, 32), id, new Uint8Array(77),
      encodeCbor({ apple_bundle_version_01: "1", apple_validation_category_01: category }))
    const nonce = hash(authData, clientDataHash)
    const middle = certificate("Middle", p384.getPublicKey(this.middleKey, false), oid.p384, { name: "Root", key: wishes.middleSignedBy ?? this.rootKey, hash: "sha384" },
      [extension(oid.ca, der(0x30, der(0x01, bytes(wishes.isAuthority === false ? 0 : 255))))], this.day(-20), this.day(20))
    const leaf = certificate("Leaf", publicKey, oid.p256, { name: "Middle", key: this.middleKey, hash: "sha256" },
      [extension(oid.nonce, der(0x30, der(0xA1, der(0x04, nonce))))], wishes.from ?? this.day(-1), wishes.until ?? this.day(2))
    return encodeCbor({ fmt: wishes.format ?? "apple-appattest", attStmt: { x5c: wishes.chain?.(leaf, middle) ?? [leaf, middle], receipt: utf8("receipt") }, authData })
  }
}

export class PretendPhone {
  private readonly secret = p256.utils.randomSecretKey()
  readonly publicKey = p256.getPublicKey(this.secret, false)
  readonly key = base64(hash(this.publicKey))
  counter = 0

  constructor(private readonly apple: PretendApple, private readonly app: string) {}

  attest(clientDataHash: Uint8Array, wishes?: Wishes) { return this.apple.attest(this.publicKey, this.app, clientDataHash, wishes) }

  assert(clientData: Uint8Array, counter = ++this.counter, app = this.app, extra = new Uint8Array(0)): Uint8Array {
    const count = new Uint8Array(4)
    new DataView(count.buffer).setUint32(0, counter)
    const authenticatorData = join(hash(utf8(app)), bytes(0x40), count, extra)
    const nonce = hash(authenticatorData, hash(clientData))
    return encodeCbor({ signature: p256.sign(hash(nonce), this.secret, { prehash: false, format: "der" }), authenticatorData })
  }
}
