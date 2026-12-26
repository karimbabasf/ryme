import { type Amount, amount, parseAmount } from "../amount";
import type { Activity, ChartRange, Coin, Network, PricePoint } from "../wallet";

export const of = (text: string): Amount => parseAmount(text)!;

export const words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor".split(" ");
export const password = "plain sample";

const network = (id: string, name: string, more: Partial<Network> = {}): Network => ({ id, name, canSend: true, takesComment: false, ...more });
const on = {
  btc: network("btc", "Bitcoin"),
  eth: network("eth", "Ethereum", { exchangeName: "Ethereum (ERC20)" }),
  base: network("base", "Base"),
  arb: network("arb", "Arbitrum", { exchangeName: "Arbitrum One" }),
  op: network("op", "Optimism"),
  sol: network("sol", "Solana", { exchangeName: "Solana (SPL)" }),
  near: network("near", "NEAR"),
  zec: network("zec", "Zcash"),
  doge: network("doge", "Dogecoin"),
  trx: network("trx", "Tron", { exchangeName: "Tron (TRC20)" }),
  xrp: network("xrp", "XRP Ledger", { canSend: false }),
  stellar: network("stellar", "Stellar", { canSend: false }),
  bnb: network("bsc", "BNB Chain", { exchangeName: "BNB Smart Chain (BEP20)" }),
  sui: network("sui", "Sui"),
  ton: network("ton", "TON", { takesComment: true }),
  avax: network("avax", "Avalanche", { exchangeName: "Avalanche C-Chain" }),
  ltc: network("ltc", "Litecoin"),
  bch: network("bch", "Bitcoin Cash"),
  ada: network("ada", "Cardano"),
  pol: network("pol", "Polygon"),
  hype: network("hype", "Hyperliquid"),
};

const coin = (id: string, name: string, decimals: number, price: number, dayChange: number, networks: Network[], balance = "0"): Coin => ({
  id, symbol: id.toUpperCase(), name, decimals, networks, hasChart: true, isDollar: id.startsWith("usd"), balance: of(balance), spendable: of(balance), price, dayChange, isOffered: true,
});

/** The numbers in the design's frames. */
export const coins: Coin[] = [
  coin("btc", "Bitcoin", 8, 97120.4, 0.0214, [on.btc], "0.06388"),
  coin("eth", "Ethereum", 18, 3612.88, -0.0082, [on.eth, on.base, on.arb], "1.2041"),
  { ...coin("gram", "Gram", 9, 2.94, 0.0031, [on.ton]), formerly: "TON", alsoCalled: ["TON", "Toncoin"], crosses: "ton" },
  coin("sol", "Solana", 9, 186.42, 0.0436, [on.sol], "3.418"),
  coin("usdc", "USD Coin", 6, 1, 0, [on.base, on.sol, on.eth, on.arb, on.near], "1204.5"),
  coin("near", "NEAR", 24, 5.12, 0.012, [on.near], "52.75"),
  coin("doge", "Dogecoin", 8, 0.42, -0.011, [on.doge], "482.1"),
  coin("link", "Chainlink", 18, 23.41, 0.0062, [on.eth], "2.85"),
  coin("usdt", "Tether", 6, 1, 0, [on.eth, on.trx, on.sol, on.ton]),
  coin("zec", "Zcash", 8, 412.1, 0.0541, [on.zec]),
  coin("xrp", "XRP", 6, 2.31, 0.0044, [on.xrp]),
  coin("bnb", "BNB", 18, 884.2, 0.0102, [on.bnb]),
  coin("sui", "Sui", 9, 3.18, -0.0211, [on.sui]),
  coin("avax", "Avalanche", 18, 24.61, 0.0178, [on.avax]),
  coin("arb", "Arbitrum", 18, 0.4127, -0.0094, [on.arb]),
  coin("op", "Optimism", 18, 0.7318, 0.0063, [on.op]),
  coin("ltc", "Litecoin", 8, 108.44, 0.0027, [on.ltc]),
  coin("bch", "Bitcoin Cash", 8, 534.9, -0.0058, [on.bch]),
  coin("ada", "Cardano", 6, 0.6241, 0.0136, [on.ada]),
  coin("trx", "Tron", 6, 0.2874, 0.0019, [on.trx]),
  coin("uni", "Uniswap", 18, 7.92, -0.0147, [on.eth]),
  coin("pol", "Polygon", 18, 0.2216, -0.0035, [on.pol]),
  coin("hype", "Hyperliquid", 8, 38.75, 0.0317, [on.hype]),
  coin("shib", "Shiba Inu", 18, 0.00000912, -0.0189, [on.eth]),
  coin("pepe", "Pepe", 18, 0.00001234, 0.0462, [on.eth]),
  coin("xlm", "Stellar", 7, 0.1213, 0.0041, [on.stellar]),
];

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const past = (id: string, days: number, what: Activity["what"], status: Activity["status"] = { kind: "done" }): Activity => ({ id, what, date: daysAgo(days), status, arrived: null, back: null });

export const history: Activity[] = [
  past("a1", 5, { kind: "received", amount: of("0.5"), coin: "eth" }),
  past("a2", 10, { kind: "swap", paid: of("903.22"), from: "usdc", got: of("0.25"), to: "eth" }),
  past("a3", 16, { kind: "sent", amount: of("0.1"), coin: "eth", to: "0x52908400098527886E0F7030069857D2E4169EE7", network: on.eth }),
  past("a4", 21, { kind: "received", amount: of("0.75"), coin: "eth" }),
  past("a5", 29, { kind: "swap", paid: of("0.2"), from: "eth", got: of("0.00742"), to: "btc" }),
  past("a6", 2, { kind: "received", amount: of("0.041"), coin: "btc" }),
  past("a7", 1, { kind: "sent", amount: of("1.5"), coin: "sol", to: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", network: on.sol }, { kind: "refunded" }),
  past("a8", 6, { kind: "received", amount: of("2912.4"), coin: "usdc" }),
];

/** Two sends that arrived, one of them to the address of every sample. */
export const paid: Activity[] = [
  past("a9", 1, { kind: "sent", amount: of("40"), coin: "usdc", to: "0x52908400098527886E0F7030069857D2E4169EE7", network: on.base }),
  past("a10", 5, { kind: "sent", amount: of("15"), coin: "usdc", to: "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", network: on.arb }),
];

/** The day of ETH as it is drawn in the frame. */
const ethDay = [778, 752, 757, 764, 757, 760, 774, 768, 747, 742, 749, 746, 752, 790, 826, 842, 858, 882, 886, 868, 862, 870, 866, 860, 876, 892, 880, 866, 858, 836, 796, 774, 773, 768, 763, 780, 804, 802, 797, 805, 807, 796, 800, 832, 858, 876, 906, 934];

const spans: Record<ChartRange, [number, number]> = { "1H": [3_600, 0.0031], "1D": [86_400, 0], "1W": [604_800, 0.046], "1M": [2_592_000, -0.071], "1Y": [31_536_000, 0.38] };

export function chart(of: Coin, range: ChartRange): PricePoint[] {
  if (of.price === null) return [];
  const [seconds, change] = spans[range];
  const end = of.price;
  const start = end / (1 + (range === "1D" ? (of.dayChange ?? 0) : of.isDollar ? change / 1000 : change));
  const at = (t: number) => new Date(Date.now() - seconds * 1000 * (1 - t));
  if (of.id === "eth" && range === "1D") {
    const [first, last] = [ethDay[0]!, ethDay.at(-1)!];
    return ethDay.map((y, i) => ({ date: at(i / (ethDay.length - 1)), price: start + ((y - first) / (last - first)) * (end - start) }));
  }
  let seed = [...of.id, ...range].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7919);
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
  const count = 120;
  const walk = [0];
  for (let i = 1; i < count; i++) walk.push(walk[i - 1]! * 0.96 + next());
  const size = of.isDollar ? end * 0.00004 : Math.max(Math.abs(end / start - 1), 0.01) * end * 0.22;
  return walk.map((step, i) => {
    const t = i / (count - 1);
    return { date: at(t), price: i === count - 1 ? end : start + (end - start) * t + (step - walk[count - 1]! * t) * size };
  });
}

const patterns: [RegExp, Network[]][] = [
  [/^0x[0-9a-fA-F]{40}$/, [on.eth, on.base, on.arb, on.op, on.bnb, on.pol, on.avax, on.hype]],
  [/^(bc1[02-9ac-hj-np-z]{39,59}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/, [on.btc]],
  [/^(UQ|EQ)[\w-]{46}$/, [on.ton]],
  [/^T[1-9A-HJ-NP-Za-km-z]{33}$/, [on.trx]],
  [/^D[1-9A-HJ-NP-Za-km-z]{33}$/, [on.doge]],
  [/^t1[1-9A-HJ-NP-Za-km-z]{33}$/, [on.zec]],
  [/^([a-z0-9_-]+\.near|[0-9a-f]{64})$/, [on.near]],
  [/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/, [on.xrp]],
  [/^[1-9A-HJ-NP-Za-km-z]{43,44}$/, [on.sol]],
];
export const networksFor = (address: string): Network[] => patterns.find(([pattern]) => pattern.test(address.trim()))?.[1] ?? [];

export function addressOn(id: string): string {
  const known: Record<string, string> = {
    btc: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
    sol: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    near: "98793cd91a3f870fb126f66285808c7e094afcfc4eda8a970f6648cdf0dbd6de",
    doge: "DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L",
    trx: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    zec: "t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU",
    ton: "UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG",
    stellar: "GDJ4JZXZELZD737NVFORH4PSSQDWFDZTKW3AIDKHYQG23ZXBPDGGQBJK",
    xrp: "rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh",
  };
  return known[id] ?? "0x52908400098527886E0F7030069857D2E4169EE7";
}

export const share = (a: Amount, top: bigint, bottom: bigint): Amount => amount((a.units * top) / bottom, a.scale);
