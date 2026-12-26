import { useEffect, useState } from "react";
import type { Activity, Trail } from "../../wallet";
import { useApp } from "../context";

/** What proves a move. Asked again when it has come further: each step brings its own transactions. */
export function useTrail(move: Activity): Trail | null {
  const { model } = useApp();
  const [trail, setTrail] = useState<Trail | null>(null);
  const { kind } = move.status;
  useEffect(() => {
    let isOver = false;
    model.service.trail(move).then((found) => !isOver && found && setTrail(found), () => undefined);
    return () => void (isOver = true);
    // The move itself is a new object after every answer, and says nothing new by that.
  }, [model, move.id, kind]);
  return trail;
}
