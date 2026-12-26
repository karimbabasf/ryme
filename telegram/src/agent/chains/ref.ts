import { readAddress } from "../../engine/addresses";
import { trimmed, words } from "../pattern";
import { type Chain, hashOn, is32Bytes } from "./chain";

/**
 * What somebody pasted, read and never opened. A link only says which chain it is about: the hash or the address is taken out of it, and everything that is asked afterwards goes to this
 * app's own list of services.
 */
export interface ChainRef {
  /** `deposit` is the one-time address NEAR Intents knows a swap by. */
  readonly kind: "transaction" | "address" | "deposit";
  readonly id: string;
  /** The chains it can be on, the likely ones first. */
  readonly chains: readonly Chain[];
}

export const contract = "intents.near";

/** Everything the text can mean, the best guess first. Empty when nothing in it looks like a hash or an address. */
export function findRefs(text: string, on: Chain | null = null): ChainRef[] {
  for (const word of wordsOf(text)) {
    const found = link(word, on) ?? bare(word, on);
    if (found.length > 0) return found;
  }
  return [];
}

const around = "\"'`()<>[]{},;!?*";
const wordsOf = (text: string): string[] =>
  words(text.slice(0, 4000)).slice(0, 400).map((word) => trimmed(word, (sign) => around.includes(sign)).replace(/[.:]$/, "")).filter((word) => word.length > 5 && word.length < 600);

// Links

/** Null when it is not a link at all. An empty answer means a link with nothing to look up in it. */
function link(word: string, wanted: Chain | null): ChainRef[] | null {
  const isWhole = word.includes("://");
  // Base64 hashes of TON can have a slash of their own, so a word that is one whole hash is not a link.
  if (!isWhole && (!word.includes("/") || hashOn("ton", word) !== null)) return null;
  let url: URL;
  try {
    url = new URL(isWhole ? word : `https://${word}`);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "") return null;
  // What stands behind a "=" can be a whole link by itself, so it is decoded before it is taken apart.
  const values = url.search.slice(1).split("&").flatMap((item) => (item.includes("=") ? unescaped(item.slice(item.indexOf("=") + 1)) : []));
  const site = url.hostname.replace(/^www\./, ""), pieces = [url.pathname, url.hash, ...values].flatMap((part) => part.split(/[/?&=#]+/)).filter(Boolean).flatMap(unescaped);
  if (site === "explorer.near-intents.org") {
    const deposit = pieces.slice(1).find((piece) => /^[0-9A-Za-z_\-:.]{20,128}$/.test(piece));
    return deposit === undefined ? [] : [{ kind: "deposit", id: deposit, chains: ["near"] }];
  }
  const chain = sites.get(site) ?? (shared.has(site) ? pieces.map((piece) => paths.get(piece.toLowerCase())).find((one) => one !== undefined) : undefined) ?? wanted;
  for (const piece of pieces) {
    const found = bare(piece, chain);
    if (found.length > 0) return found;
  }
  return [];
}
function unescaped(piece: string): string[] {
  try {
    return [decodeURIComponent(piece)];
  } catch {
    return [];
  }
}

const table = (rows: string): ReadonlyMap<string, Chain> => new Map(rows.trim().split("\n").flatMap((row) => { const [chain, ...names] = row.trim().split(" "); return names.map((name) => [name, chain as Chain] as const); }));

/** The explorers people copy links from, by the one chain each shows. */
const sites = table(`
eth etherscan.io eth.blockscout.com ethplorer.io
base basescan.org base.blockscout.com
arb arbiscan.io arbitrum.blockscout.com
op optimistic.etherscan.io explorer.optimism.io optimism.blockscout.com
pol polygonscan.com polygon.blockscout.com
avax snowtrace.io snowscan.xyz subnets.avax.network explorer.avax.network
bsc bscscan.com
sol solscan.io explorer.solana.com solana.fm orbmarkets.io xray.helius.xyz
near nearblocks.io explorer.near.org pikespeak.ai nearscan.io
btc mempool.space blockstream.info btcscan.org
ltc litecoinspace.org
doge dogechain.info
zec mainnet.zcashexplorer.app zecblock.com zcashblockexplorer.com
bch bchexplorer.cash explorer.bitcoinunlimited.info
tron tronscan.org tronscan.io
cardano cardanoscan.io cexplorer.io adastat.net
sui suiscan.xyz suivision.xyz explorer.sui.io
aptos explorer.aptoslabs.com aptoscan.com
xrp livenet.xrpl.org xrpscan.com bithomp.com
ton tonviewer.com tonscan.org explorer.toncoin.org
stellar stellar.expert stellarchain.io
hyperliquid app.hyperliquid.xyz hypurrscan.io hyperscan.com`);

/** Explorers of many chains, which name the chain in the path. */
const shared = new Set(["blockchair.com", "blockchain.com", "oklink.com", "live.blockcypher.com", "tokenview.io", "blockscan.com"]);
const paths = table(`
eth ethereum eth
base base
arb arbitrum arbitrum-one
op optimism
pol polygon matic
avax avalanche avax avaxc
bsc bsc bnb
sol solana sol
btc bitcoin btc
ltc litecoin ltc
doge dogecoin doge
bch bitcoin-cash bch
zec zcash zec
tron tron trx
cardano cardano ada
sui sui
aptos aptos
xrp ripple xrp
ton ton
stellar stellar xlm
near near`);

// A hash or an address by itself

const likely: readonly Chain[] = [
  "eth", "base", "arb", "bsc", "pol", "op", "avax", "hyperliquid", "aptos", "sol", "btc", "tron", "near", "sui", "xrp", "ltc", "doge", "ton", "cardano", "bch", "zec", "stellar",
];

function bare(word: string, wanted: Chain | null): ChainRef[] {
  // Nothing shorter is one, apart from names at NEAR, and most words of a message are.
  if (word.length < 25 && !/\.(?:near|tg)$/.test(word)) return [];
  const on = wanted ? [wanted] : likely, found: { kind: ChainRef["kind"]; id: string; chains: Chain[] }[] = [];
  // Each chain has one spelling of its own, so those that agree on it are asked together.
  for (const chain of on) {
    const id = hashOn(chain, word), same = found.find((one) => one.id === id);
    if (id === null) continue;
    if (same) same.chains.push(chain);
    else found.push({ kind: "transaction", id, chains: [chain] });
  }
  const homes = on.filter((chain) => isAddress(word, chain) && (wanted !== null || chain !== "hyperliquid"));
  if (homes.length > 0) found.push({ kind: "address", id: word, chains: homes });
  return found;
}

/** To ask about, and not to send to: the contract that holds everybody's money is fine here, and so is a Solana address that no key belongs to. */
export function isAddress(word: string, chain: Chain): boolean {
  if (chain === "near" && word === contract) return true;
  if (chain === "sol") return is32Bytes(word) && word !== "11111111111111111111111111111111";
  return readAddress(chain === "hyperliquid" ? "eth" : chain, word) !== null;
}

/** Null when it is neither. Sixty-four hex digits are a transaction first. A short Solana address could be one of NEAR's or Sui's, and is an address first. */
export function isHash(text: string, chain: Chain | null = null): boolean | null {
  const kinds = findRefs(text, chain).map((ref) => ref.kind);
  if (kinds.length === 0) return null;
  return !kinds.includes("address") || (kinds[0] !== "address" && /(?:^|[^0-9a-fA-F])[0-9a-fA-F]{64}(?:$|[^0-9a-fA-F])/.test(text));
}
