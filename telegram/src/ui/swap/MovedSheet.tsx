import type { Coin } from "../../wallet";
import { amountOf } from "../format";
import { Approve } from "../kit/Approve";
import { Button } from "../kit/Button";
import { Sheet } from "../kit/Sheet";
import { useStore } from "../store";
import type { SwapModel } from "./model";
import { t } from "../i18n";

/** The price got worse between the look and the tap. Nothing has moved, and the new price has to be said yes to. */
export function MovedSheet({ swap, to }: { swap: SwapModel; to: Coin }) {
  const { moved, quote } = useStore(swap, (s) => s);
  const isNew = quote !== null && quote !== moved && swap.isReady;
  return (
    <Sheet title={t("The price moved")} close={() => swap.dropMoved()}>
      <p className="sheet-text">{t("Your money has not moved.")}</p>
      <dl className="facts in-card" aria-live="polite">
        <div>
          <dt>{t("Before")}</dt>
          <dd className="was">{moved && amountOf(to, moved.get)}</dd>
        </div>
        <div>
          <dt>{t("Now")}</dt>
          <dd>{isNew ? amountOf(to, quote.get) : t("Getting a price")}</dd>
        </div>
        <div>
          <dt>{t("You'll get at least")}</dt>
          <dd>{isNew ? amountOf(to, quote.minimum) : ""}</dd>
        </div>
      </dl>
      <div className="sheet-foot">
        <Approve approving={swap.approving} verb={t("Swap at the new price")} going={t("Swapping")} waitsFor={isNew ? null : t("Getting a price")} purpose={t("Enter your wallet password to swap at the new price.")} submit={(approval) => swap.submit(approval)} />
        <Button look="plain" onClick={() => swap.dropMoved()} id="moved-cancel">
          {t("Cancel")}
        </Button>
      </div>
    </Sheet>
  );
}
