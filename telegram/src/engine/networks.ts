import { readAddress } from "./addresses";

/** The chains money comes in on and goes out to, by the name 1Click's token list gives each. */
const names = {
  eth: "Ethereum",
  base: "Base",
  arb: "Arbitrum",
  op: "Optimism",
  pol: "Polygon",
  avax: "Avalanche",
  bsc: "BNB Smart Chain",
  sol: "Solana",
  near: "NEAR",
  btc: "Bitcoin",
  ltc: "Litecoin",
  doge: "Dogecoin",
  bch: "Bitcoin Cash",
  zec: "Zcash",
  tron: "Tron",
  cardano: "Cardano",
  sui: "Sui",
  aptos: "Aptos",
  xrp: "XRP Ledger",
  ton: "TON",
  stellar: "Stellar",
} as const;

export type NetworkId = keyof typeof names;
export const networkIds = Object.keys(names) as NetworkId[];
export const isNetwork = (id: string): id is NetworkId => Object.hasOwn(names, id);
export const networkName = (id: NetworkId): string => names[id];

/** What an exchange's withdraw screen calls it, where that differs: the pick on that screen is where deposits get lost. */
export const exchangeNames: Partial<Record<NetworkId, string>> = {
  eth: "Ethereum (ERC-20)",
  bsc: "BNB Smart Chain (BEP-20)",
  tron: "Tron (TRC-20)",
  sol: "Solana (SPL)",
  arb: "Arbitrum One",
  op: "Optimism (OP Mainnet)",
  avax: "Avalanche (C-Chain)",
  pol: "Polygon (POS)",
};

/**
 * Exchanges tell deposits apart by a memo on these three, and 1Click cannot carry one, so money it sends there could be
 * lost. GRAM leaves from the wallet's own address instead, with its comment.
 */
export const paysOut = (id: NetworkId): boolean => id !== "xrp" && id !== "ton" && id !== "stellar";

/** Whether a deposit address here only works together with its memo. */
export const needsMemo = (id: NetworkId): boolean => id === "stellar";

/** Every network an address can be valid on. Empty means it is not an address. */
export const networksOf = (address: string): NetworkId[] => networkIds.filter((id) => readAddress(id, address) !== null);
