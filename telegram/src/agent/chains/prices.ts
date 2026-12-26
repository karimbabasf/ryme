import type { Json } from "../../engine/json";
import type { CoinId } from "../../wallet";
import type { Web } from "../web";
import { foreignSymbol } from "./foreign";
import { dig, numberAt, textAt, wholeAt } from "./json";
import { orNull, unique } from "./read";

export interface PastPrice {
  readonly price: number;
  readonly symbol: string | null;
  readonly decimals: number | null;
}

/**
 * What coins were worth at a moment, from DefiLlama. It also knows the name and the decimals of most tokens, so one question answers three. By its own keys: "coingecko:ethereum",
 * "base:0x8335...".
 */
export async function pastPrices(web: Web, keys: readonly string[], date: number | null): Promise<ReadonlyMap<string, PastPrice>> {
  // The app's own coins first, in case somebody holds a hundred others.
  const all = unique([...keys.filter((key) => key.startsWith("coingecko:")), ...keys.filter((key) => spelled(key).length <= 250)], 60);
  const found = await Promise.all([all.slice(0, 30), all.slice(30)].map((some) => ask(web, some, date)));
  return new Map(found.reverse().flatMap((some) => [...some]));
}

/** As a part of a link. A question is let through up to 8 KB, so thirty of these fit: whoever sends a coin with a name without end can't take the prices of the others along. */
const spelled = (key: string): string => encodeURIComponent(key).replaceAll("%3A", ":").replace(/[!'()*~]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);

async function ask(web: Web, keys: readonly string[], date: number | null): Promise<Map<string, PastPrice>> {
  const found = new Map<string, PastPrice>();
  if (keys.length === 0) return found;
  const list = keys.map(spelled).join(",");
  const isPast = date !== null && web.clock.now() - date > 600_000, page = isPast ? `historical/${Math.floor(date / 1000)}/${list}` : `current/${list}`;
  const answer = dig((await orNull(web.get(`https://coins.llama.fi/prices/${page}?searchWidth=4h`, { keep: isPast ? 3_600_000 : 60_000, timeout: 5000 }))) ?? undefined, "coins");
  for (const [key, row] of Object.entries((typeof answer === "object" && answer) || {})) {
    const price = numberAt(row as Json, "price");
    // A price nobody is sure of is no price.
    if (price !== null && price > 0 && (numberAt(row as Json, "confidence") ?? 1) >= 0.5) found.set(key, { price, symbol: foreignSymbol(textAt(row as Json, "symbol")), decimals: wholeAt(row as Json, "decimals") });
  }
  return found;
}

/** The app's own coins, by the name the price service keeps for each. */
const ids: Readonly<Record<string, string>> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", NEAR: "near", USDC: "usd-coin", USDT: "tether", XRP: "ripple", BNB: "binancecoin", DOGE: "dogecoin", TRX: "tron", ADA: "cardano", ZEC: "zcash", LINK: "chainlink", XLM: "stellar",
  BCH: "bitcoin-cash", LTC: "litecoin", SUI: "sui", AVAX: "avalanche-2", GRAM: "the-open-network", AAVE: "aave", UNI: "uniswap", ARB: "arbitrum", APT: "aptos", PEPE: "pepe", SHIB: "shiba-inu",
};
export const priceKey = (coin: CoinId): string | undefined => (Object.hasOwn(ids, coin) ? `coingecko:${ids[coin]}` : undefined);
