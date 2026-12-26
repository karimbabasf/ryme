import { assertEquals } from "@std/assert"
import { type Facts, judge } from "../../supabase/functions/_shared/moves.ts"

// RymeTests/Fixtures/rules.json has the values that both apps and the server write down for themselves. This holds the server to it.
const read = (path: string) => Deno.readTextFileSync(new URL(path, import.meta.url))
const shared = JSON.parse(read("../../../RymeTests/Fixtures/rules.json"))
const folder = new URL("../../supabase/migrations/", import.meta.url)
const sql = [...Deno.readDirSync(folder)].map((file) => file.name).sort().map((name) => Deno.readTextFileSync(new URL(name, folder))).join("\n")

/** Every number the SQL has in this place, over all migrations. None is a no as well: then the SQL was reworded and this looks in the wrong place. */
const numbers = (place: RegExp) => [...new Set([...sql.matchAll(place)].map((found) => Number(found[1])))]

Deno.test("a point, a claim, a day and a dollar are as long as in the apps", () => {
  const { one, least, aSecond, fullDay, aDollar } = shared.points
  assertEquals(numbers(/sum\((?:l\.)?units\) \/ (\d+)\.0/g), [one])
  assertEquals(numbers(/total < (\d+) then/g), [least])
  assertEquals(numbers(/p_at - p_from\)\)\)\)::bigint \* (\d+)/g), [aSecond])
  assertEquals(numbers(/least\((\d+), greatest\(0, floor\(extract\(epoch from p_at/g), [fullDay / aSecond])
  assertEquals(numbers(/floor\(p_dollars \* (\d+)\)/g), [aDollar])
})

Deno.test("the tasks are the apps' tasks", () => {
  const rows = [...sql.matchAll(/^ {2}\('(\w+)', (\d+), (\d+), (\d+), '(\w+)'\)/gm)]
  assertEquals(rows.map(([, id, place, units, goal, measure]) => ({ place: Number(place), id, units: Number(units), goal: Number(goal), measure })),
    shared.tasks.map((task: object, index: number) => ({ place: index + 1, ...task })))
  // Another migration that touches them needs a look at this test.
  assertEquals([...sql.matchAll(/(insert into|update|delete from) ryme\.tasks/g)].length, 1)
})

Deno.test("a swap earns with the fee the apps take, and with no less than the shared least", () => {
  const wallet = "11".repeat(32), account = "fe".repeat(32)
  const counts = (share: number) => {
    const swap: Facts = {
      address: "a".repeat(64), memo: "", stage: "success", quotedAt: "2026-12-26T10:00:00.000Z", endedAt: "2026-12-26T10:00:20.000Z", from: { place: "INTENTS", asset: "nep141:usdc" },
      to: { place: "INTENTS", asset: "nep141:eth", account: wallet }, refund: { place: "INTENTS", account: wallet }, dollarsIn: "20", dollarsOut: "20", fees: [{ account, share }], reason: null,
    }
    return judge(swap, wallet, { feeAccount: account, feeSince: "2026-12-25T00:00:00Z" })?.counts
  }
  const { share, leastThatCounts } = shared.fee
  assertEquals([counts(share), counts(leastThatCounts), counts(leastThatCounts - 1)], [true, true, false])
})

Deno.test("the relay lets the apps' models through", () => {
  // Read as text: importing the function would start it.
  assertEquals(JSON.parse(/^const models = (\[.*\])$/m.exec(read("../../supabase/functions/relay/index.ts"))![1]), shared.models)
})
