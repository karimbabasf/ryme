import { realHttp } from "../src/engine/http";
import { statusPage } from "../src/engine/outages";

/**
 * GET /api/outages: the open incidents of NEAR Intents, word for word. Its own address answers no other page. Vercel keeps an answer for half a
 * minute, so however many people have the app open, NEAR Intents is asked twice a minute, and never by a phone. Nothing about who asks is read.
 */
export async function GET(request: Request): Promise<Response> {
  // Vercel keeps an answer for each whole address, so "?1", "?2" and so on would each ask NEAR Intents again.
  if (request.url.includes("?")) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const answer = await realHttp({ url: statusPage, method: "GET", body: null, timeout: 4_000, most: 200_000 }).catch(() => null);
  if (answer?.status !== 200) return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  return new Response(answer.body.slice(), { headers: { "Content-Type": "application/json", "Cache-Control": "no-cache", "Vercel-CDN-Cache-Control": "max-age=30, stale-while-revalidate=300" } });
}
