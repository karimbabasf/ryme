import { same, utf8 } from "../_shared/bytes.ts"
import { call, secretKey } from "../_shared/db.ts"
import { Refusal, serve } from "../_shared/http.ts"
import { holdings } from "../_shared/near.ts"

// Runs every hour and reads what the holders hold, once a day each. 400 fit into one run, so a day has room for about 9,000.
serve(async (request) => {
  if (request.method !== "POST" || !same(utf8(request.headers.get("apikey") ?? ""), utf8(secretKey))) throw new Refusal("not_found", 404)
  const left = await call<string[]>("points_holders", { p_most: 400 })
  let read = 0, missed = 0
  const work = async () => {
    for (let wallet = left.pop(); wallet; wallet = left.pop()) {
      try {
        await call("points_hold", { p_wallet: wallet, p_dollars: (await holdings(wallet)).dollars, p_by_job: true })
        read++
      } catch {
        // The next run tries again. An unread balance is never an empty one.
        missed++
      }
    }
  }
  await Promise.all([work(), work(), work(), work()])
  return Response.json({ read, missed })
})
