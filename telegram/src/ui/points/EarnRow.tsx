import type { CSSProperties } from "react";
import { t } from "../i18n";
import { Icon, type IconName } from "../kit/Icon";
import { Spinner } from "../kit/Spinner";
import { pointsText } from "./units";

interface Props {
  id?: string;
  icon: IconName;
  title: string;
  note: string;
  points: number;
  parts?: number;
  share?: number;
  isDone?: boolean;
  isChecking?: boolean;
  /** On a grey card its controls are white. */
  isOnCard?: boolean;
  /** Brings up what counts for it. Never straight to a swap or a send. */
  open: () => void;
  check?: () => void;
}

/** One way to earn. A tap brings up what counts for it, and the small button asks the server to count again. */
export function EarnRow({ id, icon, title, note, points, parts = 0, share = 0, isDone = false, isChecking = false, isOnCard = false, open, check }: Props) {
  return (
    <div className="earn" data-done={isDone || undefined} data-card={isOnCard || undefined}>
      <button type="button" className="earn-main" aria-haspopup="dialog" data-testid={id ? `task-${id}` : "every-dollar"} onClick={open}>
        <span className="earn-mark">
          <Icon name={isDone ? "check" : icon} />
        </span>
        <span className="earn-words">
          <span className="earn-title">{title}</span>
          <span className="earn-note">{note}</span>
          {parts > 0 && !isDone && share > 0 && (
            <span className="earn-bar">
              {Array.from({ length: parts }, (_, part) => (
                <span key={part} style={{ "--share": Math.min(1, Math.max(0, share * parts - part)) } as CSSProperties} />
              ))}
            </span>
          )}
        </span>
        <span className="earn-points">+{pointsText(points)}</span>
      </button>
      {check && !isDone && (
        <button type="button" className="earn-check" disabled={isChecking} aria-label={isChecking ? t("Checking") : t("Check {task}", { task: title })} data-testid={`check-${id}`} data-enter="fade" data-leave="" onClick={check}>
          {/* Keeps its width while it turns. */}
          <span data-off={isChecking || undefined}>{t("button|Check")}</span>
          {isChecking && <Spinner size={16} />}
        </button>
      )}
    </div>
  );
}
