import { Refusal } from "./http.ts"

/** The database, through functions only the secret key may call. Each call is one transaction. */
const url = Deno.env.get("SUPABASE_URL") ?? ""

export const secretKey: string = (() => {
  // Older projects have one long key, newer ones named keys.
  const named = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}")
  return named.default ?? Object.values(named)[0] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
})()

/** A no of the database's own carries its word and its status. Whatever else goes wrong there is not for the phone to read. */
export async function call<T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: secretKey }
  if (secretKey.startsWith("ey")) headers.Authorization = `Bearer ${secretKey}`
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) })
  const said = await response.text()
  if (response.ok) return (said ? JSON.parse(said) : undefined) as T
  let problem: { code?: string; message?: string } = {}
  try {
    problem = JSON.parse(said)
  } catch { /* Not the database's own words. */ }
  if (problem.code?.startsWith("PT")) throw new Refusal(problem.message ?? "trouble", response.status)
  throw new Error(`${name} ${response.status} ${problem.code ?? ""}`)
}
