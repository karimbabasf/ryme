import type { Activity } from "../../wallet";
import { useApp } from "../context";
import { Button } from "../kit/Button";
import { Outcome } from "../kit/Outcome";
import { isBack } from "../words";
import type { SwapModel } from "./model";
import { t } from "../i18n";

export function SwapOutcome({ swap, activity }: { swap: SwapModel; activity: Activity }) {
  const { model } = useApp();
  const kind = activity.status.kind;
  const leave = () => model.show({ at: "list" });
  return (
    <Outcome
      activity={activity}
      leave={leave}
      actions={
        <>
          {isBack(activity) && (
            <Button onClick={() => model.swapAgain(swap)} id="swap-again">
              {t("Try again")}
            </Button>
          )}
          <Button look={kind === "done" ? "yellow" : isBack(activity) ? "plain" : "grey"} onClick={leave} id="swap-done">
            {t("Back to wallet")}
          </Button>
        </>
      }
    />
  );
}
