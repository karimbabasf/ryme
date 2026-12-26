// The book of moves: devices of one wallet write their moves here, sealed, and read what the others wrote. What it keeps, and the attacks on it.
import { assert, assertEquals } from "@std/assert"
import { ed25519 } from "npm:@noble/curves@2.5.0/ed25519.js"
import { base64, hex, utf8 } from "../../supabase/functions/_shared/bytes.ts"
import { mostBookBytes, mostBookWritesADay, mostNewBooksADay } from "../../supabase/functions/_shared/config.ts"
import { bookText } from "../../supabase/functions/_shared/sign.ts"
import { empty, newCode, post, quiet, sql } from "./stack.ts"

await empty()

type Sealed = { id: string; blob: string }

/** A wallet's book as its devices hold it: the key it is named by, which signs every request. */
class Book {
  private readonly secret = ed25519.utils.randomSecretKey()
  readonly id = hex(ed25519.getPublicKey(this.secret))

  sign(path: string, body: Uint8Array): string {
    return base64(ed25519.sign(utf8(bookText(path, body)), this.secret))
  }
  /** One request as a device makes it, or with one thing changed. */
  async ask(action: string, more: object, change: { book?: string; signer?: Book; code?: string } = {}) {
    const path = `/book/${action}`, body = utf8(JSON.stringify({ book: change.book ?? this.id, code: change.code ?? await newCode("/book/code"), ...more }))
    return post(path, body, { "X-Ryme-Signature": (change.signer ?? this).sign(path, body) })
  }
  put = (records: Sealed[], change = {}) => this.ask("put", { records }, change)
  since = (cursor = "0", change = {}) => this.ask("since", { cursor }, change)
}

/** Random bytes stand in for a sealed move: the server never opens one. */
const blob = (bytes = 120) => base64(crypto.getRandomValues(new Uint8Array(bytes)))
const record = (bytes = 120, id: string = crypto.randomUUID()): Sealed => ({ id, blob: blob(bytes) })
const byId = (records: Sealed[]) => records.toSorted((a, b) => a.id.localeCompare(b.id))
/** The answer of a request that went through, without the next code, which is in every answer and new each time. */
async function ok(answer: Promise<{ status: number; body: unknown }>) {
  const said = await answer
  assertEquals(said.status, 200, JSON.stringify(said.body))
  // deno-lint-ignore no-explicit-any
  const { code, ...rest } = said.body as any
  assert(typeof code === "string")
  return rest
}
async function no(answer: Promise<{ status: number; body: unknown }>) {
  const said = await answer
  // deno-lint-ignore no-explicit-any
  return [said.status, (said.body as any)?.error]
}
const count = async (book: Book) => (await sql`select count(*)::int as n from ryme.records where book = ${book.id}`)[0].n
const size = async (book: Book) => (await sql`select bytes from ryme.books where id = ${book.id}`)[0]?.bytes ?? null

Deno.test("a device reads what another device of the book wrote, and from its cursor on only what is new", quiet, async () => {
  const book = new Book(), first = record(), second = record()
  await ok(book.put([first, second]))
  const all = await ok(book.since())
  assertEquals([all.records, all.more], [byId([first, second]), false])
  // A later state of the same move goes over the earlier one.
  const changed = { id: second.id, blob: blob() }
  await ok(book.put([changed]))
  const next = await ok(book.since(all.cursor))
  assertEquals([next.records, next.more], [[changed], false])
  assertEquals(await ok(book.since(next.cursor)), { records: [], cursor: next.cursor, more: false })
  // A device that comes new gets each move once, as it is now, in the order of the writes.
  assertEquals((await ok(book.since())).records, [first, changed])
})

Deno.test("a book nobody wrote to is empty, and asking for it leaves nothing behind", quiet, async () => {
  const book = new Book()
  assertEquals(await ok(book.since()), { records: [], cursor: "0", more: false })
  assertEquals(await size(book), null)
})

Deno.test("two devices writing at once both stay, one after the other", quiet, async () => {
  const book = new Book(), records = [record(), record()]
  await Promise.all(records.map((one) => ok(book.put([one]))))
  const read = await ok(book.since())
  assertEquals([read.records.length, read.cursor], [2, "2"])
  assertEquals((await ok(book.since("1"))).records.length, 1)
})

Deno.test("a page holds whole writes, and the next cursor leaves nothing of one behind", quiet, async () => {
  const book = new Book(), writes = [[record(), record()], [record()], [record(), record(), record()]]
  for (const one of writes) await ok(book.put(one))
  // Two writes to a page, asked of the database itself with a code nobody used.
  const page = async (cursor: number) => (await sql`select public.book_since(${book.id}, ${crypto.randomUUID()}, now() + interval '1 minute', ${cursor}, 2) as page`)[0].page
  const first = await page(0)
  assertEquals([first.records.length, first.cursor, first.more], [3, "2", true])
  const second = await page(Number(first.cursor))
  assertEquals([second.records.length, second.cursor, second.more], [3, "3", false])
  // A cursor from beyond the end, after the book began again elsewhere, reads it from the start.
  assertEquals(await page(99), first)
})

Deno.test("ATTACK another key can neither read a book nor write to it", quiet, async () => {
  const book = new Book(), stranger = new Book(), mine = record()
  await ok(book.put([mine]))
  assertEquals(await no(book.since("0", { signer: stranger })), [401, "signature"])
  assertEquals(await no(book.put([record()], { signer: stranger })), [401, "signature"])
  assertEquals(await no(book.put([{ id: mine.id, blob: blob() }], { signer: stranger })), [401, "signature"])
  // Its own key names its own book, and that one has nothing of the other's.
  assertEquals((await ok(stranger.since())).records, [])
  assertEquals((await ok(book.since())).records, [mine])
  // A points request is not a book request, also when the same key signs it.
  const path = "/book/since", body = utf8(JSON.stringify({ book: book.id, code: await newCode("/book/code"), cursor: "0" }))
  const pointsLike = base64(ed25519.sign(utf8(`Ryme points request\n${path}\n${hex(crypto.getRandomValues(new Uint8Array(32)))}`), new Uint8Array(32)))
  assertEquals(await no(post(path, body, { "X-Ryme-Signature": pointsLike })), [401, "signature"])
})

Deno.test("ATTACK a request works once, and a code nobody here made works never", quiet, async () => {
  const book = new Book(), path = "/book/put", body = utf8(JSON.stringify({ book: book.id, code: await newCode("/book/code"), records: [record()] }))
  const headers = { "X-Ryme-Signature": book.sign(path, body) }
  assertEquals((await post(path, body, headers)).status, 200)
  assertEquals(await no(post(path, body, headers)), [401, "code"])
  const since = utf8(JSON.stringify({ book: book.id, code: await newCode("/book/code"), cursor: "0" }))
  assertEquals((await post("/book/since", since, { "X-Ryme-Signature": book.sign("/book/since", since) })).status, 200)
  assertEquals(await no(post("/book/since", since, { "X-Ryme-Signature": book.sign("/book/since", since) })), [401, "code"])
  assertEquals(await no(book.since("0", { code: base64(new Uint8Array(40)) })), [401, "code"])
  assertEquals(await count(book), 1)
})

Deno.test("ATTACK what is too big or not one write's worth is refused, and nothing of it is kept", quiet, async () => {
  const book = new Book()
  // 16,384 letters of base64 at most for one sealed move.
  assertEquals(await no(book.put([{ id: crypto.randomUUID(), blob: "A".repeat(16_388) }])), [400, "malformed"])
  assertEquals(await no(book.put(Array.from({ length: 21 }, () => record()))), [400, "malformed"])
  assertEquals(await no(book.put([])), [400, "malformed"])
  const twice = record()
  assertEquals(await no(book.put([twice, { id: twice.id, blob: blob() }])), [400, "malformed"])
  assertEquals(await no(book.put([{ id: "../../etc", blob: blob() }])), [400, "malformed"])
  assertEquals(await no(book.put([record()], { book: "AB".repeat(32) })), [400, "malformed"])
  assertEquals(await no(book.since("-1")), [400, "malformed"])
  // A body bigger than twenty of the largest is cut off while it comes in.
  const huge = utf8(JSON.stringify({ book: book.id, code: await newCode("/book/code"), records: [record()], pad: "x".repeat(21 * 16_384) }))
  assertEquals(await no(post("/book/put", huge, { "X-Ryme-Signature": book.sign("/book/put", huge) })), [413, "too_large"])
  assertEquals(await size(book), null)
})

Deno.test("ATTACK a full book forgets what was written longest ago and never grows past its megabyte", quiet, async () => {
  const book = new Book(), largest = () => record(12_288)
  const writes = Array.from({ length: 6 }, () => Array.from({ length: 20 }, largest))
  for (const one of writes) await ok(book.put(one))
  const kept = await size(book), left = await sql`select id from ryme.records where book = ${book.id}`
  assert(kept <= mostBookBytes && kept > mostBookBytes - 2 * 16_384, `${kept}`)
  const ids = new Set(left.map((row) => row.id))
  // The last write is all there, and the first one is gone.
  assert(writes.at(-1)!.every(({ id }) => ids.has(id)))
  assert(!writes[0]!.some(({ id }) => ids.has(id)))
  const read = await ok(book.since())
  assertEquals(read.records.length, ids.size)
})

Deno.test("ATTACK a book of the smallest records takes no more of the database than its megabyte", quiet, async () => {
  // Each one is 379 bytes on disk with its two index entries, of which 40 are its letters. Counted by letters alone, 26,000 of them fit.
  const book = new Book(), most = Math.floor(mostBookBytes / (40 + 400))
  let code = await newCode("/book/code")
  for (let write = 0; write < 120; write++) code = (await book.put(Array.from({ length: 20 }, () => record(30)), { code })).body.code
  assertEquals(await count(book), most)
  assertEquals(await size(book), most * 440)
})

Deno.test("ATTACK a flood of new books stops at the day's end for all of them, and books from before go on", quiet, async () => {
  const before = new Book()
  await ok(before.put([record()]))
  const made = mostNewBooksADay - (await sql`select count(*)::int as n from ryme.book_days where day = ryme.today() and is_new`)[0].n - 1
  await sql`insert into ryme.books (id) select encode(sha256(convert_to('made ' || n, 'utf8')), 'hex') from generate_series(1, ${made}) as n`
  await sql`insert into ryme.book_days (book, day, is_new) select encode(sha256(convert_to('made ' || n, 'utf8')), 'hex'), ryme.today(), true from generate_series(1, ${made}) as n`
  const answers = await Promise.all(Array.from({ length: 4 }, () => new Book().put([record()])))
  assertEquals(answers.map((answer) => answer.status).toSorted(), [200, 429, 429, 429])
  assertEquals(answers.filter((answer) => answer.status === 429).map((answer) => answer.body.error), ["busy", "busy", "busy"])
  await ok(before.put([record()]))
  // The made-up ones go again, so that the tests after this one find room.
  await sql`delete from ryme.books where id in (select encode(sha256(convert_to('made ' || n, 'utf8')), 'hex') from generate_series(1, ${made}) as n)`
})

Deno.test("ATTACK a flood of writes to one book stops at the day's end for that book", quiet, async () => {
  const book = new Book(), other = new Book()
  await ok(book.put([record()]))
  await ok(other.put([record()]))
  await sql`update ryme.book_days set writes = ${mostBookWritesADay - 1} where book = ${book.id}`
  await ok(book.put([record()]))
  assertEquals(await no(book.put([record()])), [429, "writes"])
  assertEquals(await count(book), 2)
  // Reading goes on, and so does every other book.
  assertEquals((await ok(book.since())).records.length, 2)
  await ok(other.put([record()]))
})

Deno.test("when a day is over its counts of the books go, and the books stay", quiet, async () => {
  const book = new Book()
  await ok(book.put([record()]))
  await sql`update ryme.book_days set day = day - 1 where book = ${book.id}`
  await sql`select ryme.forget_yesterday()`
  assertEquals((await sql`select count(*)::int as n from ryme.book_days where book = ${book.id}`)[0].n, 0)
  assertEquals(await count(book), 1)
  // Of a book there is its key, a number and a size. No time, no wallet, no phone.
  assertEquals(Object.keys((await sql`select * from ryme.books where id = ${book.id}`)[0]).toSorted(), ["bytes", "id", "version"])
  assertEquals(Object.keys((await sql`select * from ryme.records where book = ${book.id}`)[0]).toSorted(), ["blob", "book", "id", "size", "version"])
})
