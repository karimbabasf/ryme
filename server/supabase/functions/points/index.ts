import { makeCode, readCode } from "../_shared/code.ts"
import { feeAccount, feeSince, isOurPage } from "../_shared/config.ts"
import { call, secretKey } from "../_shared/db.ts"
import { checkCaller } from "../_shared/device.ts"
import { fields, list, maybe, object, readBody, Refusal, serveApp, signedPath, text } from "../_shared/http.ts"
import { judge, oneClickStatus, type Source } from "../_shared/moves.ts"
import { coinName, holdings, tokens } from "../_shared/near.ts"
import { checkLink, checkRequest } from "../_shared/sign.ts"

/** Where the truth about a move comes from. */
const source: Source = oneClickStatus

const account = /^[0-9a-f]{64}$/, base64 = /^[A-Za-z0-9+/]+={0,2}$/
const shape = {
  wallet: text(account),
  key: text(account),
  code: text(base64),
  link: maybe(text(base64)),
  moves: list(object({ address: text(/^[A-Za-z0-9:_\-.=+]{8,200}$/), memo: maybe(text(/^[\x21-\x7e]{1,64}$/)) }), 20),
  task: maybe(text(/^(receive|swap|send|coins|claims|weeks|hold|volume)$/)),
}

type Address = { address: string; memo: string }

/** Asks about each address and writes down what is over. Returns the ones nobody has to bring again. */
async function lookUp(wallet: string, ask: Address[]): Promise<string[]> {
  const told: string[] = [], rows: Record<string, unknown>[] = []
  await Promise.all(ask.map(async ({ address, memo }) => {
    try {
      const facts = await source(address, memo)
      if (facts?.stage === "open" || facts?.stage === "strange") return
      const move = facts && judge(facts, wallet, { feeAccount, feeSince })
      if (move) {
        const known = await tokens()
        rows.push({
          address: facts.address, memo: facts.memo, kind: move.kind, state: move.state, quoted_at: move.quotedAt, ended_at: move.endedAt, from_coin: coinName(known, move.from),
          to_coin: coinName(known, move.to), dollars_in: move.dollarsIn, dollars_out: move.dollarsOut, share: move.share, counts: move.counts, flag: move.flag, reason: move.reason,
        })
      }
      told.push(address)
    } catch { /* Nobody answered. The phone brings it again. */ }
  }))
  if (rows.length) await call("points_add", { p_wallet: wallet, p_moves: rows })
  return told
}

async function readBalance(wallet: string): Promise<void> {
  await call("points_hold", { p_wallet: wallet, p_dollars: (await holdings(wallet)).dollars })
}

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void }

// hello: somebody just said yes to points, or a move has ended. visit: the points page is open. claim: everything that is ready. check: one task,
// counted again now. None of them comes just because the app was opened, and only a claim and a check leave their day behind.
serveApp(async (request) => {
  const path = signedPath(request), action = /^\/points\/(code|hello|visit|claim|check)$/.exec(path)?.[1]
  if (request.method !== "POST" || !action) throw new Refusal("not_found", 404)
  const body = await readBody(request)
  if (action === "code") return Response.json({ code: makeCode(secretKey) })

  // Who is asking, before anything is looked at or written.
  const given = fields(body, shape), code = readCode(secretKey, given.code)
  checkRequest({ path, body, key: given.key, signature: request.headers.get("X-Ryme-Signature") ?? "" })
  if (given.link !== undefined) checkLink({ wallet: given.wallet, key: given.key, link: given.link })
  const isTelegram = request.headers.has("X-Ryme-Telegram"), phone = isTelegram || request.headers.has("X-Ryme-Device") ? await checkCaller(request, body) : null
  // Where a new wallet was made, for the numbers page. Telegram's signature can be too old by then, and a browser still names its page.
  const place = isTelegram || isOurPage(request.headers.get("Origin")) ? "telegram" : "iphone"

  const moves = given.moves.map(({ address, memo }) => ({ address, memo: memo ?? "" }))
  // The balance: with a claim, and for the two tasks that look at what a wallet holds. It is written down with its day, so never when somebody only looks.
  const looks = action === "claim" || (action === "check" && (given.task === "hold" || given.task === "receive"))
  const entry = await call<{ ask: Address[]; known: string[]; look: boolean }>("points_enter", {
    p_wallet: given.wallet, p_key: given.key, p_linked: given.link !== undefined, p_phone: phone, p_code: code.code, p_until: code.until, p_addresses: moves, p_looks: looks, p_place: place,
  })
  const told = entry.known.concat(await lookUp(given.wallet, entry.ask))
  // A node that is away leaves the tasks as they were. Nobody waits for it on a claim.
  if (entry.look && action === "check") await readBalance(given.wallet).catch(() => {})

  const name = action === "claim" ? "points_claim" : action === "check" ? "points_check" : "points_state"
  const state = await call<Record<string, unknown>>(name, { p_wallet: given.wallet })
  if (entry.look && action === "claim") EdgeRuntime.waitUntil(readBalance(given.wallet).catch(() => {}))
  return Response.json({ ...state, told, code: makeCode(secretKey) })
})
