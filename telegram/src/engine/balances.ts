import { type Amount, amount, toNumber } from "../amount";
import { type CoinEntry, coin, coinHolding, coins, decimalsOf, gram, gramAsset } from "./coins";
import { digits } from "./json";
import { isNetwork, networkName } from "./networks";
import type { Token } from "./one-click";
import { changeOf, type Market } from "./prices";
import { total, worth } from "./units";

export interface Part {
  readonly asset: string;
  readonly amount: Amount;
}

/** One line on the home screen: a coin, and every asset it is held as. */
export interface Row {
  /** The coin's symbol, or the asset's own id when the app does not offer it. */
  readonly id: string;
  /** Null for something held that is not in the coin table. */
  readonly coin: CoinEntry | null;
  readonly symbol: string;
  readonly name: string;
  /** Largest first, and none when the coin is not held. */
  readonly parts: readonly Part[];
  /** Exact, across parts with different decimals. Null when nobody says how many decimals the asset has. */
  readonly amount: Amount | null;
  /** What one is worth in dollars. Null when there is no price, which is not the same as worthless. */
  readonly price: number | null;
  /** Over 24 hours, as a fraction. Null for coins with no market, and when nobody said. */
  readonly change: number | null;
}

/** Everything on the home screen, read at one moment. */
export interface BalanceSheet {
  readonly account: string;
  /** What is held, the most valuable first, then every other coin the app offers. */
  readonly rows: readonly Row[];
  readonly read: number;
  /** When the balance on TON was read. It comes from another service than the rest. */
  readonly readTon: number;
  /** Whether 1Click's list and Hyperliquid answered. If not, a number only they have says nothing about the coin. */
  readonly hasList: boolean;
  readonly hasMarkets: boolean;
}

/** GRAM at the wallet's own TON address. Everything else is an asset inside NEAR Intents. */
export const onTon = "ton:native";

/** Something held that this read can put no number on because a service was silent. */
export const hasHoles = ({ rows, hasList, hasMarkets }: BalanceSheet): boolean =>
  rows.some((row) => row.parts.length > 0 && (row.amount === null || row.price === null) && (!hasList || (!hasMarkets && row.coin?.market !== undefined)));

/**
 * One row per coin. Only ids in the coin table are grouped: 1Click's own labels put WETH with ETH and vault shares with
 * USDC.
 */
export function rowsOf(
  holdings: ReadonlyMap<string, bigint>,
  ton: bigint,
  tokens: readonly Token[],
  markets: ReadonlyMap<string, Market>,
  /** The change of a dollar coin, by its pair. */
  steady: ReadonlyMap<string, number> = new Map(),
): Row[] {
  const listed = new Map(tokens.map((token) => [token.id, token]));
  const strangers: Row[] = [], parts = new Map<CoinEntry, Part[]>();
  if (ton > 0n) parts.set(gram, [{ asset: onTon, amount: amount(ton, decimalsOf(gram)) }]);
  for (const [asset, units] of holdings) {
    if (units <= 0n) continue;
    const entry = coinHolding(asset), decimals = entry?.assets.find((one) => one.id === asset)?.decimals;
    if (entry && decimals !== undefined) parts.set(entry, [...(parts.get(entry) ?? []), { asset, amount: amount(units, decimals) }]);
    else strangers.push(stranger(asset, units, listed.get(asset)));
  }
  const row = (entry: CoinEntry, held: Part[]): Row => {
    const market = entry.market === undefined ? undefined : markets.get(entry.market);
    return {
      id: entry.symbol,
      coin: entry,
      symbol: entry.symbol,
      name: entry.name,
      parts: held.toSorted((a, b) => toNumber(b.amount) - toNumber(a.amount)),
      amount: total(held.map((one) => one.amount), decimalsOf(entry)),
      price: market ? market.price / (entry.marketUnits ?? 1) : (listed.get(entry.receives)?.price ?? null),
      change: market ? changeOf(market) : (steady.get(entry.dollarPair ?? "") ?? null),
    };
  };
  const held = [...strangers, ...[...parts].map(([entry, its]) => row(entry, its))];
  const dollars = (one: Row) => worth(one.amount, one.price) ?? -1;
  held.sort((a, b) => dollars(b) - dollars(a) || (a.id < b.id ? -1 : 1));
  return [...held, ...coins.filter((entry) => !parts.has(entry)).map((entry) => row(entry, []))];
}

/** Something held that the app does not offer, under its own name and its chain, so no stranger passes for a coin in the table. */
function stranger(asset: string, units: bigint, token: Token | undefined): Row {
  const chain = token && (isNetwork(token.blockchain) ? networkName(token.blockchain) : token.blockchain);
  const held = amount(units, token?.decimals ?? 0);
  return {
    id: asset,
    coin: null,
    symbol: token?.symbol ?? asset,
    // The iPhone app keeps its GRAM there. A swap into GRAM brings it to the wallet's own address.
    name: asset === gramAsset ? "Gram in NEAR Intents" : token ? `${token.symbol} on ${chain}` : asset,
    parts: [{ asset, amount: held }],
    amount: token ? held : null,
    price: token?.price ?? null,
    change: null,
  };
}

export const sheetName = "ryme.balances";

/** The last good read, as it is kept on the phone. */
export const writeSheet = (sheet: BalanceSheet): string =>
  JSON.stringify(sheet, (key, value: unknown) => (key === "coin" ? undefined : key === "units" ? String(value) : value));

/** Null for one that cannot be read, or that belongs to another wallet. */
export function readSheet(text: string | null, account: string): BalanceSheet | null {
  try {
    const sheet = JSON.parse(text ?? "", (key, value: unknown) => {
      if (key !== "units") return value;
      const units = digits(String(value));
      if (units === null) throw new Error("Not a number of units");
      return units;
    }) as BalanceSheet;
    if (sheet.account !== account || !Number.isFinite(sheet.read) || !Number.isFinite(sheet.readTon)) return null;
    return { ...sheet, rows: sheet.rows.map((row) => ({ ...row, coin: coin(row.id) ?? null })) };
  } catch {
    return null;
  }
}

/** Whether both show the same amounts. Prices move all the time and are not worth a write. */
export const sameAmounts = (a: BalanceSheet, b: BalanceSheet): boolean => {
  const held = (sheet: BalanceSheet) => sheet.rows.flatMap((row) => row.parts.map((one) => `${one.asset} ${one.amount.units}`)).toSorted().join();
  return held(a) === held(b);
};
