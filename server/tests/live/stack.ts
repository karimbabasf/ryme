// What the live tests share: the local stack's addresses, the database as its owner, and a phone that signs its requests.
import postgres from "npm:postgres@3.4.7"
import { base64, hash, hex, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import type { PretendPhone } from "../pretend-apple.ts"

export const api = "http://127.0.0.1:57321", functions = api + "/functions/v1"
export const sql = postgres("postgresql://postgres:postgres@127.0.0.1:57322/postgres", { max: 12, onnotice: () => {} })
export const app = "35Z6P26CBD.com.rymewallet.app"
/** The connections stay open from one test to the next. */
export const quiet = { sanitizeResources: false, sanitizeOps: false }

// deno-lint-ignore no-explicit-any
export async function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const response = await fetch(functions + path, { method: "POST", body: body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body), headers })
  const said = await response.text()
  return { status: response.status, body: said ? JSON.parse(said) : null }
}

export async function newCode(at = "/device/code"): Promise<string> {
  return (await post(at, {})).body.code
}

/** The two headers a real phone puts on a request. */
export function proof(phone: PretendPhone, path: string, body: Uint8Array, counter?: number): Record<string, string> {
  return { "X-Ryme-Device": phone.key, "X-Ryme-Assertion": base64(phone.assert(utf8(`POST ${path}\n${hex(hash(body))}`), counter)) }
}

/** Empties everything, which only the owner of the database can do, and only by switching the ledger's guard off. Without it a few runs in a
 * row meet the brake on new wallets. */
export async function empty() {
  await sql`alter table ryme.ledger disable trigger user`
  await sql`truncate ryme.wallets, ryme.phones, ryme.used_codes, ryme.opens, ryme.messages, ryme.books cascade`
  await sql`alter table ryme.ledger enable trigger user`
}
