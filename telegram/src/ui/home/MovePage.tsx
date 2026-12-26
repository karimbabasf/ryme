import { useEffect, useState } from "react";
import type { Activity } from "../../wallet";
import { useApp } from "../context";
import { glide } from "../glide";
import { Button } from "../kit/Button";
import { Outcome } from "../kit/Outcome";
import { Details } from "./Details";
import { t } from "../i18n";
import { succeeded, useBack } from "../shell";
import { isOver, stand } from "../words";

/** One move from its card on Home, followed until it ends. */
export function MovePage({ move: first }: { move: Activity }) {
  const { model } = useApp();
  const [move, setMove] = useState(first);
  useBack(() => model.go(null));
  useEffect(() => {
    let last = first;
    return model.service.follow(first, (next) => {
      if (stand(next) !== stand(last)) glide(() => setMove(next));
      else setMove(next);
      if (isOver(next) && !isOver(last)) {
        if (next.status.kind === "done") succeeded();
        void model.refresh();
      }
      last = next;
    });
  }, [model, first]);
  return (
    <Outcome
      activity={move}
      leave={() => model.go(null)}
      actions={
        <Button look={isOver(move) ? "yellow" : "grey"} onClick={() => model.go(null)} id="move-done">
          {t("Back to wallet")}
        </Button>
      }
    >
      <Details move={move} />
    </Outcome>
  );
}
