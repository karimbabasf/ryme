import type { Coin } from "../../wallet";
import { MoveRow } from "../activity/MoveRow";
import { useWallet } from "../context";
import { t } from "../i18n";
import { revealing, stagger } from "../motion";

/** Everything that happened to one coin, in the rows of the Activity tab. It rises into the card the chart has just left. */
export function ActivityList({ coin, card }: { coin: Coin; card: string }) {
  const items = useWallet((s) => s.activity[coin.id]);
  const rise = (place: number) => ({ "data-enter": "rise", "data-enter-wait": revealing + Math.min(place, 8) * stagger, "data-leave": "down", "data-within": card, "data-ride": `row-${coin.id}` }) as const;
  return (
    <div className="activity" data-testid="activity">
      <h3 className="activity-title" {...rise(0)}>
        {t("Activity")}
      </h3>
      {items === undefined ? (
        <div className="activity-none" role="status" {...rise(1)}>
          {t("Looking")}
        </div>
      ) : items.length === 0 ? (
        <div className="activity-none" {...rise(1)}>
          {t("Nothing has happened with your {coin} yet.", { coin: coin.symbol })}
        </div>
      ) : (
        <ul>
          {items.map((item, i) => (
            <li key={item.id} {...rise(i + 1)}>
              <MoveRow move={item} coin={coin.id} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
