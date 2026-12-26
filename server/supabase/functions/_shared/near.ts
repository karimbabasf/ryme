import { nearNode, oneClick } from "./config.ts"
import { dollars, micro, spell } from "./money.ts"

export type Token = { coin: string; decimals: number; price: number }

/** Two coins go by another name on 1Click's list than in the app. */
const names: Record<string, string> = { wNEAR: "NEAR", USDT0: "USDT" }
let kept: { tokens: Map<string, Token>; read: number } | undefined

/** 1Click's list of assets, at most five minutes old. */
export async function tokens(): Promise<Map<string, Token>> {
  if (kept && Date.now() - kept.read < 300_000) return kept.tokens
  const answer = await fetch(`${oneClick}/tokens`, { signal: AbortSignal.timeout(8000), redirect: "error" })
  if (!answer.ok) throw new Error(`tokens ${answer.status}`)
  const found = new Map<string, Token>()
  for (const row of await answer.json() as Record<string, unknown>[]) {
    const { assetId, symbol, decimals, price } = row
    if (typeof assetId !== "string" || typeof symbol !== "string" || !/^[\w.$()\- ]{1,24}$/.test(symbol) || !Number.isInteger(decimals)) continue
    found.set(assetId, { coin: names[symbol] ?? symbol, decimals: decimals as number, price: typeof price === "number" && price > 0 ? price : 0 })
  }
  kept = { tokens: found, read: Date.now() }
  return found
}

export const coinName = (list: Map<string, Token>, asset: string): string => list.get(asset)?.coin ?? asset.slice(0, 80)

async function view<T>(method: string, args: unknown): Promise<T> {
  const answer = await fetch(nearNode, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000), redirect: "error",
    body: JSON.stringify({
      jsonrpc: "2.0", id: "1", method: "query",
      params: { request_type: "call_function", finality: "final", account_id: "intents.near", method_name: method, args_base64: btoa(JSON.stringify(args)) },
    }),
  })
  const said = await answer.json(), bytes = said?.result?.result
  if (!answer.ok || !Array.isArray(bytes)) throw new Error(`near ${answer.status}`)
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes)))
}

/** What an account holds on intents.near, priced by 1Click. Throws when anything could not be read: an unread balance is never an empty one. */
export async function holdings(account: string): Promise<{ dollars: string; parts: { coin: string; dollars: string }[] }> {
  const list = await tokens(), page = 250, ids: string[] = []
  while (true) {
    const rows = await view<{ token_id: string }[]>("mt_tokens_for_owner", { account_id: account, from_index: String(ids.length), limit: page })
    ids.push(...rows.map((row) => row.token_id))
    if (rows.length < page || ids.length >= 2000) break
  }
  if (ids.length === 0) return { dollars: spell(0n), parts: [] }
  const units = await view<string[]>("mt_batch_balance_of", { account_id: account, token_ids: ids })
  // The answer goes by position, so a short one would put a balance on the wrong coin.
  if (units.length !== ids.length || !units.every((one) => /^\d{1,39}$/.test(one))) throw new Error("near balances")
  const parts = new Map<string, bigint>()
  ids.forEach((id, at) => {
    const token = list.get(id)
    if (token) parts.set(token.coin, (parts.get(token.coin) ?? 0n) + micro(dollars(units[at], token.decimals, token.price)))
  })
  const sorted = [...parts].filter(([, value]) => value > 0n).sort((a, b) => a[1] < b[1] ? 1 : -1)
  return { dollars: spell(sorted.reduce((sum, [, value]) => sum + value, 0n)), parts: sorted.map(([coin, value]) => ({ coin, dollars: spell(value) })) }
}
