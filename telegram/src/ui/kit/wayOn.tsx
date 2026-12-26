import { useEffect, useState } from "react";
import type { WalletProblem } from "../../wallet";
import { time } from "../format";
import { t } from "../i18n";

/** What gets somebody past a problem, as in WayOn.swift. The button under the words asks for exactly this, or it sends people around in circles. */
export type WayOn =
  | { kind: "newPrice" | "biggerAmount" | "smallerAmount" | "otherAddress" | "seeActivity" | "tryAgain" }
  | { kind: "wait"; until: Date };

/** No `default`, so a new problem doesn't build before somebody has thought about its button. */
export function wayOn(problem: WalletProblem): WayOn {
  switch (problem.kind) {
    case "quoteExpired":
    case "noPrice":
    case "priceMoved":
      return { kind: "newPrice" };
    case "stillChecking":
      return { kind: "wait", until: problem.until };
    case "tooCostly":
    case "belowMinimum":
      return { kind: "biggerAmount" };
    case "notEnough":
    case "needsFee":
      return { kind: "smallerAmount" };
    case "badAddress":
    case "ownAddress":
    case "coinAddress":
    case "cannotSendThere":
      return { kind: "otherAddress" };
    case "alreadySent":
    case "lastMayHaveGone":
      return { kind: "seeActivity" };
    case "offline":
    case "noNetwork":
    case "silent":
    case "paused":
    case "faceRefused":
    case "wrongPassword":
    case "waitBeforeTrying":
    case "weakPassword":
    case "wordsStayHidden":
    case "unknownWord":
    case "wordsDoNotMatch":
    case "otherWallet":
    case "oldWallet":
    case "notTrusted":
    case "wrongClock":
    case "keyTrouble":
    case "notSaved":
      return { kind: "tryAgain" };
  }
}

export function wayTitle(way: WayOn): string {
  switch (way.kind) {
    case "newPrice": return t("Get a new price");
    case "biggerAmount": return t("Try a bigger amount");
    case "smallerAmount": return t("Try a smaller amount");
    case "otherAddress": return t("Check the address");
    case "seeActivity": return t("See activity");
    case "tryAgain": return t("Try again");
    case "wait": return t("Wait until {time}", { time: time(way.until) });
  }
}

/** Something has to be typed first, and a tap on the same thing again would bring the same answer. */
export const needsEdit = ({ kind }: WayOn): boolean => kind === "biggerAmount" || kind === "smallerAmount" || kind === "otherAddress";

interface Props {
  problem: WalletProblem;
  /** They were sent to Activity from here and came back. */
  hasLooked?: boolean;
  /** Back to the form, on a page that has none of its own. */
  edit?: () => void;
  again: () => void;
  seeActivity: () => void;
  /** 44 tall, for a card in a chat. */
  isSmall?: boolean;
  id?: string;
}

/** The one button under a problem. Off while the way on is somewhere else on the page, or not there yet. */
export function WayOnButton({ problem, hasLooked = false, edit, again, seeActivity, isSmall = false, id }: Props) {
  const way = wayOn(problem), until = way.kind === "wait" ? way.until.getTime() : null;
  const [waited, setWaited] = useState<number | null>(null);
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => setWaited(until), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  const hasWaited = until !== null && waited === until, isAgain = hasWaited || (way.kind === "seeActivity" && hasLooked);
  const title = isAgain ? wayTitle({ kind: "tryAgain" }) : wayTitle(way);
  const press = () => {
    if (isAgain) again();
    else if (way.kind === "seeActivity") seeActivity();
    else if (needsEdit(way)) edit?.();
    else again();
  };
  return (
    <button type="button" className={isSmall ? "button yellow small" : "button yellow"} disabled={(until !== null && !hasWaited) || (needsEdit(way) && !edit)} data-testid={id} onClick={press}>
      <span key={title} className="trade">{title}</span>
    </button>
  );
}
