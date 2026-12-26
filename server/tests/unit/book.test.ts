import { assertEquals, assertThrows } from "@std/assert"
import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { hkdf } from "npm:@noble/hashes@2.5.0/hkdf.js"
import { pbkdf2 } from "npm:@noble/hashes@2.5.0/pbkdf2.js"
import { sha256, sha512 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { base64, fromBase64, fromHex, hex, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { Refusal } from "../../supabase/functions/_shared/http.ts"
import { bookText, checkBook, checkRequest, requestText } from "../../supabase/functions/_shared/sign.ts"

// The book of moves at the server's door: a request is good only by the key the book is named by, for its own path and body. And the values every side is
// held to, worked out once more here.
const vectors = JSON.parse(Deno.readTextFileSync(new URL("../fixtures/book-vectors.json", import.meta.url)))
const refused = (work: () => unknown, word: string) => assertEquals(assertThrows(work, Refusal).word, word)
const { path, body, signature } = vectors.request, book: string = vectors.book.id

Deno.test("the book's request from the shared values passes, and nothing changed in it does", () => {
  checkBook({ path, body: utf8(body), book, signature })
  refused(() => checkBook({ path: "/book/put", body: utf8(body), book, signature }), "signature")
  refused(() => checkBook({ path, body: utf8(body.replace('"0"', '"1"')), book, signature }), "signature")
  refused(() => checkBook({ path, body: utf8(body), book: hex(ed25519.getPublicKey(ed25519.utils.randomSecretKey())), signature }), "signature")
  for (const bad of ["", "AAAA", base64(new Uint8Array(64)), signature.slice(0, -4) + "AAA="]) refused(() => checkBook({ path, body: utf8(body), book, signature: bad }), "signature")
})

Deno.test("a book request is no points request and a points request no book request, also under one key", () => {
  const secret = ed25519.utils.randomSecretKey(), key = hex(ed25519.getPublicKey(secret)), bytes = utf8(body)
  const asBook = base64(ed25519.sign(utf8(bookText(path, bytes)), secret)), asPoints = base64(ed25519.sign(utf8(requestText(path, bytes)), secret))
  checkBook({ path, body: bytes, book: key, signature: asBook })
  refused(() => checkBook({ path, body: bytes, book: key, signature: asPoints }), "signature")
  refused(() => checkRequest({ path, body: bytes, key, signature: asBook }), "signature")
})

Deno.test("a book named by a key of small order, which would say yes to anything, opens nothing", () => {
  for (const weak of ["01" + "00".repeat(31), "ec" + "ff".repeat(30) + "7f", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "00".repeat(32)]) {
    refused(() => checkBook({ path, body: utf8(body), book: weak, signature: base64(Uint8Array.from([1, ...new Array(63).fill(0)])) }), "signature")
  }
})

Deno.test("the shared values come out the same here: seed, points key, book keys, the sealed record", async () => {
  const seed = pbkdf2(sha512, vectors.words, "mnemonic", { c: 2048, dkLen: 64 }), points = hkdf(sha256, seed, undefined, utf8("ryme points 1"), 32)
  assertEquals([hex(seed), hex(points), hex(ed25519.getPublicKey(points))], [vectors.seed, vectors.points.secret, vectors.points.key])
  const seal = hkdf(sha256, points, undefined, utf8("ryme book 1"), 32), sign = hkdf(sha256, points, undefined, utf8("ryme book sign 1"), 32)
  assertEquals([hex(seal), hex(sign), hex(ed25519.getPublicKey(sign))], [vectors.book.seal, vectors.book.sign, vectors.book.id])
  assertEquals(vectors.request.text, `Ryme book request\n${path}\n${hex(sha256(utf8(body)))}`)
  const all = fromBase64(vectors.sealed.blob)!, key = await crypto.subtle.importKey("raw", seal as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["decrypt"])
  const bound = utf8(vectors.sealed.boundTo) as Uint8Array<ArrayBuffer>
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(1, 13), additionalData: bound }, key, all.slice(13))
  assertEquals([all[0], hex(all.slice(1, 13)), new TextDecoder().decode(plain)], [1, vectors.sealed.nonce, vectors.sealed.plain])
  assertEquals(fromHex(vectors.book.id).length, 32)
})
