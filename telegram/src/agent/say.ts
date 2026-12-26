/** "a", "a and b", "a, b, and c". */
export const listed = (names: readonly string[]): string =>
  names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;

/** "+2.1%", with a sign always. */
export const percent = (value: number): string => `${value < 0 ? "-" : "+"}${Math.abs(value * 100).toFixed(1)}%`;

/** "5 min ago", from milliseconds. */
export function ago(gone: number): string {
  const seconds = Number.isFinite(gone) ? Math.min(gone / 1000, 4_200_000_000) : 0;
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.floor(seconds / 60)} min ago`;
  return seconds < 129_600 ? `${Math.round(seconds / 3600)} h ago` : `${Math.round(seconds / 86_400)} days ago`;
}

export const counted = (number: number, one: string, many = `${one}s`): string => `${number} ${number === 1 ? one : many}`;

/** Marks what a stranger wrote. The marks themselves can't come from outside: they are taken out here. */
export const quoted = (text: string): string => `\u2039${text.replace(/[\u2039\u203A]/g, "")}\u203A`;
