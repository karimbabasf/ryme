// The Telegram app's way in: Telegram's signature instead of Apple's, the same limits, one page that may ask, and wallets that say where they began.
import { assert, assertEquals } from "@std/assert"
import { utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { initData, page } from "../pretend-telegram.ts"
import { PretendWallet } from "../pretend-wallet.ts"
import { open } from "./outside.ts"
import { empty, functions, newCode, post, quiet, sql } from "./stack.ts"

const services = open()
Deno.serve({ port: 57391, hostname: "0.0.0.0", onListen: () => {} }, () => new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } }))
await empty()

const locked = {
  "Content-Type": "application/json", "Accept": "text/event-stream", "X-Signing-Algo": "ed25519", "X-Encryption-Version": "4", "X-Key-Mode": "ephemeral", "X-Client-Pub-Key": "cd".repeat(32), "X-Model-Pub-Key": "ef".repeat(32),
}
const question = JSON.stringify({ encrypted_request: "ab".repeat(72 + 512), model: "z-ai/glm-5.3-flash", stream: true })
const ask = (headers: Record<string, string>) => fetch(functions + "/relay/v1/chat/completions", { method: "POST", body: question, headers: { ...locked, ...headers } })
const word = async (answer: Response) => (await answer.json()).error
async function points(wallet: PretendWallet, action: string, headers: Record<string, string>) {
  const body = utf8(JSON.stringify({ wallet: wallet.account, key: wallet.key, code: await newCode("/points/code"), link: wallet.link() }))
  return post(`/points/${action}`, body, { "X-Ryme-Signature": wallet.sign(`/points/${action}`, body), ...headers })
}

Deno.test("somebody Telegram vouches for may ask the agent, and only he is counted", quiet, async () => {
  const answer = await ask({ "X-Ryme-Telegram": initData(1), Origin: page, "X-Message-Start": "1" })
  // The gateway on this Mac lets every page in by itself, before the function says a word.
  assert([page, "*"].includes(answer.headers.get("Access-Control-Allow-Origin")!))
  assertEquals([answer.status, await answer.text()], [200, "data: [DONE]\n\n"])
  const rows = await sql`select p.place, p.public_key, p.id, d.calls, d.messages, d.is_new from ryme.phones p join ryme.agent_days d on d.phone = p.id`
  assertEquals(rows.map(({ id: _, ...row }) => row), [{ place: "telegram", public_key: null, calls: 1, messages: 1, is_new: true }])
  await (await ask({ "X-Ryme-Telegram": initData(1, { ago: 900 }) })).text()
  assertEquals((await sql`select calls from ryme.agent_days`).map((row) => row.calls), [2])
})

Deno.test("ATTACK no signature, an old one, or two ways in at once open nothing", quiet, async () => {
  const name = (await sql`select id from ryme.phones where place = 'telegram' limit 1`)[0].id
  for (const headers of [{}, { "X-Ryme-Telegram": "" }, { "X-Ryme-Telegram": initData(1, { by: new Uint8Array(32).fill(9) }) }, { "X-Ryme-Telegram": initData(1, { ago: 90_000 }) },
    { "X-Ryme-Telegram": initData(1), "X-Ryme-Device": name }, { "X-Ryme-Device": name, "X-Ryme-Assertion": "AAAA" }] as Record<string, string>[]) {
    const answer = await ask(headers)
    assertEquals([answer.status, await word(answer)], [401, "device"])
  }
})

Deno.test("ATTACK one account has the limits of one phone", quiet, async () => {
  await sql`update ryme.agent_days set calls = 150`
  const answer = await ask({ "X-Ryme-Telegram": initData(1) })
  assertEquals([answer.status, await word(answer)], [429, "limit"])
})

Deno.test("only our page may ask from a browser", quiet, async () => {
  const may = async (path: string, origin: string) => {
    const answer = await fetch(functions + path, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-ryme-telegram" } })
    await answer.body?.cancel()
    return answer.headers.get("Access-Control-Allow-Origin")
  }
  // The gateway on this Mac answers some of these itself, so the function's own word is what a plain request gets back.
  for (const path of ["/points/code", "/device/code", "/book/code"]) {
    const [ours, other] = [await post(path, {}, { Origin: page }), await fetch(functions + path, { method: "POST", body: "{}", headers: { Origin: "https://evil.example" } })]
    assertEquals(ours.status, 200)
    await other.body?.cancel()
    assert(other.headers.get("Access-Control-Allow-Origin") !== "https://evil.example", path)
  }
  assertEquals(await may("/relay/v1/chat/completions", page) !== null, true)
})

// The services behind `look`, all at one place. It is asked for /rpc/... only where the real one has it.
const service = { asked: [] as { path: string; method: string; headers: Headers; body: string }[], answer: (): Response => Response.json({ ok: true }) }
Deno.serve({ port: 57392, hostname: "0.0.0.0", onListen: () => {} }, async (request) => {
  const url = new URL(request.url)
  service.asked.push({ path: url.pathname + url.search, method: request.method, headers: request.headers, body: await request.text() })
  return service.answer()
})
const look = (body: unknown, headers: Record<string, string> = { "X-Ryme-Telegram": initData(9), Origin: page }) => fetch(functions + "/look", { method: "POST", body: JSON.stringify(body), headers })

Deno.test("a look goes to the service with nothing about the person, and comes back as it is", quiet, async () => {
  const rpc = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
  service.answer = () => new Response('{"result":"0x1"}', { status: 422, headers: { "Content-Type": "application/json; charset=x", "Set-Cookie": "a=b", "X-Other": "y" } })
  const answer = await look({ to: "eth.drpc.org", path: "/", body: rpc })
  assertEquals([answer.status, answer.headers.get("Content-Type"), answer.headers.get("Set-Cookie"), answer.headers.get("X-Other"), await answer.text()], [422, "application/json", null, null, '{"result":"0x1"}'])
  const [sent] = service.asked
  assertEquals([service.asked.length, sent.method, sent.path, sent.body], [1, "POST", "/", rpc])
  for (const name of ["X-Ryme-Telegram", "Origin", "Referer", "X-Forwarded-For", "Cookie"]) assertEquals(sent.headers.get(name), null, name)
  service.answer = () => new Response("<script>1</script>", { headers: { "Content-Type": "text/html" } })
  const page2 = await look({ to: "decrypt.co", path: "/feed" })
  assertEquals([page2.headers.get("Content-Type"), page2.headers.get("X-Content-Type-Options")], ["application/octet-stream", "nosniff"])
  await page2.text()
  const before = service.asked.length
  await (await look({ to: "decrypt.co", path: "/feed" })).text()
  assertEquals(service.asked.length, before, "news is asked for once in five minutes")
})

Deno.test("ATTACK look is no way to anywhere else", quiet, async () => {
  service.asked = []
  for (const body of [{ to: "evil.example", path: "/" }, { to: "eth.drpc.org", path: "/" }, { to: "eth.drpc.org", path: "/admin", body: "{}" }, { to: "decrypt.co", path: "/feed@evil.example/" }, { to: "decrypt.co", path: "//evil.example/feed" },
    { to: "decrypt.co", path: "/feed", body: "{}" }, { to: "eth.drpc.org", path: "/", body: "x".repeat(5000) }, { to: "toString", path: "/" }, { to: "127.0.0.1", path: "/" }, { to: "decrypt.co", path: "/feed", more: 1 }]) {
    const answer = await look(body)
    assert(answer.status === 403, JSON.stringify(body).slice(0, 80) + answer.status)
    await answer.text()
  }
  const nobody = await look({ to: "crypto.news", path: "/feed/" }, { Origin: page })
  assertEquals([nobody.status, await word(nobody)], [401, "device"])
  assertEquals(service.asked.length, 0)
  for (const location of ["https://evil.example/", "http://github.com/x", "https://github.com:8443/x", "http://169.254.169.254/"]) {
    service.answer = () => new Response(null, { status: 302, headers: { Location: location } })
    for (const ask of [{ to: "github.com", path: "/nearai/golden-measurements/releases/latest/download/golden-measurements.json" }, { to: "crypto.news", path: "/feed/" }]) {
      const answer = await look(ask)
      assertEquals([answer.status, await word(answer)], [502, "away"])
    }
  }
  service.answer = () => new Response("", { headers: { "tcb-info-issuer-chain": "chain", "x-other": "no" } })
  const intel = await look({ to: "api.trustedservices.intel.com", path: "/tdx/certification/v4/qe/identity" })
  await intel.body?.cancel()
  assertEquals([intel.headers.get("tcb-info-issuer-chain"), intel.headers.get("x-other")], ["chain", null])
  assert(intel.headers.get("Access-Control-Expose-Headers")!.includes("tcb-info-issuer-chain"))
  service.answer = () => new Response(new Uint8Array(3 * 1024 * 1024))
  assertEquals((await look({ to: "crypto.news", path: "/feed/" })).status, 502)
})

Deno.test("ATTACK a node is asked to read and never to send", quiet, async () => {
  service.asked = []
  for (const body of ['{"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x00"]}', '[{"method":"eth_call"},{"method":"eth_sendRawTransaction"}]', "[]", "not json", '{"method":"getLogs"}']) {
    const answer = await look({ to: "eth.drpc.org", path: "/", body })
    assertEquals(answer.status, 403, body)
    await answer.body?.cancel()
  }
  assertEquals(service.asked.length, 0)
  service.answer = () => Response.json({})
  const batch = await look({ to: "eth.drpc.org", path: "/", body: '[{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":[]},{"jsonrpc":"2.0","id":2,"method":"eth_getBalance","params":[]}]' })
  assertEquals(batch.status, 200)
  await batch.body?.cancel()
})

Deno.test("ATTACK one account gets 25 MB of answers a day", quiet, async () => {
  service.answer = () => new Response(new Uint8Array(2_000_000))
  const sizes = []
  for (let time = 0; time < 15; time++) {
    const answer = await look({ to: "eth.drpc.org", path: "/", body: `{"jsonrpc":"2.0","id":${time},"method":"eth_getCode","params":[]}` }, { "X-Ryme-Telegram": initData(31), Origin: page })
    sizes.push(answer.status)
    await answer.body?.cancel()
  }
  // 25 MiB: the fourteenth answer of 2 MB still finds room, the fifteenth finds none.
  assertEquals(sizes, [...Array(14).fill(200), 429])
})

Deno.test("ATTACK however many Telegram accounts there are, the iPhone's day stays", quiet, async () => {
  const flood = "F".repeat(43) + "=", iphone = "I".repeat(43) + "=", newcomer = "N".repeat(43) + "="
  await sql`insert into ryme.phones (id, place) values (${flood}, 'telegram'), (${newcomer}, 'telegram')`
  await sql`insert into ryme.phones (id, public_key, place) values (${iphone}, ${"04".repeat(65)}, 'production')`
  await sql`insert into ryme.agent_days (phone, day, calls, proofs, looks) values (${flood}, ryme.today(), 100000, 100000, 100000)`
  const open = async (phone: string, kind: string) => (await sql`select public.agent_open(${phone}, ${kind}, 5001) as open`)[0].open
  assertEquals([await open(iphone, "calls"), await open(iphone, "proofs"), await open(newcomer, "calls")], [true, true, false])
  await sql`delete from ryme.agent_days where phone = ${flood}`
})

Deno.test("ATTACK looks have an end, for one account and for all", quiet, async () => {
  service.answer = () => Response.json({})
  await sql`update ryme.agent_days set looks = 400, look_bytes = 0, is_new = false`
  const full = await look({ to: "crypto.news", path: "/feed/" })
  assertEquals([full.status, await word(full)], [429, "limit"])
  await sql`update ryme.agent_days set looks = 0`
  await sql`insert into ryme.phones (id, place) values (${"L".repeat(43) + "="}, 'telegram')`
  await sql`insert into ryme.agent_days (phone, day, looks) values (${"L".repeat(43) + "="}, ryme.today(), 20000)`
  const all = await look({ to: "crypto.news", path: "/feed/" })
  assertEquals([all.status, await word(all)], [503, "busy"])
})

Deno.test("a wallet says where it began, and stays there", quiet, async () => {
  const [inTelegram, late, onPhone] = [new PretendWallet(), new PretendWallet(), new PretendWallet()]
  assertEquals((await points(inTelegram, "hello", { "X-Ryme-Telegram": initData(5), Origin: page })).status, 200)
  // Telegram's word was too old, so it comes without, from our page.
  assertEquals((await points(late, "hello", { "X-Ryme-Telegram": initData(5, { ago: 90_000 }), Origin: page })).body.error, "device")
  assertEquals((await points(late, "hello", { Origin: page })).status, 200)
  assertEquals((await points(onPhone, "hello", {})).status, 200)
  assertEquals((await points(onPhone, "visit", { "X-Ryme-Telegram": initData(6), Origin: page })).status, 200)
  const place = async (wallet: PretendWallet) => (await sql`select place from ryme.wallets where id = ${wallet.account}`)[0].place
  assertEquals([await place(inTelegram), await place(late), await place(onPhone)], ["telegram", "telegram", "iphone"])
  assertEquals((await sql`select count(*)::int as n from ryme.wallet_phones where wallet = ${inTelegram.account}`)[0].n, 1)
})

Deno.test("ATTACK one account brings five new wallets a day and no more", quiet, async () => {
  const answers = []
  for (let time = 0; time < 6; time++) answers.push(await points(new PretendWallet(), "hello", { "X-Ryme-Telegram": initData(77) }))
  assertEquals(answers.map((answer) => answer.status), [200, 200, 200, 200, 200, 429])
  assertEquals(answers[5].body.error, "wallets")
})

Deno.test("the numbers page can tell the two apps apart", quiet, async () => {
  await empty()
  for (const place of ["iphone", "telegram", "telegram"]) {
    const wallet = new PretendWallet()
    await sql`insert into ryme.wallets (id, key, place) values (${wallet.account}, ${wallet.key}, ${place})`
    await sql`insert into ryme.moves (address, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts)
      values (${"move-" + wallet.account}, ${wallet.account}, 'swap', 'success', now(), now(), 'USDC', 'ETH', 100, 100, 25, true)`
  }
  await post("/device/open", {}); await post("/device/open", { place: "telegram" }); await post("/device/open", { place: "telegram" })
  await sql`insert into ryme.phones (id, place) values (${"T".repeat(43) + "="}, 'telegram')`
  await sql`insert into ryme.phones (id, public_key, place) values (${"A".repeat(43) + "="}, ${"04".repeat(65)}, 'production')`
  await sql`insert into ryme.agent_days (phone, day, calls, messages) select id, ryme.today() - d, 5, case place when 'telegram' then 3 else 1 end from ryme.phones, generate_series(0, 1) d`
  await sql`select ryme.forget_yesterday()`
  const look = async (place: string | null) => {
    const { numbers } = (await sql`select public.numbers(7, ${place}) as numbers`)[0], now = numbers.days.at(-1), before = numbers.days.at(-2)
    return [numbers.all.created, now.created, now.swaps, Number(now.volume), Number(now.fees), now.opens, now.active, now.messages, before.messages, numbers.places]
  }
  const places = { iphone: 1, telegram: 2, new_iphone: 1, new_telegram: 2 }
  assertEquals(await look(null), [3, 3, 3, 300, 0.75, 3, 3, 4, 4, places])
  assertEquals(await look("telegram"), [2, 2, 2, 200, 0.5, 2, 2, 3, 3, places])
  assertEquals(await look("iphone"), [1, 1, 1, 100, 0.25, 1, 1, 1, 1, places])
})

Deno.test({ name: "close", ...quiet, fn: () => services.shutdown() })
