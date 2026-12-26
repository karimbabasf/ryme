import { readTon, writeTon } from "../../engine/addresses";
import type { Activity } from "../../wallet";
import { t } from "../i18n";

/** One spelling per place. Only Ethereum's addresses may be written in either case, and on TON one account has several: who was paid at one of them was paid at all of them. */
const spelled = (address: string): string => {
  const ton = readTon(address);
  return ton ? writeTon(ton.raw) : /^0x[0-9a-f]{40}$/i.test(address) ? address.toLowerCase() : address;
};

export const isSameAddress = (a: string, b: string): boolean => a !== "" && (a === b || spelled(a) === spelled(b));

/** What every address of a network starts with says nothing. */
const always = /^(?:0x|bc1[qp]?|ltc1[qp]?|addr1[qv]?|(?:bitcoincash:)?q|[t](?=[a-z0-9]{33}$)|[ue]q(?=[\w-]{46}$))/;
const ends = (text: string): string => {
  const bare = spelled(text).toLowerCase().replace(always, "");
  return `${bare.slice(0, 3)} ${bare.slice(-4)}`;
};

/**
 * Scammers make addresses with the start and the end of one that somebody pays, and wait for the wrong one to be copied. By chance that is one in
 * hundreds of millions. The twin of `AddressText.looksLike`, and it knows TON's too.
 */
export const looksLike = (address: string, other: string): boolean =>
  address.length >= 25 && other.length >= 25 && !isSameAddress(address, other) && ends(address) === ends(other);

/** The one it imitates, of all who were paid from any device. Never for an address this phone itself has paid: a move from another device can't make a stranger of a friend. */
export const imitatedBy = (address: string, everybody: readonly string[], paidHere: readonly string[]): string | null =>
  paidHere.some((one) => isSameAddress(one, address)) ? null : (everybody.find((one) => looksLike(address, one)) ?? null);
export const fromHere = (history: readonly Activity[]): Activity[] => history.filter(({ elsewhere }) => !elsewhere);

/** Said under such an address. */
export const imitates = (): string => t("This isn't the address you paid before. It only starts and ends the same, which is a known scam. Copy it again from the person you're paying.");

/** Whoever has got something from this phone, the last one first, each once. */
export function paid(history: readonly Activity[]): string[] {
  const all = [...history].sort((a, b) => b.date.getTime() - a.date.getTime());
  return [...new Set(all.flatMap(({ what, status }) => (what.kind === "sent" && status.kind === "done" && what.to !== "" ? [what.to] : [])))];
}
