// Fills the local database with a made-up Ryme, for looking at the numbers page: `deno task sample`. The login is owner@example.com.
import { holdings, open, ours, usdc } from "./live/outside.ts"
import { api, empty, sql } from "./live/stack.ts"

await empty()
await sql.unsafe(Deno.readTextFileSync(new URL("sample.sql", import.meta.url)))
const { stdout } = await new Deno.Command("supabase", { args: ["status", "-o", "json"], cwd: new URL("..", import.meta.url), stdin: "null", stderr: "null" }).output()
const key = JSON.parse(new TextDecoder().decode(stdout)).SERVICE_ROLE_KEY
await (await fetch(`${api}/auth/v1/admin/users`, {
  method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
  body: JSON.stringify({ email: "owner@example.com", password: "a long enough password", email_confirm: true }),
})).body?.cancel()
console.log(await sql`select (select count(*) from ryme.wallets)::int as wallets, (select count(*) from ryme.moves)::int as moves, (select sum(phones) from ryme.opens)::int as opens`)
// The fee account holds what was recounted, less a little that went astray.
const [{ fees }] = await sql`select (public.numbers(30) -> 'all' ->> 'fees')::numeric as fees`
holdings.set(ours, { [usdc]: String(Math.round(Number(fees) * 0.991 * 1e6)) })
await sql.end()
open()
console.log("Ready. NEAR and 1Click pretend to be there until this is stopped.")
