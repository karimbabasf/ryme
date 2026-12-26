import { sha256 } from "npm:@noble/hashes@2.5.0/sha2.js"

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
export const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
export const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

/** Base64 in its one true spelling. Nil for anything else, so no two texts stand for the same bytes. */
export function fromBase64(text: string): Uint8Array | null {
  try {
    const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))
    return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")) === text ? bytes : null
  } catch {
    return null
  }
}

export function fromHex(text: string): Uint8Array {
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
}

export function join(...parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

export function same(a: Uint8Array, b: Uint8Array): boolean {
  let difference = a.length ^ b.length
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ (b[index] ?? 0)
  return difference === 0
}

export const hash = (...parts: Uint8Array[]): Uint8Array => sha256(join(...parts))
