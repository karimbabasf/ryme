import type { Coin } from "../wallet";
import { findRefs, isHash } from "./chains/ref";
import { OwnWords } from "./own-words";
import { words } from "./pattern";
import { canBeATextOfOthers, isAboutAText, type NetworksOf, PlainWords } from "./plain-words";

/** The addresses among these words, in their order. */
export const addressesIn = (said: readonly string[]): string[] => said.flatMap((word) => findRefs(word)).flatMap((ref) => (ref.kind === "address" && isHash(ref.id) === false ? [ref.id] : []));

/** Those in one message that are theirs to pay. Not the one in a text of somebody else, which may be a scam, and not one that they only ask about, or want nothing to go to. */
export function given(message: string, last: string | null | undefined, offer: string | null | undefined, coins: readonly Coin[], networks: NetworksOf): string[] {
  const own = OwnWords.in(message), lines = own.text.split("\n").filter((line) => line !== "").map(words);
  if (isAboutAText(message) || canBeATextOfOthers(last, offer)) return [];
  if ((own.isAsking || own.isNo) && new PlainWords(message, coins, networks).form === null) return [];
  // "This came today:" and then more than an address is what somebody else wrote.
  const end = lines.findIndex((line, index) => line.at(-1)?.endsWith(":") === true && index + 1 < lines.length && (lines[index + 1]!.length > 1 || addressesIn(lines[index + 1]!).length === 0));
  return addressesIn((end < 0 ? lines : lines.slice(0, end)).flat());
}
