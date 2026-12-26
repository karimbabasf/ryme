import table from "./coins.json";
import { type NetworkId, paysOut } from "./networks";

export interface Asset {
  readonly id: string;
  readonly network: NetworkId;
  readonly decimals: number;
  /**
   * What 1Click calls it on the way in, when that is not its id. Asked by its id, a Bitcoin deposit comes back signed
   * under this name, and then the signature does not match.
   */
  readonly arrives?: string;
  /** The asset a deposit on this network becomes, when it is not this one. */
  readonly credits?: string;
  /** Held, but never offered as a network to receive or send on. */
  readonly internal?: boolean;
  /** Kept at the wallet's own address on its chain, not inside NEAR Intents. */
  readonly native?: boolean;
}

/** One coin as a person knows it, held as one or more assets. */
export interface CoinEntry {
  readonly symbol: string;
  readonly name: string;
  /** The name many still know it by. Said beside the new one wherever a coin is picked. */
  readonly formerly?: string;
  /** What else somebody may type to find it. */
  readonly alsoCalled?: readonly string[];
  /** The Hyperliquid market, or none for a stablecoin. */
  readonly market?: string;
  /** What Kraken calls a dollar coin against real dollars. Its chart and its day come from there, its price does not. */
  readonly dollarPair?: string;
  /** How many coins one unit of that market is: kPEPE is a thousand PEPE. */
  readonly marketUnits?: number;
  /** The asset a swap into this coin asks for. */
  readonly receives: string;
  readonly assets: readonly Asset[];
}

/** The coins the app offers, each id checked by hand against its issuer's contract. Anything else held still shows. */
export const coins = table as readonly CoinEntry[];

export const coin = (symbol: string): CoinEntry | undefined => coins.find((entry) => entry.symbol === symbol);

const byAsset = new Map(coins.flatMap((entry) => entry.assets.filter((asset) => !asset.native).map((asset) => [asset.id, entry] as const)));

/** The coin an asset inside NEAR Intents belongs to. GRAM has none there: the app's own is on TON. */
export const coinHolding = (asset: string): CoinEntry | undefined => byAsset.get(asset);

/** The most decimals any of its assets has, so every one of them fits in a typed amount. */
export const decimalsOf = (entry: CoinEntry): number => Math.max(...entry.assets.map((asset) => asset.decimals));

export const received = (entry: CoinEntry): Asset => entry.assets.find((asset) => asset.id === entry.receives)!;

export const offered = (entry: CoinEntry): Asset[] => entry.assets.filter((asset) => !asset.internal);

export const assetOn = (entry: CoinEntry, network: NetworkId): Asset | undefined =>
  offered(entry).find((asset) => asset.network === network);

export const canSend = (asset: Asset): boolean => asset.native === true || paysOut(asset.network);

/** Toncoin, under its new name. */
export const gram = coin("GRAM")!;
/** What 1Click and NEAR Intents call it. */
export const gramAsset = gram.receives;
export const gramDecimals = 9;
