import { assert, assertEquals } from "@std/assert"
import { holdings, open, ours, usdc } from "./outside.ts"
import { api, empty, functions, quiet, sql } from "./stack.ts"

const services = open()
const keys = JSON.parse(new TextDecoder().decode((await new Deno.Command("supabase", { args: ["status", "-o", "json"], cwd: new URL("../../", import.meta.url), stdin: "null", stderr: "null" }).output()).stdout))
const password = "a long enough password"

async function login(email: string): Promise<string> {
  const admin = { "Content-Type": "application/json", apikey: keys.SERVICE_ROLE_KEY, Authorization: `Bearer ${keys.SERVICE_ROLE_KEY}` }
  await (await fetch(`${api}/auth/v1/admin/users`, { method: "POST", headers: admin, body: JSON.stringify({ email, password, email_confirm: true }) })).body?.cancel()
  const answer = await fetch(`${api}/auth/v1/token?grant_type=password`, { method: "POST", headers: { "Content-Type": "application/json", apikey: keys.PUBLISHABLE_KEY }, body: JSON.stringify({ email, password }) })
  return (await answer.json()).access_token
}
const numbers = async (token: string | null, days = 30) => {
  const answer = await fetch(`${functions}/numbers?days=${days}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  return { status: answer.status, body: await answer.json(), open: answer.headers.get("Access-Control-Allow-Origin") }
}

const id = (at: number) => at.toString(16).padStart(64, "0")
const wallet = (at: number, ago: number) => sql`insert into ryme.wallets (id, key, made_at) values (${id(at)}, ${id(at + 5000)}, now() - ${ago} * interval '1 day')`
/** On these days it checked a task. */
const checked = (at: number, ...days: number[]) => Promise.all(days.map((ago) => sql`insert into ryme.checks values (${id(at)}, ryme.today() - ${ago}::int)`))
let moves = 0
const moved = (at: number, ago: number, dollars: number, change: Record<string, unknown> = {}) => {
  const row = {
    address: "address" + ++moves, wallet: id(at), kind: "swap", state: "success", quoted_at: new Date(Date.now() - ago * 86_400_000), ended_at: new Date(Date.now() - ago * 86_400_000),
    from_coin: "USDC", to_coin: "ETH", dollars_in: dollars, dollars_out: dollars, share: 25, counts: true, reason: null, ...change,
  }
  return sql`insert into ryme.moves ${sql(row)}`
}

Deno.test("the numbers are behind the owner's login", quiet, async () => {
  assertEquals((await numbers(null)).body.error, "login")
  assertEquals((await numbers("a.b.c")).body.error, "login")
  assertEquals((await numbers(keys.ANON_KEY)).body.error, "login")
  assertEquals((await numbers(keys.SERVICE_ROLE_KEY)).body.error, "login")
  const stranger = await login("stranger@example.com")
  assertEquals([(await numbers(stranger)).status, (await numbers(stranger)).body], [403, { error: "not_yours" }])
  const owner = await numbers(await login("owner@example.com"))
  assertEquals([owner.status, owner.open], [200, "*"])
  assertEquals((await numbers(await login("owner@example.com"), 31)).status, 400)
})

Deno.test("known people and known money give known numbers", quiet, async () => {
  await empty()
  // 1: made 40 days ago, funded, swaps. 2: made today, funded, no swap. 3: made 3 days ago, checked a task once. 4 to 8: five wallets on one phone.
  await wallet(1, 40); await wallet(2, 0); await wallet(3, 3)
  await checked(1, 40, 33, 8); await checked(2, 0); await checked(3, 3)
  await sql`insert into ryme.opens values (ryme.today(), 17), (ryme.today() - 3, 4)`
  await moved(1, 39, 10, { kind: "deposit", share: 0 }); await moved(2, 0, 25, { kind: "deposit", share: 0 })
  await moved(1, 35, 100, { share: 0, flag: "before_fee" }); await moved(1, 3, 200); await moved(1, 0, 40, { from_coin: "ETH", to_coin: "SOL" })
  await moved(1, 2, 70, { state: "refunded", counts: false, reason: "NO_LIQUIDITY" }); await moved(1, 1, 30, { state: "failed", counts: false, reason: "OTHER", kind: "send" })
  await moved(1, 1, 500, { counts: false, flag: "no_fee", share: 0 }); await moved(1, 1, 20, { kind: "send", share: 0 })
  const key = (at: number) => at.toString().padStart(43, "A") + "="
  for (const at of [1, 2]) await sql`insert into ryme.phones (id, public_key, place) values (${key(at)}, ${"04".repeat(65)}, 'production')`
  for (const at of [4, 5, 6, 7, 8]) { await wallet(at, 1); await checked(at, 1, 0); await sql`insert into ryme.wallet_phones (wallet, phone) values (${id(at)}, ${key(1)})` }
  await sql`insert into ryme.wallet_phones (wallet, phone) values (${id(1)}, ${key(2)})`
  // 9 only drips, 10 goes round in circles.
  await wallet(9, 9); await wallet(10, 9)
  for (const ago of [1, 2, 3]) await sql`insert into ryme.ledger (wallet, kind, ref, units, at) values (${id(9)}, 'drip', ${"d" + ago}, 432000, now() - ${ago} * interval '1 day')`
  const at = Date.now() - 5 * 86_400_000
  for (let step = 0; step < 6; step++) {
    const when = new Date(at + step * 60_000)
    await moved(10, 5, 10, { quoted_at: when, ended_at: when, ...(step % 2 ? { from_coin: "ETH", to_coin: "USDC" } : {}) })
  }
  await sql`insert into ryme.agent_days values (${key(2)}, ryme.today(), 31, 12)`
  await sql`insert into ryme.messages values (ryme.today() - 3, 5)`
  holdings.set(ours, { [usdc]: "740000" })

  const { body } = await numbers(await login("owner@example.com"))
  assertEquals(body.days.length, 60)
  const today = body.days.at(-1), past = body.days.at(-4)
  assertEquals([today.created, today.active, today.week, today.month, today.swaps, today.volume, today.fees, today.messages], [1, 2, 3, 3, 1, 40, 0.1, 12])
  assertEquals([past.created, past.active, past.volume, past.fees, past.messages], [1, 2, 200, 0.5, 5])
  // Openings belong to nobody. Yesterday wallet 1 only sent something, and 2 days ago a swap of its came back, which is no day of doing anything.
  assertEquals(body.days.slice(-4).map((day: { opens: number; active: number }) => [day.opens, day.active]), [[4, 2], [0, 0], [0, 1], [17, 2]])
  assertEquals(body.all, { created: 3, funded: 2, swapped: 1, swaps: 9, volume: 400, fees: 0.75, before_fee: 100, points: 1 })
  assertEquals(body.reasons, [{ reason: "NO_LIQUIDITY", times: 1, dollars: 70 }, { reason: "OTHER", times: 1, dollars: 30 }])
  assertEquals(body.coins.map((coin: { coin: string; dollars: number; swaps: number }) => [coin.coin, coin.dollars, coin.swaps]), [["ETH", 300, 8], ["USDC", 260, 7], ["SOL", 40, 1]])
  assertEquals(body.phones, [{ wallets: 1, phones: 1 }, { wallets: 5, phones: 1 }])
  assertEquals([body.odd, body.unproven], [{ wallets: 7, crowd: 5, drips: 1, circles: 1, points: 1, volume: 60 }, 2])
  assertEquals([body.account.dollars, body.account.parts[0].coin], ["0.740000", "USDC"])
  const mine = body.retention.find((row: { size: number; active: Record<string, number> }) => row.active["0"] === 1 && Object.keys(row.active).length > 2)
  assert(mine && mine.size === 1, JSON.stringify(body.retention))
})

Deno.test("a node that is away is not an empty account", quiet, async () => {
  holdings.set(ours, { [usdc]: "not a number" })
  const { body } = await numbers(await login("owner@example.com"))
  assertEquals(body.account, "away")
  holdings.delete(ours)
})

Deno.test("with nobody in it the page gets zeros, not an error", quiet, async () => {
  await empty()
  const { status, body } = await numbers(await login("owner@example.com"), 7)
  assertEquals([status, body.days.length, body.all.created, body.reasons, body.coins, body.retention, body.phones], [200, 14, 0, [], [], [], []])
})

Deno.test("the hourly job reads each holder once a day, for the secret key only", quiet, async () => {
  await empty()
  for (const at of [1, 2, 3, 4]) await wallet(at, 9)
  await sql`insert into ryme.balances values (${id(1)}, ryme.today() - 1, 30, true), (${id(2)}, ryme.today() - 1, 3, true), (${id(3)}, ryme.today() - 2, 30, true), (${id(4)}, ryme.today(), 30, false)`
  for (const at of [1, 3, 4]) holdings.set(id(at), { [usdc]: at === 3 ? "1000000" : "26000000" })
  const run = (key: string) => fetch(`${functions}/daily`, { method: "POST", headers: { apikey: key }, body: "{}" })
  assertEquals((await run(keys.PUBLISHABLE_KEY)).status, 404)
  assertEquals(await (await run(keys.SECRET_KEY)).json(), { read: 3, missed: 0 })
  assertEquals(await (await run(keys.SECRET_KEY)).json(), { read: 0, missed: 0 })
  const rows = await sql`select wallet, dollars, by_job from ryme.balances where day = ryme.today() order by wallet`
  assertEquals(rows.map((row) => [row.wallet, Number(row.dollars), row.by_job]), [[id(1), 26, true], [id(3), 1, true], [id(4), 26, true]])
})

Deno.test({ name: "close", ...quiet, fn: () => services.shutdown() })
