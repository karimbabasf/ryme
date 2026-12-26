import { oneClick } from "./config.ts"

/**
 * What became of a one-time address, as any source tells it. 1Click's status is the first source and needs no key. The partner Explorer API
 * becomes a second function of the same shape, and nothing else has to change.
 */
export type Source = (address: string, memo: string) => Promise<Facts | null>

export type Place = { place: string; account: string }
export type Facts = {
  /** The one-time address and its memo as the source itself spells them. A move is written down under these and never under what a phone sent:
   * 1Click finds an address in any mix of big and small letters, and each would have been another move. */
  address: string
  memo: string
  stage: "open" | "success" | "refunded" | "failed" | "strange"
  quotedAt: string
  endedAt: string
  from: { place: string; asset: string }
  to: Place & { asset: string }
  refund: Place
  /** Decimals as text. Nil when nobody said. */
  dollarsIn: string | null
  dollarsOut: string | null
  /** Who took how much of what went in, in hundredths of a percent. */
  fees: { account: string; share: number }[]
  reason: string | null
}

/** One move that is over, for good. */
export type Move = {
  kind: "swap" | "deposit" | "send"
  state: "success" | "refunded" | "failed"
  quotedAt: string
  endedAt: string
  from: string
  to: string
  dollarsIn: string | null
  dollarsOut: string | null
  /** What our own account got of it, in hundredths of a percent. */
  share: number
  /** Whether it earns anything. */
  counts: boolean
  flag: "before_fee" | "no_fee" | "too_old" | null
  reason: string | null
}

export type Rules = { feeAccount: string | null; feeSince: string | null }

/** Ryme's first day. A wallet may be older and bring along years of swaps from other apps, and those are not ours to reward. */
const firstDay = Date.UTC(2026, 11, 18)
/** A swap of the app's pays us 25. Less than this is no fee: anybody can ask 1Click for one that pays 1, and would earn the same points for it. */
const leastShare = 20

/**
 * Whether a move is this wallet's and whether it counts. 1Click doesn't name who paid. It names who gets the refund and who gets the result, and
 * when both are the wallet the money ended up there, whoever sent it in. Nobody gives a stranger money to borrow his swap.
 */
export function judge(facts: Facts, wallet: string, rules: Rules): Move | null {
  const { stage, from, to, refund } = facts
  if (stage === "open" || stage === "strange") return null
  if (refund.place !== "INTENTS" || refund.account !== wallet) return null
  const staysIn = to.place === "INTENTS" && to.account === wallet
  let kind: Move["kind"]
  if (from.place === "INTENTS" && staysIn) kind = "swap"
  else if (from.place === "ORIGIN_CHAIN" && staysIn) kind = "deposit"
  else if (from.place === "INTENTS" && to.place === "DESTINATION_CHAIN") kind = "send"
  else return null

  const share = facts.fees.filter((fee) => fee.account === rules.feeAccount).reduce((sum, fee) => sum + fee.share, 0), quoted = Date.parse(facts.quotedAt)
  let flag: Move["flag"] = null
  if (quoted < firstDay) flag = "too_old"
  else if (kind === "swap" && share < leastShare) {
    flag = !rules.feeAccount || !rules.feeSince || quoted < Date.parse(rules.feeSince) ? "before_fee" : "no_fee"
  }
  return {
    kind, state: stage, quotedAt: facts.quotedAt, endedAt: facts.endedAt, from: from.asset, to: to.asset, dollarsIn: facts.dollarsIn, dollarsOut: facts.dollarsOut,
    share, counts: stage === "success" && flag !== "too_old" && flag !== "no_fee", flag, reason: stage === "success" ? null : facts.reason ?? "OTHER",
  }
}

const stages: Record<string, Facts["stage"]> = {
  SUCCESS: "success", REFUNDED: "refunded", FAILED: "failed", KNOWN_DEPOSIT_TX: "open", PENDING_DEPOSIT: "open", INCOMPLETE_DEPOSIT: "open", PROCESSING: "open",
}

/** Reads 1Click's answer as data from outside: every field has to look like what it should be, or it is nobody's word. */
export function readStatus(answer: unknown): Facts | null {
  // deno-lint-ignore no-explicit-any
  const said = answer as any, request = said?.quoteResponse?.quoteRequest, details = said?.swapDetails, quote = said?.quoteResponse?.quote
  const names = [quote?.depositAddress, quote?.depositMemo ?? "", request?.depositType, request?.recipientType, request?.refundType, request?.originAsset, request?.destinationAsset, request?.recipient, request?.refundTo]
  const times = [said?.quoteResponse?.timestamp, said?.updatedAt]
  if (typeof said?.status !== "string" || !details || request?.dry !== false || !names.every((name) => typeof name === "string" && name.length < 300)) return null
  if (!times.every((time) => typeof time === "string" && !Number.isNaN(Date.parse(time)))) return null
  const money = (text: unknown) => typeof text === "string" && /^\d{1,12}(\.\d{1,24})?$/.test(text) ? text : null
  const fees = (Array.isArray(request.appFees) ? request.appFees : []).slice(0, 20).flatMap((fee: { recipient?: unknown; fee?: unknown }) =>
    typeof fee?.recipient === "string" && typeof fee.fee === "number" && fee.fee >= 0 && fee.fee <= 10_000 ? [{ account: fee.recipient, share: fee.fee }] : []
  )
  const reason = details.refundReason
  return {
    address: quote.depositAddress, memo: quote.depositMemo ?? "", stage: stages[said.status] ?? "strange", quotedAt: times[0], endedAt: times[1],
    from: { place: request.depositType, asset: request.originAsset },
    to: { place: request.recipientType, asset: request.destinationAsset, account: request.recipient },
    refund: { place: request.refundType, account: request.refundTo },
    dollarsIn: money(details.amountInUsd) ?? money(details.depositedAmountUsd), dollarsOut: money(details.amountOutUsd), fees,
    reason: typeof reason === "string" && reason !== "" ? (/^[A-Z][A-Z0-9_]{1,40}$/.test(reason) ? reason : "OTHER") : null,
  }
}

/** Nil when 1Click doesn't know the address. Throws when it didn't answer, and then the phone brings the address again another time. */
export const oneClickStatus: Source = async (address, memo) => {
  const ask = new URLSearchParams({ depositAddress: address, ...(memo ? { depositMemo: memo } : {}) })
  const answer = await fetch(`${oneClick}/status?${ask}`, { signal: AbortSignal.timeout(8000), redirect: "error" })
  if (answer.status === 404 || answer.status === 400) {
    await answer.body?.cancel()
    return null
  }
  if (!answer.ok) throw new Error(`status ${answer.status}`)
  return readStatus(await answer.json())
}
