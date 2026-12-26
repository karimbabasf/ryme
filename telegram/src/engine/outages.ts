import type { Outage } from "../wallet";
import type { Http } from "./http";
import { at, type Json, list, text, tryParse } from "./json";
import { isNetwork, networkName } from "./networks";

/** What the status page of NEAR Intents reads (partners.near-intents.org/shield/status). It lets no other page ask, so Ryme's own address passes it on (server/outages.ts). */
export const statusPage = "https://shield.chaindefuser.com/public/status";
const passedOn = "/api/outages";

const ways: Readonly<Record<string, Outage["way"]>> = { "*": "both", deposit: "in", withdraw: "out" };

/**
 * The page's open incidents, those that this app can say something true about. One about a bridge, a token or an address is left out: the quote
 * says it when it matters. Null for an answer that is none.
 */
export function readOutages(answer: Json | undefined): Outage[] | null {
  const rows = list(at(answer, "activeIncidents"));
  if (!rows) return null;
  return rows.flatMap((row): Outage[] => {
    const scope = text(at(row, "scopeType")), name = text(at(row, "scopeValue"))?.toLowerCase() ?? "", way = ways[text(at(row, "direction")) ?? "*"];
    const began = Date.parse(text(at(row, "createdAt")) ?? ""), since = Number.isNaN(began) ? null : began;
    if (text(at(row, "status")) !== "active" || !way) return [];
    if (scope === "chain" && isNetwork(name)) return [{ of: { id: name, name: networkName(name) }, way, since }];
    return scope === "intents" ? [{ of: "all", way, since }] : scope === "chain_all" ? [{ of: "networks", way, since }] : [];
  });
}

/**
 * It only informs. A price that comes is a price whatever this says, and without an answer nothing is said: a status page must never be able to
 * keep anybody from their money.
 */
export async function askOutages(http: Http, url = passedOn): Promise<Outage[] | null> {
  try {
    const answer = await http({ url, method: "GET", body: null, timeout: 5_000, most: 200_000 });
    return answer.status === 200 ? readOutages(tryParse(answer.body)) : null;
  } catch {
    return null;
  }
}
