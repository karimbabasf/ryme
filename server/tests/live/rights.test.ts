import { assert, assertEquals } from "@std/assert"
import { api, quiet, sql } from "./stack.ts"

const publicKeys = JSON.parse(new TextDecoder().decode(
  (await new Deno.Command("supabase", { args: ["status", "-o", "json"], cwd: new URL("../../", import.meta.url), stdin: "null", stderr: "null" }).output()).stdout,
)) as Record<string, string>

Deno.test("nobody but the functions can call or read anything", quiet, async () => {
  const open = await sql`
    select n.nspname || '.' || p.proname as name, r.rolname from pg_proc p join pg_namespace n on n.oid = p.pronamespace, pg_roles r
    where n.nspname in ('public', 'ryme') and r.rolname in ('anon', 'authenticated') and has_function_privilege(r.rolname, p.oid, 'execute')`
  assertEquals([...open], [])
  const readable = await sql`
    select c.relname, r.rolname from pg_class c join pg_namespace n on n.oid = c.relnamespace, pg_roles r
    where n.nspname in ('public', 'ryme') and c.relkind in ('r', 'v', 'm') and r.rolname in ('anon', 'authenticated')
      and has_table_privilege(r.rolname, c.oid, 'select, insert, update, delete, truncate')`
  assertEquals([...readable], [])
  const bare = await sql`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname in ('public', 'ryme') and relkind = 'r' and not relrowsecurity`
  assertEquals([...bare], [])
  assert((await sql`select count(*)::int as tables from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname = 'ryme' and relkind = 'r'`)[0].tables >= 3)
})

Deno.test("the public key opens nothing from outside", quiet, async () => {
  for (const key of [publicKeys.PUBLISHABLE_KEY, publicKeys.ANON_KEY, ""]) {
    const headers: Record<string, string> = { "Content-Type": "application/json", apikey: key }
    if (key.startsWith("ey")) headers.Authorization = `Bearer ${key}`
    const answer = await fetch(`${api}/rest/v1/rpc/phone_key`, { method: "POST", headers, body: '{"p_id":"x"}' })
    await answer.body?.cancel()
    assert(answer.status === 401 || answer.status === 404, `${answer.status}`)
    const table = await fetch(`${api}/rest/v1/phones`, { headers })
    await table.body?.cancel()
    assert(table.status >= 400, `${table.status}`)
  }
})

Deno.test("nobody can sign up", quiet, async () => {
  const answer = await fetch(`${api}/auth/v1/signup`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: publicKeys.PUBLISHABLE_KEY }, body: '{"email":"a@example.com","password":"a long password 1"}',
  })
  assertEquals((await answer.json()).error_code, "signup_disabled")
})
