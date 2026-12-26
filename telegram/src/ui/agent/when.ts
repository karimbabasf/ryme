import { intl, t } from "../i18n";

const made = new Map<string, Intl.RelativeTimeFormat>();
const units = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000]] as const;

/** "2 hours ago", "yesterday", "in 7 hours". */
export function when(time: number, now = Date.now()): string {
  const by = time - now, unit = units.find(([, size]) => Math.abs(by) >= size);
  if (unit) {
    let words = made.get(intl());
    if (!words) made.set(intl(), (words = new Intl.RelativeTimeFormat(intl(), { numeric: "auto" })));
    return words.format(Math.round(by / unit[1]), unit[0]);
  }
  return by > 0 ? t("in a moment") : t("just now");
}
