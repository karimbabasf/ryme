// Telegram, pretending: it signs who opened the Mini App the way the real one does, with a key of its own that only a server on this Mac believes (functions.env).
import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { base64, hex, utf8 } from "../supabase/functions/_shared/bytes.ts"

const secret = new Uint8Array(32).fill(7)
export const key = hex(ed25519.getPublicKey(secret)), bot = "9212556962", page = "https://ryme-telegram.vercel.app"

export function initData(id: number, { ago = 60, by = secret, forBot = bot, more = {} as Record<string, string>, user = JSON.stringify({ id, first_name: "Ann & Bob", language_code: "en" }) } = {}): string {
  const fields: Record<string, string> = { query_id: "AAF", user, auth_date: String(Math.floor(Date.now() / 1000) - ago), ...more }
  const signed = Object.entries(fields).map(([name, value]) => `${name}=${value}`).sort().join("\n")
  const signature = base64(ed25519.sign(utf8(`${forBot}:WebAppData\n${signed}`), by)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
  return new URLSearchParams({ ...fields, signature, hash: "0".repeat(64) }).toString()
}
