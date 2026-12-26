import { assert, assertEquals, assertThrows } from "@std/assert"
import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { hkdf } from "npm:@noble/hashes@2.5.0/hkdf.js"
import { pbkdf2 } from "npm:@noble/hashes@2.5.0/pbkdf2.js"
import { sha256, sha512 } from "npm:@noble/hashes@2.5.0/sha2.js"
import { base64, hex, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { Refusal } from "../../supabase/functions/_shared/http.ts"
import { checkLink, checkRequest, linkText } from "../../supabase/functions/_shared/sign.ts"
import { PretendWallet } from "../pretend-wallet.ts"

const wallet = new PretendWallet(), stranger = new PretendWallet(), body = utf8('{"code":"x"}')
const refused = (work: () => unknown, word: string) => assertEquals(assertThrows(work, Refusal).word, word)

Deno.test("the same 12 words give the same points key here and on the phone", () => {
  // The phone's own test holds the same two lines (PointsKeyTests.swift), and the Telegram app will.
  const seed = pbkdf2(sha512, "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", "mnemonic", { c: 2048, dkLen: 64 })
  const key = hkdf(sha256, seed, undefined, utf8("ryme points 1"), 32)
  assertEquals(hex(ed25519.getPublicKey(key)), Deno.readTextFileSync(new URL("../fixtures/points-key.txt", import.meta.url)).trim())
})

Deno.test("a request is good for its own path and body, by its own key", () => {
  const signature = wallet.sign("/points/claim", body)
  checkRequest({ path: "/points/claim", body, key: wallet.key, signature })
  refused(() => checkRequest({ path: "/points/hello", body, key: wallet.key, signature }), "signature")
  refused(() => checkRequest({ path: "/points/claim", body: utf8('{"code":"y"}'), key: wallet.key, signature }), "signature")
  refused(() => checkRequest({ path: "/points/claim", body, key: stranger.key, signature }), "signature")
  refused(() => checkRequest({ path: "/points/claim", body, key: wallet.account, signature }), "signature")
  for (const bad of ["", "AAAA", base64(new Uint8Array(64)), signature.slice(0, -4) + "AAA="]) refused(() => checkRequest({ path: "/points/claim", body, key: wallet.key, signature: bad }), "signature")
})

Deno.test("a link is the wallet's own word about this very key", () => {
  checkLink({ wallet: wallet.account, key: wallet.key, link: wallet.link() })
  refused(() => checkLink({ wallet: wallet.account, key: stranger.key, link: wallet.link() }), "link")
  refused(() => checkLink({ wallet: stranger.account, key: wallet.key, link: wallet.link() }), "link")
  refused(() => checkLink({ wallet: wallet.account, key: wallet.key, link: stranger.link(wallet.account, wallet.key) }), "link")
  // The points key can't vouch for itself.
  refused(() => checkLink({ wallet: wallet.account, key: wallet.key, link: wallet.signWithPointsKey(linkText(wallet.account, wallet.key)) }), "link")
})

Deno.test("a key of small order, which would say yes to anything, opens nothing", () => {
  // The neutral element, a point of order 2 and the two of order 8.
  for (const weak of ["01" + "00".repeat(31), "ec" + "ff".repeat(30) + "7f", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "00".repeat(32)]) {
    const signature = base64(Uint8Array.from([1, ...new Array(63).fill(0)]))
    refused(() => checkRequest({ path: "/points/claim", body, key: weak, signature }), "signature")
  }
})

Deno.test("no money can move by a link: it is no message of any standard that moves it", () => {
  const text = utf8(linkText(wallet.account, wallet.key))
  // raw_ed25519 on intents.near signs a JSON object.
  assertThrows(() => JSON.parse(new TextDecoder().decode(text)))
  // NEP-413, SEP-53, TON Connect and every NEAR transaction sign a 32 byte hash.
  assert(text.length > 100)
  // WebAuthn signs its data and then a hash. These last 32 bytes are the same in every link, so nobody can pick a message that hashes to them.
  const end = (bytes: Uint8Array) => hex(bytes.slice(-32))
  assertEquals(end(text), end(utf8(linkText(stranger.account, stranger.key))))
  assertEquals(new TextDecoder().decode(text.slice(-32)), "This text can't move any money.\n")
})
