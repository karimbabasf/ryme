import { type Amount, compare } from "../amount";
import { readTon } from "../engine/addresses";
import { networkName, type NetworkId, paysOut, exchangeNames } from "../engine/networks";
import { coinsEn as written, shortAddress } from "../ui/format";
import type { Activity, Coin, CoinId, Network } from "../wallet";
import type { AgentCard, SavedCard, SendDraft, SwapDraft } from "./contract";

/** A part of a card about money, in the order it stands there. */
export const cardParts = ["coin", "amount", "address", "network", "goal"] as const;
export type CardPart = (typeof cardParts)[number];
/** For the model. */
export const partName: Record<CardPart, string> = { coin: "which coin", amount: "how much", address: "who gets it", network: "which network", goal: "the coin they get" };

/** What is still missing on it. */
export function missing(card: AgentCard): CardPart[] {
  if (card.kind === "send") {
    const { coin, amount, address, network } = card.draft;
    return (Object.entries({ coin, amount, address, network }) as [CardPart, unknown][]).flatMap(([part, value]) => (value === null ? [part] : []));
  }
  return card.kind === "swap" ? [...(card.draft.pay === null ? (["amount"] as const) : []), ...(card.draft.to === null ? (["goal"] as const) : [])] : [];
}
export const missingNames = (card: AgentCard): string => missing(card).map((part) => partName[part]).join(", ");

export type MoneyCard = Extract<AgentCard, { kind: "swap" | "send" }>;
/** A card that can end in money leaving. */
export const isMoney = (card: AgentCard): card is MoneyCard => card.kind === "swap" || card.kind === "send";
export const hasMoney = (cards: readonly SavedCard[]): boolean => cards.some((one) => isMoney(one.card));

const isSameAmount = (a: Amount | null, b: Amount | null): boolean => (a === null || b === null ? a === b : compare(a, b) === 0);
export const isSameSwap = (a: SwapDraft, b: SwapDraft): boolean => a.from === b.from && a.to === b.to && a.slippage === b.slippage && isSameAmount(a.pay, b.pay);
/** Apart from the addresses that are there to tap. */
export const isSameSend = (a: SendDraft, b: SendDraft): boolean => a.coin === b.coin && a.network?.id === b.network?.id && a.address === b.address && isSameAmount(a.amount, b.amount);

/** The same place: an EVM address in other capitals, and a TON one in its other spelling. */
export function isSamePlace(a: string, b: string): boolean {
  if (a === "" || b === "") return false;
  if (a === b || (/^0x[0-9a-fA-F]{40}$/.test(a) && a.toLowerCase() === b.toLowerCase())) return true;
  const raw = [a, b].map((one) => (one.length === 48 ? tonAccount(one) : null));
  return raw[0] !== null && raw[0] === raw[1];
}
function tonAccount(address: string): string | null {
  try {
    return readTon(address)?.raw ?? null;
  } catch {
    return null;
  }
}

/** A network as the wallet shows it, where no coin says more about it. Only GRAM leaves over TON, from its own address. */
export const networkOf = (id: NetworkId): Network => ({
  id, name: networkName(id), ...(exchangeNames[id] === undefined ? {} : { exchangeName: exchangeNames[id] }), canSend: id === "ton" || paysOut(id), takesComment: id === "ton",
});
/** The coin's own word on a network comes first: USDT can come in over TON and not leave over it. */
export const onCoin = (coin: Coin | null | undefined, id: string): Network | undefined => coin?.networks.find((one) => one.id === id);

/** "25 USDC to 0xb9Db...7a00 on Base", as far as it is there. */
export const sendWords = ({ amount, coin, address, network }: SendDraft): string =>
  [amount && written(amount), coin, address && `to ${shortAddress(address)}`, network && `on ${network.name}`].filter(Boolean).join(" ");
export const swapWords = ({ pay, from, to }: SwapDraft): string => `${pay ? `${written(pay)} ` : ""}${from}${to ? ` to ${to}` : ""}`;

// What became of a move

export const isBack = (move: Activity): boolean => move.status.kind === "refunded" || move.status.kind === "neverLeft";
export const coinOf = ({ what }: Activity): CoinId => (what.kind === "swap" ? what.from : what.coin);
export const touches = ({ what }: Activity, id: CoinId): boolean => (what.kind === "swap" ? what.from === id || what.to === id : what.coin === id);
/** What another try is about: only what came back, or the part that went through would go twice. Null when it is all of it. */
export const restOf = ({ arrived, back }: Activity): Amount | null => (arrived !== null || (back !== null && back.units > 0n) ? (back ?? { units: 0n, scale: 0 }) : null);
