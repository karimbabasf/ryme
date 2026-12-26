import type { CSSProperties } from "react";
import { t, tp } from "../i18n";
import { Button } from "../kit/Button";
import { Icon, type IconName } from "../kit/Icon";
import { Sheet } from "../kit/Sheet";
import { hundredths, pointsText } from "./units";

interface Props {
  icon: IconName;
  title: string;
  /** What the row says: the hint, the count, or "Done". */
  note: string;
  points: number;
  /** Null for what has no end, like every dollar swapped. */
  share: number | null;
  isDone: boolean;
  isChecking: boolean;
  rules: readonly string[];
  /** The button that leads to where it is done. */
  way: string;
  go: () => void;
  check?: () => void;
  close: () => void;
}

/** A way to earn up close, as on iPhone: what it gives, how far along it is, what counts, the check, and the way to do it. */
export function TaskSheet({ icon, title, note, points, share, isDone, isChecking, rules, way, go, check, close }: Props) {
  const hasCheck = !!check && !isDone;
  return (
    <Sheet
      title={title}
      under={tp(hundredths(points), { one: "+{points} points", other: "+{points} points" }, { points: pointsText(points) })}
      canDrag
      icon={
        <span className="task-mark" data-done={isDone || undefined}>
          <Icon name={isDone ? "check" : icon} size={22} />
        </span>
      }
      close={close}
    >
      <div className="task-sheet" data-testid="task-sheet">
        {/* The answer of a check lands here. */}
        <p className="task-progress" role="status" data-testid="task-sheet-progress">
          {note}
        </p>
        {(share !== null || isDone) && (
          <span className="task-bar" style={{ "--share": isDone ? 1 : Math.min(1, Math.max(0, share ?? 0)) } as CSSProperties} />
        )}
        <ul className="task-rules">
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
        {!isDone && (
          <div className="sheet-foot">
            {hasCheck && (
              <Button id="task-sheet-check" isBusy={isChecking} onClick={check}>
                {isChecking ? t("Checking") : t("button|Check")}
              </Button>
            )}
            <Button look={hasCheck ? "plain" : "yellow"} id="task-sheet-go" onClick={go}>
              {way}
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
