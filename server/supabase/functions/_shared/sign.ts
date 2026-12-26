import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { fromBase64, fromHex, hash, hex, utf8 } from "./bytes.ts"
import { Refusal } from "./http.ts"

/**
 * What the two keys of a wallet sign. The wallet key signs one text once, the link, and nothing else here. The points key signs every request.
 * The app writes the same texts in PointsKey.swift, and both sides hold them to the same examples.
 */

/**
 * "This points key speaks for this wallet." Plain text on purpose. Everything the wallet key can move money with is either JSON that starts with a
 * brace or a hash of 32 bytes, so it begins with a word and it ends with words that are always the same.
 */
export const linkText = (wallet: string, key: string): string =>
  `Ryme points

This key may count points for this wallet.
Wallet: ${wallet}
Points key: ${key}

It only counts points. This text can't move any money.
`

export const requestText = (path: string, body: Uint8Array): string => `Ryme points request\n${path}\n${hex(hash(body))}`

/** What a device signs for the book of moves, with a key of its own that comes from the seed phrase. Its first words keep it apart from a points request. */
export const bookText = (path: string, body: Uint8Array): string => `Ryme book request\n${path}\n${hex(hash(body))}`

function isSigned(text: string, signature: string, key: string): boolean {
  const bytes = fromBase64(signature)
  if (bytes?.length !== 64 || !/^[0-9a-f]{64}$/.test(key)) return false
  try {
    const raw = fromHex(key)
    // A point of small order would take one signature for every text.
    if (ed25519.Point.fromBytes(raw).isSmallOrder()) return false
    return ed25519.verify(bytes, utf8(text), raw, { zip215: false })
  } catch {
    return false
  }
}

export function checkLink(given: { wallet: string; key: string; link: string }): void {
  if (!isSigned(linkText(given.wallet, given.key), given.link, given.wallet)) throw new Refusal("link", 401)
}

export function checkRequest(given: { path: string; body: Uint8Array; key: string; signature: string }): void {
  if (!isSigned(requestText(given.path, given.body), given.signature, given.key)) throw new Refusal("signature", 401)
}

/** A book is named by its key, so a good signature is all it takes to be its owner. */
export function checkBook(given: { path: string; body: Uint8Array; book: string; signature: string }): void {
  if (!isSigned(bookText(given.path, given.body), given.signature, given.book)) throw new Refusal("signature", 401)
}
