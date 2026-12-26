import { type Json, JsonNumber, list, text } from "../../engine/json";
import { type Num, read } from "../num";

/** What a service says, read with no trust in it: every number by its own digits, and null for whatever isn't one. */
export type Said = Json | undefined;

/** Deeper in, by a path such as "a.b.0.c". */
export function dig(json: Said, path: string): Said {
  let here = json;
  for (const key of path.split(".")) {
    if (Array.isArray(here)) here = /^\d{1,6}$/.test(key) ? here[Number(key)] : undefined;
    else here = typeof here === "object" && here !== null && !(here instanceof JsonNumber) && Object.hasOwn(here, key) ? here[key] : undefined;
  }
  return here;
}
export const rows = (json: Said, path = ""): readonly Json[] => list(path === "" ? json : dig(json, path)) ?? [];
export const textAt = (json: Said, path: string): string | null => text(dig(json, path));
/** Not there, or there and nothing. */
export const isNone = (json: Said): json is null | undefined => json === undefined || json === null;

const written = (json: Said): string | null => (json instanceof JsonNumber ? json.text : text(json));

/** "0x1a" as a number, and "0x" for nothing. Digits of other writing are none: a stranger can write them into a token. */
export function hexUnits(said: string | null | undefined): bigint | null {
  if (said == null || !/^0x[0-9a-fA-F]{0,64}$/.test(said)) return null;
  return said === "0x" ? 0n : BigInt(said);
}

/** A whole number of units of any size, with its sign, written as digits or as 0x. */
export function unitsAt(json: Said, path = ""): bigint | null {
  const said = written(path === "" ? json : dig(json, path));
  if (said === null) return null;
  return said.startsWith("0x") ? hexUnits(said) : /^-?[0-9]{1,99}$/.test(said) ? BigInt(said) : null;
}

/** A number with a fraction, as a service writes it in whole coins. */
export function fractionAt(json: Said, path = ""): Num | null {
  const said = written(path === "" ? json : dig(json, path));
  return said !== null && /^-?[0-9]{1,60}(?:\.[0-9]{1,60})?(?:[eE][+-]?[0-9]{1,2})?$/.test(said) ? read(said) : null;
}

export function wholeAt(json: Said, path = ""): number | null {
  const units = unitsAt(json, path);
  return units !== null && units >= 0n && units <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(units) : null;
}

export function numberAt(json: Said, path = ""): number | null {
  const said = written(path === "" ? json : dig(json, path));
  if (said === null || said.length > 400 || !/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(said)) return null;
  const value = Number(said);
  return Number.isFinite(value) ? value : null;
}

/** Seconds since 1970 as somebody else tells them, in this century or the last, in milliseconds. A clock that says anything else is no clock. */
export const saidTime = (seconds: number | null): number | null => (seconds !== null && seconds > 0 && seconds < 4_200_000_000 ? seconds * 1000 : null);
/** By a clock that counts in parts of a second, such as 1000 of them. */
export function timeAt(json: Said, path = "", parts = 1): number | null {
  const value = numberAt(json, path);
  return saidTime(value === null ? null : value / parts);
}
/** "2026-12-19T07:40:15.017Z", and the same with another zone or no fraction. */
export function dateAt(json: Said, path = ""): number | null {
  const said = text(path === "" ? json : dig(json, path));
  return said !== null && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:?\d\d)$/.test(said) ? saidTime(Date.parse(said) / 1000) : null;
}

/** Words of a stranger to search through. An error can be as long as whoever wrote it likes, and what it has to say is at the front. */
export const remarkAt = (json: Said, path = ""): string | null => text(path === "" ? json : dig(json, path))?.slice(0, 1000) ?? null;
