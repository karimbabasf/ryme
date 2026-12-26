import type { Coin } from "../../wallet";

const files = import.meta.glob<string>("../coins/*.webp", { eager: true, query: "?url", import: "default" });
const bySymbol = new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -5).toUpperCase(), url]));

/** The coin's own mark, or its first letters. Sized by what holds it, so it can grow and shrink on the way. */
export function CoinIcon({ coin }: { coin: Pick<Coin, "symbol"> }) {
  const url = bySymbol.get(coin.symbol.toUpperCase());
  if (url) return <img className="coin-icon" src={url} alt="" decoding="sync" draggable={false} />;
  return (
    <span className="coin-icon coin-letters" aria-hidden="true">
      {coin.symbol.slice(0, 3)}
    </span>
  );
}
