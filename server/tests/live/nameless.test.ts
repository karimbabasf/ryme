// Opening the app is a nameless plus one: what a phone sends, what the server keeps, and what a search through the whole database finds afterwards.
import { assert, assertEquals } from "@std/assert"
import { base64, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { mostOpensAnHour } from "../../supabase/functions/_shared/config.ts"
import { PretendApple } from "../pretend-apple.ts"
import { PretendWallet } from "../pretend-wallet.ts"
import { open } from "./outside.ts"
import { app, empty, newCode, post, proof, quiet, sql } from "./stack.ts"

const services = open(), apple = new PretendApple()
await empty()

const opens = async () => (await sql`select phones from ryme.opens where day = ryme.today()`)[0]?.phones ?? 0

type Row = { table: string; row: string }
/** Every row of every table there is, as text, also of the ones that came with the database. */
async function everything(): Promise<Row[]> {
  const tables = await sql`
    select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and not c.relispartition order by 1`
  const rows: Row[] = []
  for (const { name } of tables) for (const { row } of await sql`select t::text as row from ${sql.unsafe(name)} t`) rows.push({ table: name, row })
  return rows
}
const about = (rows: Row[], ...names: string[]) => rows.filter(({ row }) => names.some((name) => row.includes(name))).map(({ table, row }) => `${table} ${row}`).toSorted()

Deno.test("an opening adds one to the day, and nothing else in the database changes", quiet, async () => {
  const before = await everything()
  assertEquals(await post("/device/open", {}), { status: 200, body: { ok: true } })
  const after = await everything(), old = new Set(before.map(({ table, row }) => table + row))
  const fresh = after.filter(({ table, row }) => !old.has(table + row)), today = (await sql`select ryme.today()::text as day`)[0].day
  assertEquals(fresh, [{ table: "ryme.opens", row: `(${today},1,0)` }])
  await post("/device/open", {})
  assertEquals(await opens(), 2)
})

Deno.test("a day of only opening the app and looking at the points leaves no trace of the wallet", quiet, async () => {
  const phone = apple.phone(app), idle = new PretendWallet(), busy = new PretendWallet()
  await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })
  const ask = async (wallet: PretendWallet, action: string, more = {}) => {
    const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code"), link: wallet.link(), ...more })), path = `/points/${action}`
    const answer = await post(path, body, { "X-Ryme-Signature": wallet.sign(path, body), ...proof(phone, path, body) })
    assertEquals(answer.status, 200, JSON.stringify(answer.body))
  }
  for (const wallet of [idle, busy]) await ask(wallet, "hello")
  // Both said yes three days ago, and their phone came that day. That it was new then is forgotten the night after.
  await sql`update ryme.wallets set made_at = made_at - interval '3 days', drip_from = drip_from - interval '3 days'`
  await sql`update ryme.agent_days set day = day - 3 where phone = ${phone.key}`
  await sql`select ryme.forget_yesterday()`
  const names = (wallet: PretendWallet) => [wallet.account, wallet.key]
  const before = await everything()

  for (let time = 0; time < 3; time++) {
    assertEquals((await post("/device/open", {})).status, 200)
    await ask(idle, "visit")
  }
  await ask(busy, "claim")
  await ask(busy, "check", { task: "swap" })
  const after = await everything()
  assertEquals(about(after, ...names(idle)), about(before, ...names(idle)))
  // Nowhere beside its name, or its phone's, is there today's date, also not from the hello above, which was three days ago.
  const today = (await sql`select ryme.today()::text as day`)[0].day
  assertEquals(about(after, ...names(idle), phone.key).filter((row) => row.includes(today) && !row.includes(busy.account)), [])
  // And the search does find somebody who did something.
  assertEquals(new Set(about(after, ...names(busy)).map((found) => found.split(" ")[0])), new Set(["ryme.balances", "ryme.checks", "ryme.ledger", "ryme.wallet_phones", "ryme.wallets"]))
  // Of the phone there is its key and how often it signed, and no time.
  const count = (text: string) => text.replace(/,\d+,\d+\)$/, "")
  assertEquals(about(after, phone.key).filter((row) => row.startsWith("ryme.phones")).map(count), about(before, phone.key).filter((row) => row.startsWith("ryme.phones")).map(count))
})

Deno.test("no column can hold the time of a look", quiet, async () => {
  const times = await sql`
    select c.relname || '.' || a.attname as name from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'ryme' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid::regtype::text ~ 'time' order by 1`
  // The yes, the last claim, what 1Click says about a move, and a claim.
  assertEquals(times.map((row) => row.name), ["ledger.at", "moves.ended_at", "moves.quoted_at", "wallets.drip_from", "wallets.made_at"])
  const days = await sql`
    select c.relname || '.' || a.attname as name from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'ryme' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid = 'date'::regtype order by 1`
  // Of the books only today's counts, and they go with the day (book.test.ts).
  assertEquals(days.map((row) => row.name), ["agent_days.day", "balances.day", "book_days.day", "checks.day", "messages.day", "opens.day", "used_codes.day", "wallets.asked_on"])
})

Deno.test("when a day is over, who asked how often is forgotten and the messages stay without their phones", quiet, async () => {
  const phones = [apple.phone(app), apple.phone(app)], wallet = new PretendWallet()
  for (const phone of phones) {
    await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })
    await sql`insert into ryme.agent_days (phone, day, calls, messages, proofs) values (${phone.key}, ryme.today() - 1, 9, 4, 1), (${phone.key}, ryme.today(), 2, 1, 1)
      on conflict (phone, day) do update set calls = excluded.calls, messages = excluded.messages, proofs = excluded.proofs`
  }
  // This one only had the agent's page open.
  await sql`insert into ryme.agent_days (phone, day, proofs) values (${phones[0].key}, ryme.today() - 2, 1)`
  await sql`insert into ryme.wallets (id, key, asked_on, asked) values (${wallet.account}, ${wallet.key}, ryme.today() - 1, 7)`
  for (let time = 0; time < 2; time++) await sql`select ryme.forget_yesterday()`
  assertEquals((await sql`select (ryme.today() - day) as ago, messages::int from ryme.messages order by day`).map((row) => [row.ago, row.messages]), [[1, 8]])
  assertEquals((await sql`select calls from ryme.agent_days where phone = any(${phones.map((phone) => phone.key)})`).map((row) => row.calls), [2, 2])
  assertEquals({ ...(await sql`select asked_on, asked from ryme.wallets where id = ${wallet.account}`)[0] }, { asked_on: null, asked: 0 })
  assertEquals((await sql`select schedule from cron.job where command = 'select ryme.forget_yesterday()'`).length, 1)
})

Deno.test("ATTACK a flood of openings stops at what the hours of the day so far may have", quiet, async () => {
  // Not in the last seconds of an hour, when the next one adds its share.
  const left = 3_600_000 - Date.now() % 3_600_000
  if (left < 5000) await new Promise((done) => setTimeout(done, left + 100))
  const most = mostOpensAnHour * (new Date().getUTCHours() + 1)
  await sql`insert into ryme.opens values (ryme.today(), ${most - 10}) on conflict (day) do update set phones = excluded.phones`
  const answers = await Promise.all(Array.from({ length: 60 }, () => post("/device/open", {})))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 10)
  assertEquals(answers.filter((answer) => answer.status === 429 && answer.body.error === "busy").length, 50)
  assertEquals(await opens(), most)
})

Deno.test("ATTACK a flood on a full day waits for nobody, so it can't hold the connections the others need", quiet, async () => {
  await sql`insert into ryme.opens values (ryme.today(), 1000000) on conflict (day) do update set phones = excluded.phones`
  // Somebody has the day's row. Whoever wants to lock it has to wait until this ends.
  const answers = await sql.begin(async (tx) => {
    await tx`select * from ryme.opens where day = ryme.today() for update`
    return await Promise.race([Promise.all(Array.from({ length: 20 }, () => post("/device/open", {}))), new Promise<null>((done) => setTimeout(() => done(null), 3000))])
  })
  assertEquals(answers?.map((answer) => answer.status), Array(20).fill(429))
})

Deno.test("an opening with anything but the name of the app in it is refused, so no later app can send more by mistake", quiet, async () => {
  const before = await opens()
  for (const more of [{ wallet: new PretendWallet().account }, { key: "x" }, { day: "2026-12-01" }, { place: "iphone 17" }, { place: "telegram", user: 1 }]) assertEquals((await post("/device/open", more)).body.error, "malformed")
  assertEquals(await opens(), before)
})

Deno.test({ name: "close", ...quiet, fn: () => services.shutdown() })
