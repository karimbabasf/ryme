import { makeCode, readCode } from "../_shared/code.ts"
import { mostBookBytes, mostBookWritesADay, mostNewBooksADay } from "../_shared/config.ts"
import { call, secretKey } from "../_shared/db.ts"
import { fields, list, object, readBody, Refusal, serveApp, signedPath, text } from "../_shared/http.ts"
import { checkBook } from "../_shared/sign.ts"

// The book of moves. Each device of a wallet writes its own moves here, sealed, and reads what the others wrote. Who may is whoever signs with the key the
// book is named by, and that key comes from the seed phrase. No phone, no Telegram account and no wallet address is asked for or kept.

const book = text(/^[0-9a-f]{64}$/), code = text(/^[A-Za-z0-9+/]+={0,2}$/)
const record = object({
  id: text(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  // Base64 of at least a byte for the form, the nonce and the tag. At most 16,384 letters, as every text at the door.
  blob: text(/^(?:[A-Za-z0-9+/]{4}){10,}(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
})
const putShape = { book, code, records: list(record, 20) }
const sinceShape = { book, code, cursor: text(/^(?:0|[1-9][0-9]{0,14})$/) }

/** Twenty of the largest records, and room for the rest of the body. */
const mostPutBytes = 21 * 16_384
/** Writes a page of `since` may hold. The book itself is never more than a megabyte. */
const mostWrites = 100

serveApp(async (request) => {
  const path = signedPath(request), action = /^\/book\/(code|put|since)$/.exec(path)?.[1]
  if (request.method !== "POST" || !action) throw new Refusal("not_found", 404)
  const body = await readBody(request, action === "put" ? mostPutBytes : undefined)
  if (action === "code") return Response.json({ code: makeCode(secretKey) })

  // Who is asking, before anything is read or written.
  const signature = request.headers.get("X-Ryme-Signature") ?? ""
  if (action === "put") {
    const given = fields(body, putShape), used = readCode(secretKey, given.code), ids = given.records.map(({ id }) => id)
    if (ids.length === 0 || new Set(ids).size !== ids.length) throw new Refusal("malformed")
    checkBook({ path, body, book: given.book, signature })
    await call("book_put", {
      p_book: given.book, p_code: used.code, p_until: used.until, p_records: given.records,
      p_most_new: mostNewBooksADay, p_most_writes: mostBookWritesADay, p_most_bytes: mostBookBytes,
    })
    return Response.json({ code: makeCode(secretKey) })
  }
  const given = fields(body, sinceShape), used = readCode(secretKey, given.code)
  checkBook({ path, body, book: given.book, signature })
  const found = await call<Record<string, unknown>>("book_since", { p_book: given.book, p_code: used.code, p_until: used.until, p_cursor: Number(given.cursor), p_most: mostWrites })
  return Response.json({ ...found, code: makeCode(secretKey) })
})
