import { keccak_256 } from "@noble/hashes/sha3.js";
import { base58, hex } from "@scure/base";
import { isNetwork, type NetworkId, networkIds, networkName } from "../../engine/networks";
import type { Network } from "../../wallet";
import { networkOf } from "../cards";

/** Where a transaction can be looked up: the 21 networks money comes in on, and Hyperliquid's own chain. */
export type Chain = NetworkId | "hyperliquid";
export const chains: readonly Chain[] = [...networkIds, "hyperliquid"];
export const evmChains: readonly Chain[] = ["eth", "base", "arb", "op", "pol", "avax", "bsc"];
export const isEvm = (chain: Chain): boolean => evmChains.includes(chain);

export const chainName = (chain: Chain): string => (chain === "hyperliquid" ? "Hyperliquid" : networkName(chain));
export const shownChain = (chain: Chain): Network => (chain === "hyperliquid" ? { id: chain, name: "Hyperliquid", canSend: false, takesComment: false } : networkOf(chain));

const nicknames: ReadonlyMap<string, Chain> = new Map(
  Object.entries<Chain>({
    "ethereum mainnet": "eth", mainnet: "eth", erc20: "eth", "arbitrum one": "arb", "op mainnet": "op", matic: "pol", "polygon pos": "pol", bnb: "bsc", "bnb chain": "bsc", "binance smart chain": "bsc", bep20: "bsc",
    "avalanche c-chain": "avax", trx: "tron", trc20: "tron", xrpl: "xrp", ripple: "xrp", ada: "cardano", xlm: "stellar", apt: "aptos", "the open network": "ton", "near protocol": "near", "near intents": "near", bcash: "bch",
    hypercore: "hyperliquid", hl: "hyperliquid",
  }),
);

/** Finds a chain by the app's id for it or by its everyday name. */
export function chainNamed(text: string | null | undefined): Chain | null {
  const wanted = (text ?? "").toLowerCase().trim();
  if (isNetwork(wanted) || wanted === "hyperliquid") return wanted;
  return nicknames.get(wanted) ?? chains.find((chain) => chainName(chain).toLowerCase() === wanted) ?? null;
}

/** A chain's own coin. `price` is what DefiLlama knows it by. */
export interface ChainCoin {
  readonly symbol: string;
  readonly decimals: number;
  readonly price: string;
}
const ether: ChainCoin = { symbol: "ETH", decimals: 18, price: "coingecko:ethereum" };
export const chainCoins: Record<Chain, ChainCoin> = {
  eth: ether, base: ether, arb: ether, op: ether,
  pol: { symbol: "POL", decimals: 18, price: "coingecko:polygon-ecosystem-token" }, avax: { symbol: "AVAX", decimals: 18, price: "coingecko:avalanche-2" }, bsc: { symbol: "BNB", decimals: 18, price: "coingecko:binancecoin" },
  sol: { symbol: "SOL", decimals: 9, price: "coingecko:solana" }, near: { symbol: "NEAR", decimals: 24, price: "coingecko:near" }, btc: { symbol: "BTC", decimals: 8, price: "coingecko:bitcoin" },
  ltc: { symbol: "LTC", decimals: 8, price: "coingecko:litecoin" }, doge: { symbol: "DOGE", decimals: 8, price: "coingecko:dogecoin" }, bch: { symbol: "BCH", decimals: 8, price: "coingecko:bitcoin-cash" },
  zec: { symbol: "ZEC", decimals: 8, price: "coingecko:zcash" }, tron: { symbol: "TRX", decimals: 6, price: "coingecko:tron" }, cardano: { symbol: "ADA", decimals: 6, price: "coingecko:cardano" },
  sui: { symbol: "SUI", decimals: 9, price: "coingecko:sui" }, aptos: { symbol: "APT", decimals: 8, price: "coingecko:aptos" }, xrp: { symbol: "XRP", decimals: 6, price: "coingecko:ripple" },
  ton: { symbol: "GRAM", decimals: 9, price: "coingecko:the-open-network" }, stellar: { symbol: "XLM", decimals: 7, price: "coingecko:stellar" }, hyperliquid: { symbol: "USDC", decimals: 6, price: "coingecko:usd-coin" },
};

/** DefiLlama's word for the chain, in front of a token's contract. */
export const pricePrefix: Partial<Record<Chain, string>> = {
  eth: "ethereum", arb: "arbitrum", op: "optimism", pol: "polygon", sol: "solana", base: "base", avax: "avax", bsc: "bsc", near: "near", tron: "tron", sui: "sui", aptos: "aptos", ton: "ton", cardano: "cardano", stellar: "stellar",
};

// Hashes

const bytesOf58 = (text: string): number => {
  try {
    return base58.decode(text).length;
  } catch {
    return 0;
  }
};
export const is32Bytes = (text: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) && bytesOf58(text) === 32;

/** A transaction's id the way its own chain spells it, or null when it can't be one here. */
export function hashOn(chain: Chain, text: string): string | null {
  const isHex = /^[0-9a-fA-F]{64}$/.test(text);
  switch (chain) {
    case "eth": case "base": case "arb": case "op": case "pol": case "avax": case "bsc": case "aptos": case "hyperliquid":
      return /^0x[0-9a-fA-F]{64}$/.test(text) ? text.toLowerCase() : null;
    case "btc": case "ltc": case "doge": case "bch": case "zec": case "tron": case "cardano": case "stellar":
      return isHex ? text.toLowerCase() : null;
    case "xrp":
      return isHex ? text.toUpperCase() : null;
    case "ton": {
      if (isHex) return text.toLowerCase();
      if (!/^[A-Za-z0-9_\-+/]{43}=?$/.test(text)) return null;
      const bytes = atob(text.replace(/=$/, "").replaceAll("-", "+").replaceAll("_", "/"));
      return bytes.length === 32 ? hex.encode(Uint8Array.from(bytes, (one) => one.charCodeAt(0))) : null;
    }
    case "sol":
      return /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(text) && bytesOf58(text) === 64 ? text : null;
    default:
      // NEAR and Sui.
      return /^[1-9A-HJ-NP-Za-km-z]{40,44}$/.test(text) && bytesOf58(text) === 32 ? text : null;
  }
}

/** One spelling for an address, so the same owner is never counted twice. */
export const plainOn = (chain: Chain, address: string): string => (isEvm(chain) || chain === "hyperliquid" || chain === "aptos" || chain === "sui" ? address.toLowerCase() : address);

/** An address as a person sees it elsewhere. */
export function prettyOn(chain: Chain, address: string): string {
  if (chain === "bch") return address.replace("bitcoincash:", "");
  if ((!isEvm(chain) && chain !== "hyperliquid") || !/^0x[0-9a-fA-F]{40}$/.test(address)) return address;
  const low = address.slice(2).toLowerCase(), sum = hex.encode(keccak_256(new TextEncoder().encode(low)));
  return `0x${Array.from(low, (sign, index) => (parseInt(sum[index]!, 16) >= 8 ? sign.toUpperCase() : sign)).join("")}`;
}
