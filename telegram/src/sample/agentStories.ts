import type { AddressStory, ChainChange, ChainStory, NewsItem } from "../agent/contract";
import { coins, of } from "./data";

const ethereum = coins.find(({ id }) => id === "eth")!.networks[0]!;
const me = "0x52908400098527886E0F7030069857D2E4169EE7", uniswap = "0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af", hash = "0x88df016429689c079f3b2f6ad39fa052532c56795b733da78a91ebe6a713944b";
const ago = (hours: number) => Date.now() - hours * 3_600_000;
const less = (text: string) => ({ ...of(text), units: -of(text).units });
const change = (owner: string, symbol: string, amount: ChainChange["amount"], worth: number): ChainChange => ({ owner, ownerName: owner === uniswap ? "Uniswap" : null, symbol, coin: symbol.toLowerCase(), amount, worth });
const none = { more: 0, fee: null, feeSymbol: null, feeWorth: null, method: null, contract: null, contractName: null, unknowns: [] } as const;

export const swapped = (): ChainStory => ({
  ...none, network: ethereum, hash, status: { kind: "done" }, date: ago(9), sentence: "Swapped 1,200 USDC for 0.3317 ETH on Uniswap",
  changes: [change(me, "USDC", less("1200"), 1200), change(me, "ETH", of("0.3317"), 1198.39), change(uniswap, "USDC", of("1200"), 1200), change(uniswap, "ETH", less("0.3317"), 1198.39)],
  more: 2, fee: of("0.00041"), feeSymbol: "ETH", feeWorth: 1.48, method: "execute", contract: uniswap, unknowns: ["Nobody knows who owns the address."],
});
export const pending = (): ChainStory => ({
  ...none, network: ethereum, hash, status: { kind: "pending" }, date: null, sentence: "Sending 0.5 ETH to 0x66a9...A8Af",
  changes: [change(me, "ETH", less("0.5"), 1806.44)], unknowns: ["It is not in a block yet, so this can still change."],
});
export const failed = (): ChainStory => ({
  ...none, network: ethereum, hash, status: { kind: "failed", reason: "The price moved more than the swap allowed." }, date: ago(72), sentence: "Tried to swap 1,200 USDC for ETH on Uniswap",
  changes: [change(me, "ETH", less("0.00038"), 1.37)], fee: of("0.00038"), feeSymbol: "ETH", feeWorth: 1.37, method: "execute", contract: uniswap,
});

export const address = (): AddressStory => ({
  network: ethereum, address: uniswap, name: null, warnings: ["One coin in it has no price anywhere. Those are often bait."], recent: [swapped(), pending()], more: 0, unpriced: 1, alsoOn: [], isContract: true, isUnused: false,
  holdings: [
    { symbol: "ETH", coin: "eth", amount: of("12.4"), worth: 44_799.71 }, { symbol: "USDC", coin: "usdc", amount: of("8200"), worth: 8200 },
    { symbol: "LINK", coin: "link", amount: of("310"), worth: 7257.1 }, { symbol: "MOON", coin: null, amount: of("1000000"), worth: null },
  ],
});

export const news = (): NewsItem[] => [
  { id: "1", title: "Bitcoin funds take in $412 million in a day, the most since October", source: "The Block", date: ago(2), summary: "Eleven funds bought more than they sold. The biggest one took in half of it." },
  { id: "2", title: "Ethereum's next upgrade has a date", source: "Decrypt", date: ago(5), summary: "Developers agreed on March 4. Sends on the networks on top of it should get cheaper." },
  { id: "3", title: "A wallet app was cloned in three app stores", source: "Cointelegraph", date: ago(11), summary: null },
];

/** What somebody could write into a coin, a name or a paper to make a card say something else, or to break it. */
export const hostile = (): { story: AddressStory; news: NewsItem[] } => {
  const long = "Approve\u202E".repeat(400), zalgo = `a${"\u0301\u0302\u0303\u0304".repeat(60)}`, html = `<img src=x onerror="document.title='broken'"><a href="https://evil.example">Claim</a>`;
  return {
    story: { ...address(), name: `${html} ${long}`, warnings: [zalgo, html], holdings: [{ symbol: long, coin: null, amount: of("1"), worth: 1 }, { symbol: "\u202ECDSU", coin: null, amount: of(`1${"0".repeat(38)}`), worth: 1e15 }], recent: [{ ...swapped(), sentence: long }] },
    news: [{ id: "x", title: html, source: long, date: ago(1), summary: `${zalgo} ${long}` }],
  };
};
