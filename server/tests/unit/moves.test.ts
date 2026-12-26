import { assertEquals } from "@std/assert"
import { type Facts, judge, readStatus, type Rules } from "../../supabase/functions/_shared/moves.ts"
import { dollars } from "../../supabase/functions/_shared/money.ts"

const me = "11".repeat(32), other = "22".repeat(32), ours = "fe".repeat(32)
const rules: Rules = { feeAccount: ours, feeSince: "2026-12-25T00:00:00Z" }
const fixture = (name: string) => JSON.parse(Deno.readTextFileSync(new URL(`../fixtures/status-${name}.json`, import.meta.url)))

// Real answers of 1Click from 2026-12-19, with made-up accounts in them.
Deno.test("a real finished swap is read as it was", () => {
  const facts = readStatus(fixture("swap"))!
  assertEquals(facts.stage, "success")
  assertEquals([facts.dollarsIn, facts.dollarsOut], ["0.299899500000", "0.299494149642"])
  const move = judge(facts, me, rules)
  assertEquals({ kind: move?.kind, state: move?.state, counts: move?.counts, flag: move?.flag }, { kind: "swap", state: "success", counts: true, flag: "before_fee" })
})

Deno.test("a real send to another chain and a real refund", () => {
  const sent = judge(readStatus(fixture("sent"))!, me, rules)
  assertEquals([sent?.kind, sent?.state, sent?.counts, sent?.dollarsIn], ["send", "success", true, "0.999665000000"])
  const back = judge(readStatus(fixture("back"))!, me, rules)
  assertEquals([back?.kind, back?.state, back?.counts, back?.reason], ["swap", "refunded", false, "QUOTE_EXPIRED"])
})

const swap: Facts = {
  address: "a".repeat(64), memo: "", stage: "success", quotedAt: "2026-12-26T10:00:00.000Z", endedAt: "2026-12-26T10:00:20.000Z", from: { place: "INTENTS", asset: "nep141:usdc" },
  to: { place: "INTENTS", asset: "nep141:eth", account: me }, refund: { place: "INTENTS", account: me },
  dollarsIn: "20.01", dollarsOut: "19.90", fees: [{ account: ours, share: 25 }, { account: other, share: 25 }], reason: null,
}
const said = (change: Partial<Facts>, wallet = me, given = rules) => {
  const move = judge({ ...swap, ...change }, wallet, given)
  return move && [move.counts, move.flag]
}

Deno.test("a swap counts when it paid our account", () => {
  const move = judge(swap, me, rules)!
  assertEquals([move.counts, move.flag, move.share], [true, null, 25])
})

Deno.test("somebody else's swap is nobody's here", () => {
  assertEquals(judge(swap, other, rules), null)
  assertEquals(said({ to: { ...swap.to, account: other } }), null, "the result goes elsewhere")
  assertEquals(said({ refund: { place: "INTENTS", account: other } }), null, "the refund goes elsewhere")
  assertEquals(said({ refund: { place: "ORIGIN_CHAIN", account: me } }), null, "the refund leaves NEAR Intents")
})

Deno.test("a swap with the tag but without our fee does not count, unless the fee wasn't there yet", () => {
  assertEquals(said({ fees: [{ account: other, share: 50 }] }), [false, "no_fee"])
  assertEquals(said({ fees: [{ account: ours, share: 0 }] }), [false, "no_fee"])
  assertEquals(said({ fees: [], quotedAt: "2026-12-24T23:59:59.000Z" }), [true, "before_fee"])
  assertEquals(said({ fees: [] }, me, { feeAccount: null, feeSince: null }), [true, "before_fee"])
  // Anybody can ask 1Click for a swap that pays us next to nothing. The app's own pay 25, in one part or in two.
  for (const share of [0.01, 1, 19, 19.99]) assertEquals(said({ fees: [{ account: ours, share }] }), [false, "no_fee"], `${share}`)
  for (const share of [20, 25, 50]) assertEquals(said({ fees: [{ account: ours, share }] }), [true, null], `${share}`)
  assertEquals(said({ fees: [{ account: ours, share: 12 }, { account: ours, share: 13 }] }), [true, null])
  assertEquals(said({ fees: [{ account: ours, share: 1 }], quotedAt: "2026-12-24T23:59:59.000Z" }), [true, "before_fee"])
})

Deno.test("what is older than Ryme never counts", () => {
  assertEquals(said({ quotedAt: "2026-12-17T23:59:59.000Z" }), [false, "too_old"])
  assertEquals(said({ quotedAt: "2026-12-17T23:59:59.000Z", from: { place: "ORIGIN_CHAIN", asset: "x" } }), [false, "too_old"])
})

Deno.test("only what is over is judged", () => {
  for (const stage of ["open", "strange"] as const) assertEquals(judge({ ...swap, stage }, me, rules), null)
  assertEquals(judge({ ...swap, stage: "failed" }, me, rules)?.counts, false)
})

Deno.test("money in and money out are told apart", () => {
  assertEquals(judge({ ...swap, from: { place: "ORIGIN_CHAIN", asset: "x" } }, me, rules)?.kind, "deposit")
  const sent = judge({ ...swap, to: { place: "DESTINATION_CHAIN", asset: "x", account: "0xabc" } }, me, rules)
  assertEquals([sent?.kind, sent?.counts, sent?.flag], ["send", true, null])
  assertEquals(judge({ ...swap, from: { place: "ORIGIN_CHAIN", asset: "x" }, to: { place: "DESTINATION_CHAIN", asset: "x", account: me } }, me, rules), null)
})

Deno.test("an answer that isn't one is nothing", () => {
  for (const bad of [null, 1, "x", [], {}, { status: "SUCCESS" }, { ...fixture("swap"), quoteResponse: {} }]) assertEquals(readStatus(bad), null)
  const odd = fixture("swap")
  odd.swapDetails.amountInUsd = "1e9"
  odd.swapDetails.depositedAmountUsd = 5
  odd.swapDetails.amountOutUsd = "-5"
  odd.quoteResponse.quoteRequest.appFees = [{ recipient: ours, fee: 1e9 }, { recipient: 5, fee: "x" }, "y"]
  const facts = readStatus(odd)!
  assertEquals([facts.dollarsIn, facts.dollarsOut, facts.fees], [null, null, []])
  const named = fixture("back")
  named.swapDetails.refundReason = "<script>alert(1)</script>"
  assertEquals(readStatus(named)!.reason, "OTHER")
  const dry = fixture("swap")
  dry.quoteResponse.quoteRequest.dry = true
  assertEquals(readStatus(dry), null)
})

Deno.test("a balance is worth its units times the price, exactly", () => {
  assertEquals(dollars("25000000", 6, 0.9997), "24.992500")
  assertEquals(dollars("10548123456789012345678901", 24, 2.37), "24.999052")
  assertEquals(dollars("1", 24, 100000), "0.000000")
  assertEquals(dollars("340282366920938463463374607431768211455", 18, 1e-7), "34028236692093.846346")
})
