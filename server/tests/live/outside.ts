// 1Click and a NEAR node, pretending, for functions that run in a container on this Mac.
import { api } from "./stack.ts"

export const ours = "fe".repeat(32), oneClicks = "5880ad2b362620fadf759cbceb1cd5737ce8c6ed7fb8e9942881e6731f9247dd"
export const usdc = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", eth = "nep141:eth.omft.near", near = "nep141:wrap.near", sol = "nep141:sol.omft.near"
const tokens = [[usdc, "USDC", 6, 1], [eth, "ETH", 18, 2000], [near, "wNEAR", 24, 2.5], [sol, "SOL", 9, 150]] as const
const template = JSON.parse(Deno.readTextFileSync(new URL("../fixtures/status-swap.json", import.meta.url)))

// deno-lint-ignore no-explicit-any
const statuses = new Map<string, any>()
/** What each account holds on intents.near. */
export const holdings = new Map<string, Record<string, string>>()
export const outside = { isAway: false, asked: [] as string[] }

let last = 0
/** A one-time address nobody used before. */
export const newAddress = () => (Date.now() * 1000 + ++last).toString(16).padStart(64, "a")

type Kind = "swap" | "deposit" | "send"
/** Something 1Click says happened, in the shape it was recorded in. */
export function happened(wallet: string, dollars: number, change: Partial<{
  kind: Kind; status: string; to: string; from: string; out: number; fee: number; quotedAt: Date; reason: string; address: string; refundTo: string; recipient: string
}> = {}): string {
  const address = change.address ?? newAddress(), kind = change.kind ?? "swap", said = structuredClone(template), quoted = change.quotedAt ?? new Date()
  const request = said.quoteResponse.quoteRequest, details = said.swapDetails, status = change.status ?? "SUCCESS"
  Object.assign(request, {
    originAsset: change.from ?? usdc, destinationAsset: change.to ?? eth, refundTo: change.refundTo ?? wallet, refundType: "INTENTS",
    depositType: kind === "deposit" ? "ORIGIN_CHAIN" : "INTENTS", recipientType: kind === "send" ? "DESTINATION_CHAIN" : "INTENTS",
    recipient: change.recipient ?? (kind === "send" ? "0x" + "ab".repeat(20) : wallet),
    appFees: kind === "swap" && change.fee !== 0 ? [{ recipient: ours, fee: change.fee ?? 25 }, { recipient: oneClicks, fee: 25 }] : [], referral: "ryme",
  })
  said.quoteResponse.quote.depositAddress = address
  said.quoteResponse.timestamp = quoted.toISOString()
  Object.assign(said, { status, updatedAt: new Date(quoted.getTime() + 20_000).toISOString() })
  const isOver = status === "SUCCESS"
  Object.assign(details, {
    amountInUsd: isOver ? dollars.toFixed(12) : null, amountOutUsd: isOver ? (change.out ?? dollars * 0.996).toFixed(12) : null, depositedAmountUsd: dollars.toFixed(12),
    refundReason: change.reason ?? null,
  })
  statuses.set(address, said)
  return address
}

function node(body: { params: { method_name: string; args_base64: string; account_id: string } }) {
  const args = JSON.parse(atob(body.params.args_base64)), held = holdings.get(args.account_id) ?? {}
  const result = body.params.method_name === "mt_tokens_for_owner"
    ? Object.keys(held).slice(Number(args.from_index), Number(args.from_index) + args.limit).map((id) => ({ token_id: id }))
    : args.token_ids.map((id: string) => held[id] ?? "0")
  return { jsonrpc: "2.0", id: "1", result: { result: [...new TextEncoder().encode(JSON.stringify(result))], block_height: 1 } }
}

/** Starts them where the functions look: see functions.env. */
export function open() {
  return Deno.serve({ port: 57390, hostname: "0.0.0.0", onListen: () => {} }, async (request) => {
    const url = new URL(request.url)
    if (outside.isAway) return new Response("away", { status: 503 })
    if (url.pathname === "/v0/tokens") return Response.json(tokens.map(([assetId, symbol, decimals, price]) => ({ assetId, symbol, decimals, price, blockchain: "near" })))
    if (url.pathname === "/v0/status") {
      const address = url.searchParams.get("depositAddress")!
      outside.asked.push(address)
      // As the real one does, whatever letters it is asked in.
      return statuses.has(address.toLowerCase()) ? Response.json(statuses.get(address.toLowerCase())) : Response.json({ message: `Deposit address ${address} not found` }, { status: 404 })
    }
    if (url.pathname === "/near") return Response.json(node(await request.json()))
    return new Response("no", { status: 404 })
  })
}

export { api }
