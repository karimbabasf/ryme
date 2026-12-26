import type { Activity, CoinId } from "../../wallet";
import { useApp } from "../context";
import { CoinIcon } from "../kit/CoinIcon";
import { Icon } from "../kit/Icon";

/** The coin, and what happened to it. A swap shows both of its coins. */
export function MoveIcon({ what }: { what: Activity["what"] }) {
  const { model } = useApp();
  const coin = (id: CoinId) => <CoinIcon coin={model.coin(id) ?? { symbol: "?" }} />;
  return (
    <span className="move-icon" aria-hidden="true">
      {what.kind === "swap" ? (
        <>
          <span className="move-from">{coin(what.from)}</span>
          <span className="move-to">{coin(what.to)}</span>
        </>
      ) : (
        <>
          {coin(what.coin)}
          <span className="move-badge">
            <Icon name={what.kind === "sent" ? "up" : "down"} size={11.5} />
          </span>
        </>
      )}
    </span>
  );
}
