import { assert, assertEquals } from "@std/assert"
import { base64, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { PretendApple, type PretendPhone } from "../pretend-apple.ts"
import { PretendWallet } from "../pretend-wallet.ts"
import { eth, happened, holdings, near, newAddress, open, outside, sol, usdc } from "./outside.ts"
import { app, empty, newCode, post, proof, quiet, sql } from "./stack.ts"

const services = open(), apple = new PretendApple()
const full = 432_000, point = 1_296_000
await empty()

/** One signed request, as the phone makes it. */
async function ask(wallet: PretendWallet, action: string, change: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code"), link: wallet.link(), ...change }))
  return post(`/points/${action}`, body, { "X-Ryme-Signature": wallet.sign(`/points/${action}`, body), ...headers })
}
async function fresh(action = "visit") {
  const wallet = new PretendWallet(), answer = await ask(wallet, action)
  assertEquals(answer.status, 200, JSON.stringify(answer.body))
  return wallet
}
const move = (address: string, memo?: string) => memo === undefined ? { address } : { address, memo }
/** The only way to let time pass: the owner of the database moves the start of the drip. */
const wait = (wallet: PretendWallet, hours: number) => sql`update ryme.wallets set drip_from = now() - ${hours} * interval '1 hour' where id = ${wallet.account}`
const earned = async (wallet: PretendWallet) => Number((await sql`select coalesce(sum(units), 0) as sum from ryme.ledger where wallet = ${wallet.account}`)[0].sum)
// deno-lint-ignore no-explicit-any
const task = (answer: { body: any }, id: string) => answer.body.tasks.find((one: { id: string }) => one.id === id)

Deno.test("the drip starts with the wallet, and no hello and no visit starts it again", quiet, async () => {
  const wallet = new PretendWallet(), first = await ask(wallet, "hello")
  assert(Math.abs(first.body.drip_from - first.body.now) <= 1)
  assertEquals([first.body.balance, first.body.swaps, first.body.tasks.length], ["0", "0", 8])
  await wait(wallet, 5)
  const later = await ask(wallet, "visit")
  assert(Math.abs(later.body.now - later.body.drip_from - 5 * 3600) <= 2)
})

Deno.test("a full day is exactly a third of a point, and three of them are one", quiet, async () => {
  const wallet = await fresh()
  for (let day = 1; day <= 3; day++) {
    await wait(wallet, 24)
    const answer = await ask(wallet, "claim")
    assertEquals([answer.body.claimed, answer.body.balance], [String(full), String(full * day)])
  }
  assertEquals(await earned(wallet), point)
})

Deno.test("it stops when it is full, and a claim starts it again", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 24 * 30)
  const answer = await ask(wallet, "claim")
  assertEquals(answer.body.claimed, String(full))
  assert(answer.body.now - answer.body.drip_from <= 1)
})

Deno.test("six hours are a quarter of it", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 6)
  const claimed = Number((await ask(wallet, "claim")).body.claimed)
  assert(claimed >= full / 4 && claimed <= full / 4 + 25, `${claimed}`)
})

Deno.test("less than a hundredth of a point can't be claimed, and nothing is lost by trying", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 0.7)
  assertEquals(await ask(wallet, "claim"), { status: 409, body: { error: "nothing" } })
  assertEquals(await earned(wallet), 0)
  await wait(wallet, 0.73)
  assertEquals((await ask(wallet, "claim")).status, 200)
})

Deno.test("ATTACK a claim played back", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 24)
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code") })), headers = { "X-Ryme-Signature": wallet.sign("/points/claim", body) }
  assertEquals((await post("/points/claim", body, headers)).status, 200)
  await wait(wallet, 24)
  assertEquals(await post("/points/claim", body, headers), { status: 401, body: { error: "code" } })
  assertEquals(await earned(wallet), full)
})

Deno.test("ATTACK twenty claims at once", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 24)
  const answers = await Promise.all(Array.from({ length: 20 }, () => ask(wallet, "claim")))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 1)
  assertEquals(answers.filter((answer) => answer.body.error === "nothing").length, 19)
  assertEquals(await earned(wallet), full)
  assertEquals((await sql`select count(*)::int as rows from ryme.ledger where wallet = ${wallet.account}`)[0].rows, 1)
})

Deno.test("ATTACK one code for two requests, also at once", quiet, async () => {
  const wallet = await fresh(), code = await newCode("/points/code")
  const answers = await Promise.all(Array.from({ length: 10 }, (_, at) => ask(wallet, at % 2 ? "hello" : "visit", { code })))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 1)
  assertEquals(answers.filter((answer) => answer.body.error === "code").length, 9)
})

Deno.test("ATTACK a phone with its clock set forward", quiet, async () => {
  const wallet = await fresh(), tomorrow = Date.now() + 86_400_000
  for (const field of ["now", "time", "drip_from"]) assertEquals((await ask(wallet, "claim", { [field]: tomorrow })).body.error, "malformed")
  assertEquals((await ask(wallet, "claim", {}, { Date: new Date(tomorrow).toUTCString() })).body.error, "nothing")
  assertEquals(await earned(wallet), 0)
})

Deno.test("a swap earns a tenth of a point for a dollar, by its smaller side, once", quiet, async () => {
  const wallet = new PretendWallet(), address = happened(wallet.account, 100, { out: 99.5 })
  const answer = await ask(wallet, "hello", { moves: [move(address)] })
  assertEquals([answer.body.swaps, answer.body.told], [String(9.95 * point), [address]])
  await ask(wallet, "hello", { moves: [move(address)] })
  // 9.95 for the dollars and 1 for the first swap of $5.
  assertEquals((await ask(wallet, "claim")).body.claimed, String(10.95 * point))
  assertEquals((await ask(wallet, "claim", { moves: [move(address)] })).body.error, "nothing")
  const row = (await sql`select dollars, share, flag, from_coin, to_coin from ryme.moves where address = ${address}`)[0]
  assertEquals([Number(row.dollars), Number(row.share), row.flag, row.from_coin, row.to_coin], [99.5, 25, null, "USDC", "ETH"])
})

Deno.test("ATTACK a swap that never was", quiet, async () => {
  const wallet = await fresh(), address = newAddress()
  const answer = await ask(wallet, "hello", { moves: [move(address)] })
  assertEquals([answer.status, answer.body.swaps, answer.body.told], [200, "0", [address]])
  assertEquals((await sql`select 1 from ryme.moves where address = ${address}`).length, 0)
})

Deno.test("ATTACK somebody else's swap", quiet, async () => {
  const owner = new PretendWallet(), thief = await fresh(), address = happened(owner.account, 500)
  assertEquals((await ask(thief, "hello", { moves: [move(address)] })).body.swaps, "0")
  // It is still there for the one it belongs to.
  assert(Number((await ask(owner, "hello", { moves: [move(address)] })).body.swaps) > 0)
  // Half of it is not enough either.
  for (const change of [{ refundTo: thief.account, recipient: owner.account }, { refundTo: owner.account, recipient: thief.account }]) {
    assertEquals((await ask(thief, "hello", { moves: [move(happened(owner.account, 500, change))] })).body.swaps, "0")
  }
})

Deno.test("ATTACK the same swap from two wallets", quiet, async () => {
  const owner = new PretendWallet(), other = await fresh(), address = happened(owner.account, 50)
  const answers = await Promise.all([owner, other, owner, other].map((wallet) => ask(wallet, "hello", { moves: [move(address)] })))
  assertEquals(answers.map((answer) => answer.status), [200, 200, 200, 200])
  assertEquals([...(await sql`select wallet from ryme.moves where address = ${address}`)].map((row) => row.wallet), [owner.account])
  await ask(owner, "claim")
  await ask(other, "claim")
  assertEquals((await sql`select count(*)::int as rows from ryme.ledger where kind = 'swap' and ref = ${address + "|"}`)[0].rows, 1)
  // And if 1Click itself ever told both that it is theirs, the first row stands.
  await sql`select public.points_add(${other.account}, ${sql.json([{ address, memo: "", kind: "swap", state: "success", quoted_at: new Date().toISOString(), ended_at: new Date().toISOString(), from_coin: "A", to_coin: "B", dollars_in: 9, dollars_out: 9, share: 25, counts: true }])})`
  assertEquals((await sql`select wallet from ryme.moves where address = ${address}`)[0].wallet, owner.account)
})

Deno.test("ATTACK one swap brought again under an invented memo, or in other letters", quiet, async () => {
  const wallet = new PretendWallet(), address = happened(wallet.account, 50)
  const answer = await ask(wallet, "hello", { moves: [move(address), move(address, "1"), move(address, "2"), move(address, "x".repeat(64))] })
  // 1Click finds an address in any mix of letters.
  for (const other of [address.toUpperCase(), address.replace("a", "A")]) await ask(wallet, "hello", { moves: [move(other)] })
  assertEquals(answer.body.swaps, String(Math.floor(49.8 * 129_600)))
  assertEquals((await sql`select count(*)::int as rows from ryme.moves where wallet = ${wallet.account}`)[0].rows, 1)
})

Deno.test("ATTACK a linked key swapped for another", quiet, async () => {
  const wallet = await fresh(), second = new PretendWallet()
  // The owner's own word about a second key, and that key signing.
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: second.key, code: await newCode("/points/code"), link: wallet.link(wallet.account, second.key) }))
  assertEquals(await post("/points/claim", body, { "X-Ryme-Signature": second.sign("/points/claim", body) }), { status: 409, body: { error: "linked" } })
  // A stranger's key with no word of the owner's, or with a word about another key.
  for (const link of [undefined, second.link(), wallet.link()]) {
    const tried = utf8(JSON.stringify({ wallet: wallet.account, key: second.key, code: await newCode("/points/code"), link }))
    assert((await post("/points/claim", tried, { "X-Ryme-Signature": second.sign("/points/claim", tried) })).status >= 401)
  }
  // One key for two wallets.
  const taken = utf8(JSON.stringify({ wallet: second.account, key: wallet.key, code: await newCode("/points/code"), link: second.link(second.account, wallet.key) }))
  assertEquals((await post("/points/hello", taken, { "X-Ryme-Signature": wallet.sign("/points/hello", taken) })).body.error, "linked")
  assertEquals((await sql`select key from ryme.wallets where id = ${wallet.account}`)[0].key, wallet.key)
  await sql.begin(async (tx) => {
    await tx`set local role service_role`
    const refusal = await tx`update ryme.wallets set key = ${second.key} where id = ${wallet.account}`.catch((problem) => problem.code)
    assertEquals(refusal, "42501")
  }).catch(() => {})
})

Deno.test("ATTACK a wallet taken before its owner comes", quiet, async () => {
  const owner = new PretendWallet(), thief = new PretendWallet(), address = happened(owner.account, 500)
  // A link in the thief's hand, one for another key, one for another wallet, and none.
  for (const link of [thief.link(owner.account, thief.key), owner.link(), owner.link(thief.account, thief.key), base64(new Uint8Array(64)), undefined]) {
    const body = utf8(JSON.stringify({ wallet: owner.account, key: thief.key, code: await newCode("/points/code"), link, moves: [move(address)] }))
    assertEquals(await post("/points/claim", body, { "X-Ryme-Signature": thief.sign("/points/claim", body) }), { status: 401, body: { error: "link" } })
  }
  assertEquals((await sql`select 1 from ryme.wallets where id = ${owner.account}`).length, 0)
  assert(Number((await ask(owner, "claim", { moves: [move(address)] })).body.claimed) > 0)
})

Deno.test("ATTACK the wallet key, or nobody's, in place of the points key", quiet, async () => {
  const wallet = await fresh(), body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code") }))
  for (const signature of [wallet.signWithOwner("/points/claim", body), new PretendWallet().sign("/points/claim", body), wallet.sign("/points/hello", body), "", "x"]) {
    assertEquals(await post("/points/claim", body, { "X-Ryme-Signature": signature }), { status: 401, body: { error: "signature" } })
  }
  // A wallet nobody linked.
  assertEquals((await ask(new PretendWallet(), "hello", { link: undefined })).body.error, "link")
})

Deno.test("ATTACK bodies too big, broken or with more in them", quiet, async () => {
  const wallet = await fresh()
  assertEquals((await ask(wallet, "hello", { moves: "x".repeat(40_000) })).status, 413)
  const bad: Record<string, unknown>[] = [
    { wallet: "xyz" }, { wallet: 5 }, { key: null }, { code: {} }, { link: [] }, { moves: {} }, { moves: [5] }, { moves: [{ address: "a b" }] }, { moves: [{ address: "../../x/y" }] },
    { moves: [{ address: "abcdefgh", memo: 5 }] }, { moves: [{ address: "abcdefgh", wallet: "x" }] }, { moves: Array.from({ length: 21 }, () => move(newAddress())) },
    { task: "'; drop table ryme.ledger; --" }, { task: "unknown" }, { admin: true }, { __proto__x: 1 },
  ]
  for (const change of bad) assertEquals((await ask(wallet, "check", change)).body.error, "malformed", JSON.stringify(change).slice(0, 80))
  for (const path of ["/points", "/points/", "/points/none", "/points/claim/x"]) assertEquals((await post(path, {})).status, 404, path)
  assertEquals((await fetch("http://127.0.0.1:57321/functions/v1/points/claim")).status, 404)
})

Deno.test("ATTACK the ledger changed by hand", quiet, async () => {
  const wallet = await fresh()
  await wait(wallet, 24)
  await ask(wallet, "claim")
  const tries = [sql`update ryme.ledger set units = units * 10`, sql`delete from ryme.ledger`, sql`truncate ryme.ledger`]
  for (const attempt of tries) assertEquals(await attempt.catch((problem) => problem.message), "the ledger is only ever added to")
  for (const right of ["update", "delete", "truncate"]) {
    assertEquals((await sql`select has_table_privilege('service_role', 'ryme.ledger', ${right}) as may`)[0].may, false, right)
  }
  assertEquals(await earned(wallet), full)
})

Deno.test("after the fee started, a swap without it earns nothing", quiet, async () => {
  const wallet = new PretendWallet(), old = new Date("2026-12-18T12:00:00Z"), ancient = new Date("2026-12-01T12:00:00Z")
  const addresses = [happened(wallet.account, 100, { fee: 0 }), happened(wallet.account, 10, { fee: 0, quotedAt: old }), happened(wallet.account, 1000, { fee: 0, quotedAt: ancient })]
  const answer = await ask(wallet, "hello", { moves: addresses.map((address) => move(address)) })
  assertEquals(answer.body.swaps, String(Math.floor(9.96 * 129_600)))
  const rows = await sql`select address, counts, flag from ryme.moves where wallet = ${wallet.account}`
  assertEquals(Object.fromEntries(rows.map((row) => [row.address, [row.counts, row.flag]])), {
    [addresses[0]]: [false, "no_fee"], [addresses[1]]: [true, "before_fee"], [addresses[2]]: [false, "too_old"],
  })
})

Deno.test("a swap on its way is asked again, one that came back earns nothing and says why", quiet, async () => {
  const wallet = new PretendWallet(), moving = happened(wallet.account, 20, { status: "PROCESSING" }), back = happened(wallet.account, 30, { status: "REFUNDED", reason: "NO_LIQUIDITY" })
  const answer = await ask(wallet, "hello", { moves: [move(moving), move(back)] })
  assertEquals([answer.body.swaps, answer.body.told], ["0", [back]])
  happened(wallet.account, 20, { address: moving })
  assertEquals((await ask(wallet, "hello", { moves: [move(moving)] })).body.told, [moving])
  assertEquals((await sql`select state, reason, dollars_in from ryme.moves where address = ${back}`)[0].reason, "NO_LIQUIDITY")
})

Deno.test("while 1Click is away the points are still there, and the swap waits", quiet, async () => {
  const wallet = await fresh(), address = happened(wallet.account, 100)
  await wait(wallet, 24)
  outside.isAway = true
  const answer = await ask(wallet, "claim", { moves: [move(address)] })
  outside.isAway = false
  assertEquals([answer.status, answer.body.claimed, answer.body.told], [200, String(full), []])
  assert(Number((await ask(wallet, "hello", { moves: [move(address)] })).body.swaps) > 0)
})

Deno.test("Check says how far a task is, and when it is done", quiet, async () => {
  const wallet = await fresh()
  const first = await ask(wallet, "check", { task: "swap", moves: [move(happened(wallet.account, 3.21, { out: 3.2 }))] })
  assertEquals([task(first, "swap").reached, task(first, "swap").done, first.body.tasks_ready], ["3.200000000000", false, "0"])
  const second = await ask(wallet, "check", { task: "swap", moves: [move(happened(wallet.account, 2))] })
  assertEquals([task(second, "swap").reached, task(second, "swap").done, second.body.tasks_ready], ["5", true, String(point)])
})

Deno.test("a swap of exactly five dollars is a swap of five dollars", quiet, async () => {
  const wallet = await fresh(), answer = await ask(wallet, "check", { task: "swap", moves: [move(happened(wallet.account, 5, { out: 4.98 }))] })
  assertEquals(task(answer, "swap").done, true)
})

Deno.test("coins, weeks, sends and the total are counted from real moves", quiet, async () => {
  const wallet = await fresh(), week = 7 * 86_400_000, now = Date.now()
  const moves = [
    happened(wallet.account, 100, { to: eth }), happened(wallet.account, 100, { to: sol }), happened(wallet.account, 2, { to: near }),
    happened(wallet.account, 12, { kind: "send", out: 11.5 }), happened(wallet.account, 8, { kind: "deposit", from: usdc, to: usdc }),
  ]
  const answer = await ask(wallet, "check", { task: "coins", moves: moves.map((address) => move(address)) })
  assertEquals([task(answer, "coins").reached, task(answer, "weeks").reached, task(answer, "send").done, task(answer, "receive").done], ["2", "1", true, true])
  assertEquals(Number(task(answer, "volume").reached), 201.192)
  // Weeks that haven't come yet are written by hand, because nothing from outside can bring a date.
  for (const at of [1, 2, 3]) {
    await sql`insert into ryme.moves (address, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts)
      values (${newAddress()}, ${wallet.account}, 'swap', 'success', ${new Date(now + at * week)}, now(), 'USDC', ${at === 3 ? "NEAR" : "ETH"}, 100, 100, 25, true)`
  }
  const later = await ask(wallet, "check", { task: "weeks" })
  assertEquals([task(later, "coins").done, task(later, "weeks").done, task(later, "volume").done], [true, true, true])
})

Deno.test("seven days of claims in two weeks, and the seventh pays at once", quiet, async () => {
  const wallet = await fresh()
  for (const ago of [13, 11, 9, 6, 4, 2]) await sql`insert into ryme.ledger (wallet, kind, ref, units, at) values (${wallet.account}, 'drip', ${"t" + ago}, 1000, now() - ${ago} * interval '1 day')`
  await wait(wallet, 24)
  const answer = await ask(wallet, "claim")
  assertEquals([task(answer, "claims").done, answer.body.claimed], [true, String(full + 648_000)])
  const other = await fresh()
  for (const ago of [20, 18, 16, 14, 12, 10]) await sql`insert into ryme.ledger (wallet, kind, ref, units, at) values (${other.account}, 'drip', ${"t" + ago}, 1000, now() - ${ago} * interval '1 day')`
  await wait(other, 24)
  assertEquals(task(await ask(other, "claim"), "claims").done, false)
})

Deno.test("holding $25 for 30 days: a day nobody looked is no break, a low one is", quiet, async () => {
  const days = async (wallet: PretendWallet, list: [number, number][]) => {
    for (const [ago, dollars] of list) await sql`insert into ryme.balances values (${wallet.account}, ryme.today() - ${ago}::int, ${dollars}, true)`
  }
  const steady = await fresh(), broken = await fresh(), month = Array.from({ length: 32 }, (_, at) => at + 1).filter((ago) => ago !== 10 && ago !== 20)
  await days(steady, month.map((ago) => [ago, 24.6]))
  await days(broken, month.map((ago) => [ago, ago === 5 ? 3 : 40]))
  assertEquals(task(await ask(steady, "visit"), "hold").done, true)
  const answer = task(await ask(broken, "visit"), "hold")
  assertEquals([answer.done, answer.reached], [false, "4"])
})

Deno.test("Check on a balance reads it from intents.near, plain NEAR counts as received, and the lowest of a day stays", quiet, async () => {
  const wallet = await fresh()
  holdings.set(wallet.account, { [near]: "12000000000000000000000000", [usdc]: "1500000" })
  const answer = await ask(wallet, "check", { task: "hold" })
  assertEquals([task(answer, "hold").reached, task(answer, "receive").done], ["1", true])
  holdings.set(wallet.account, { [usdc]: "1000000" })
  assertEquals(task(await ask(wallet, "check", { task: "hold" }), "hold").reached, "0")
  holdings.set(wallet.account, { [usdc]: "99000000" })
  assertEquals(task(await ask(wallet, "check", { task: "hold" }), "hold").reached, "0")
})

Deno.test("a claim looks at the balance as well, so whoever holds $25 is found by the hourly job", quiet, async () => {
  const wallet = await fresh()
  holdings.set(wallet.account, { [usdc]: "30000000" })
  await wait(wallet, 24)
  assertEquals((await ask(wallet, "claim")).status, 200)
  // After the answer, so nobody waits for it.
  for (let tries = 0; tries < 50 && !(await sql`select 1 from ryme.balances where wallet = ${wallet.account}`).length; tries++) await new Promise((done) => setTimeout(done, 100))
  assertEquals((await sql`select dollars from ryme.balances where wallet = ${wallet.account}`).map((row) => Number(row.dollars)), [30])
})

Deno.test("a phone's proof is noted, a wrong one is an error, and none is fine", quiet, async () => {
  const phone = apple.phone(app), wallet = new PretendWallet()
  await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code"), link: wallet.link() })), signature = { "X-Ryme-Signature": wallet.sign("/points/hello", body) }
  assertEquals((await post("/points/hello", body, { ...signature, ...proof(phone, "/points/claim", body) })).body.error, "device")
  assertEquals((await post("/points/hello", body, { ...signature, ...proof(phone, "/points/hello", body) })).status, 200)
  assertEquals([...(await sql`select phone from ryme.wallet_phones where wallet = ${wallet.account}`)].map((row) => row.phone), [phone.key])
})

Deno.test("ATTACK a script that makes wallets is braked, a real phone is not", quiet, async () => {
  const made = await sql`insert into ryme.wallets (id, key) select md5(i || 'w') || md5(i || 'x'), md5(i || 'k') || md5(i || 'l') from generate_series(1, 200) i returning id`
  try {
    assertEquals(await ask(new PretendWallet(), "hello"), { status: 429, body: { error: "busy" } })
    assertEquals((await helloFrom(await knownPhone(), new PretendWallet())).status, 200)
  } finally {
    await sql`delete from ryme.wallets where id = any(${made.map((row) => row.id)})`
  }
})

/** A hello that a known phone vouches for. */
async function helloFrom(phone: PretendPhone, wallet: PretendWallet) {
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code"), link: wallet.link() }))
  return post("/points/hello", body, { "X-Ryme-Signature": wallet.sign("/points/hello", body), ...proof(phone, "/points/hello", body) })
}
async function knownPhone() {
  const phone = apple.phone(app)
  await post("/device/register", { key: phone.key, simulator: base64(phone.publicKey), code: await newCode() })
  return phone
}

Deno.test("ATTACK a real phone that makes wallet after wallet stops at five a day, also when they come at once", quiet, async () => {
  const phone = await knownPhone(), wallets = Array.from({ length: 12 }, () => new PretendWallet())
  const answers = await Promise.all(wallets.map((wallet) => helloFrom(phone, wallet)))
  assertEquals(answers.filter((answer) => answer.status === 200).length, 5)
  for (const answer of answers.filter((answer) => answer.status !== 200)) assertEquals(answer, { status: 429, body: { error: "wallets" } })
  assertEquals((await sql`select count(*)::int as rows from ryme.wallets where id = any(${wallets.map((wallet) => wallet.account)})`)[0].rows, 5, "and the others left no row")
  // The ones it has go on as before, and so does everybody else's phone.
  const mine = wallets.filter((_, at) => answers[at].status === 200), late = wallets.find((_, at) => answers[at].status === 429)!
  for (const wallet of mine) assertEquals((await helloFrom(phone, wallet)).status, 200)
  assertEquals((await helloFrom(await knownPhone(), new PretendWallet())).status, 200)
  // A day after the first of them there is room again, for one that was turned away as well.
  await sql`update ryme.wallets set made_at = made_at - interval '1 day' where id = ${mine[0].account}`
  assertEquals([(await helloFrom(phone, late)).status, (await helloFrom(phone, new PretendWallet())).status], [200, 429])
})

Deno.test("ATTACK a wallet that keeps the server asking 1Click stops being asked for", quiet, async () => {
  const wallet = await fresh()
  await sql`update ryme.wallets set asked_on = ryme.today(), asked = 190 where id = ${wallet.account}`
  outside.asked.length = 0
  const answer = await ask(wallet, "hello", { moves: Array.from({ length: 20 }, () => move(newAddress())) })
  assertEquals([outside.asked.length, answer.body.told.length], [10, 10])
  assertEquals((await ask(wallet, "hello", { moves: [move(happened(wallet.account, 10))] })).body.told, [])
  // Looking at the balance is under the same limit. Tomorrow it goes on.
  const holder = await fresh()
  holdings.set(holder.account, { [usdc]: "99000000" })
  for (const [day, reached] of [[0, "0"], [1, "1"]] as const) {
    await sql`update ryme.wallets set asked_on = ryme.today() - ${day}::int, asked = 200 where id = ${holder.account}`
    assertEquals(task(await ask(holder, "check", { task: "hold" }), "hold").reached, reached)
  }
})

Deno.test("every answer brings the code for the next request", quiet, async () => {
  const wallet = await fresh(), first = await ask(wallet, "hello")
  assertEquals((await ask(wallet, "hello", { code: first.body.code })).status, 200)
})

Deno.test({ name: "close", ...quiet, fn: () => services.shutdown() })
