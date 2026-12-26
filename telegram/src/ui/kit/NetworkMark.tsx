import type { Network } from "../../wallet";
import { CoinIcon } from "./CoinIcon";

/** Every network wears the mark of its own coin, and Base, which has none, its own. */
const marks: Record<string, string> = { bsc: "BNB", tron: "TRX", cardano: "ADA", aptos: "APT", stellar: "XLM" };
export const markOf = (network: string): string => marks[network] ?? network;

export function NetworkMark({ network }: { network: Network }) {
  return (
    <span className="network-mark">
      <CoinIcon coin={{ symbol: markOf(network.id) }} />
    </span>
  );
}
