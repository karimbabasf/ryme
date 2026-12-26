import type { PointsTask } from "../../wallet";
import { dollarsAndCents } from "../format";
import { intl, t, tp } from "../i18n";
import type { IconName } from "../kit/Icon";

/** What a task is called, what counts for it and where it leads. */
export interface TaskWords {
  readonly icon: IconName;
  readonly title: string;
  readonly note: string;
  readonly way: "swap" | "receive" | "send" | "top";
  /** How the bar is cut. */
  readonly parts: number;
  /** What counts, as the server counts it (`server/supabase/migrations`). The same words as on iPhone. */
  readonly rules: readonly string[];
}

/** The button in a task's sheet that leads to where it is done. */
export const wayTitle = (way: TaskWords["way"]): string =>
  way === "swap" ? t("button|Swap") : way === "receive" ? t("button|Receive") : way === "send" ? t("button|Send") : t("button|Claim");

const swapCounts = () => t("A swap counts when it paid Ryme's fee."), once = () => t("Done once is done for good.");
const rulesOf: Readonly<Record<string, () => readonly string[]>> = {
  receive: () => [t("Deposits count, and so does plain NEAR sent to your wallet."), t("$5 or more in all, of any coin."), once()],
  swap: () => [t("$5 or more in all, into any coin."), swapCounts(), once()],
  send: () => [t("$10 or more in all, to addresses on other networks."), once()],
  coins: () => [t("Each swap $5 or more, into a coin you haven't swapped into before."), swapCounts(), once()],
  claims: () => [t("A claim on 7 of the last 14 days. The days don't have to be in a row."), once()],
  weeks: () => [t("A swap of $5 or more in 4 different weeks."), swapCounts(), once()],
  hold: () => [t("At least $25 in your wallet, every day for 30 days."), once()],
  volume: () => [t("All your swaps together reach $500."), swapCounts(), once()],
};
/** Every dollar swapped, which is no task and is never done. */
export const everyDollarRules = (): readonly string[] => [t("0.1 point for every dollar you swap, every time."), swapCounts()];

/** GRAM lives on its own chain here, where the server doesn't look. Not so on iPhone, where it lies in NEAR Intents like the others. */
export const butGram = () => t("Any coin but GRAM");
const each = () => t("$5 or more each time");

const tasks: Readonly<Record<string, () => readonly [IconName, title: string, hint: string, TaskWords["way"]]>> = {
  receive: () => ["down", t("Receive your first $5"), butGram(), "receive"],
  swap: () => ["swap", t("Swap your first $5"), butGram(), "swap"],
  send: () => ["up", t("Send $10 to another network"), butGram(), "send"],
  coins: () => ["coins", t("Swap into 3 different coins"), each(), "swap"],
  claims: () => ["boxes", t("Claim 7 times in 2 weeks"), t("Any 7 days"), "top"],
  weeks: () => ["weeks", t("Swap in 4 different weeks"), each(), "swap"],
  hold: () => ["wallet", t("Hold $25 for 30 days"), butGram(), "receive"],
  volume: () => ["swap", t("Swap $500 in total"), butGram(), "swap"],
};

/**
 * The server knows how many tasks there are, so one this app has no words for stays out of sight. `wasChecked` says the count also when it is nothing,
 * because somebody asked.
 */
export function wordsFor(task: PointsTask, wasChecked = false): TaskWords | null {
  const found = Object.hasOwn(tasks, task.id) ? tasks[task.id]?.() : undefined;
  if (!found) return null;
  const [icon, title, hint, way] = found;
  return { icon, title, way, rules: rulesOf[task.id]?.() ?? [once()], note: task.isDone ? t("status|Done") : task.reached > 0 || wasChecked ? progress(task) : hint, parts: task.measure === "coins" || task.measure === "weeks" ? task.goal : 1 };
}

const made = new Map<string, readonly [plain: Intl.NumberFormat, whole: Intl.NumberFormat]>();
/** Up to two decimals, as a count and as whole dollars: "12", "$5". */
function formats(): readonly [Intl.NumberFormat, Intl.NumberFormat] {
  let found = made.get(intl());
  if (!found) {
    const plain = new Intl.NumberFormat(intl(), { maximumFractionDigits: 2 });
    const whole = new Intl.NumberFormat(intl(), { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 0, maximumFractionDigits: 2 });
    made.set(intl(), (found = [plain, whole]));
  }
  return found;
}

/** "$3.20 of $5", "2 of 3", "12 of 30 days". */
function progress({ measure, reached, goal }: PointsTask): string {
  const [plain, whole] = formats();
  if (measure === "dollars") return t("{reached} of {goal}", { reached: reached > 0 ? dollarsAndCents(reached) : whole.format(0), goal: whole.format(goal) });
  if (measure === "days") return tp(goal, { one: "{reached} of {goal} day", other: "{reached} of {goal} days" }, { reached: plain.format(reached), goal: plain.format(goal) });
  return t("{reached} of {goal}", { reached: plain.format(reached), goal: plain.format(goal) });
}
