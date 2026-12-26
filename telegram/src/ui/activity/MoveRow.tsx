import type { Activity, CoinId } from "../../wallet";
import { useApp, useHasSnapshot } from "../context";
import { Cubes } from "../kit/Cubes";
import { tap } from "../shell";
import { cardPlace, isBack } from "../words";
import { MoveIcon } from "./MoveIcon";
import { amountIn, change, isLive, summary, when } from "./moves";

/** One move in a line, the same everywhere. Under an open coin (`coin`) it says what the move did to that one. */
export function MoveRow({ move, coin }: { move: Activity; coin?: CoinId }) {
  const { model } = useApp();
  // A coin gets its name with the first read, and a price changes nothing here.
  useHasSnapshot();
  const did = isLive(move) ? null : change(move, model.find, coin);
  // What came back changed nothing, so it has no sign and no color.
  const was = isBack(move) ? amountIn(move, model.find) : null, isGain = move.what.kind === "received" && move.status.kind === "done";
  return (
    <button type="button" className="past-row" data-testid="activity-row" onClick={() => (tap(), model.look(move))}>
      <MoveIcon what={move.what} />
      <span className="past-what">{summary(move, model.find)}</span>
      <span className="past-when">{move.status.kind === "done" ? when(move) : cardPlace(move, model.find)}</span>
      {isLive(move) ? <Cubes size={24} isWorking className="past-side" /> : (did ?? was) && <span className={`past-side${isGain ? " rise" : did ? "" : " quiet"}`}>{did ?? was}</span>}
    </button>
  );
}
