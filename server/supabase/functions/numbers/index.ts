import { feeAccount } from "../_shared/config.ts"
import { call, secretKey } from "../_shared/db.ts"
import { Refusal, serve } from "../_shared/http.ts"
import { holdings } from "../_shared/near.ts"

// The page may live anywhere and brings its login along in a header, so any origin may ask and none gets anything without it.
const open = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" }

/** Who may look, by the address they log in with. A login alone is not enough: if sign-ups were ever switched on, a stranger would have one too. */
const owners = (Deno.env.get("NUMBERS_FOR") ?? "").toLowerCase().split(",").map((one) => one.trim()).filter(Boolean)

/** Asks the login service itself, so a login that was ended or deleted stops working at once. */
async function checkOwner(request: Request): Promise<void> {
  const token = request.headers.get("Authorization") ?? ""
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new Refusal("login", 401)
  const answer = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: token, apikey: secretKey } })
  const user = await answer.json().catch(() => null)
  if (!answer.ok || typeof user?.email !== "string" || !user.email_confirmed_at) throw new Refusal("login", 401)
  if (!owners.includes(user.email.toLowerCase())) throw new Refusal("not_yours", 403)
}

serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 })
  if (request.method !== "GET") throw new Refusal("not_found", 404)
  await checkOwner(request)
  const days = Number(new URL(request.url).searchParams.get("days") ?? 30)
  if (![7, 30, 90, 365].includes(days)) throw new Refusal("malformed")
  const place = new URL(request.url).searchParams.get("place")
  if (place !== null && place !== "iphone" && place !== "telegram") throw new Refusal("malformed")
  const [numbers, account] = await Promise.all([
    call<Record<string, unknown>>("numbers", { p_days: days, p_place: place }),
    // What really sits in the fee account. "away" is not zero.
    feeAccount ? holdings(feeAccount).catch(() => "away") : null,
  ])
  return Response.json({ ...numbers, account })
}, open)
