/**
 * JSON with two habits the money needs. A number keeps the text it was written in, because the quote signature covers
 * that text. An object that names a key twice is refused, because two readers could disagree about it.
 */
export type Json = null | boolean | string | JsonNumber | Json[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: Json;
}

export class JsonNumber {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

export class Malformed extends Error {
  constructor() {
    super("Malformed JSON");
    this.name = "Malformed";
  }
}

export const num = (value: number | bigint): JsonNumber => new JsonNumber(String(value));

/** The most intents.near can count. */
export const maxUnits = 2n ** 128n - 1n;

export const isObject = (json: Json | undefined): json is JsonObject =>
  typeof json === "object" && json !== null && !Array.isArray(json) && !(json instanceof JsonNumber);

export function at(json: Json | undefined, ...path: string[]): Json | undefined {
  let here = json;
  for (const key of path) here = isObject(here) && Object.hasOwn(here, key) ? here[key] : undefined;
  return here;
}

export const text = (json: Json | undefined): string | null => (typeof json === "string" ? json : null);
export const list = (json: Json | undefined): Json[] | null => (Array.isArray(json) ? json : null);
export const flag = (json: Json | undefined): boolean | null => (typeof json === "boolean" ? json : null);

const written = (json: Json | undefined): string | null => (json instanceof JsonNumber ? json.text : text(json));

/** A finite number, written as a number or as text. */
export function number(json: Json | undefined): number | null {
  const found = written(json);
  if (found === null || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(found)) return null;
  const value = Number(found);
  return Number.isFinite(value) ? value : null;
}

/** Plain decimal digits that fit what intents.near can count. Anything else is null and never zero. */
export function digits(found: string): bigint | null {
  if (!/^[0-9]{1,64}$/.test(found)) return null;
  const value = BigInt(found);
  return value <= maxUnits ? value : null;
}

/** A whole number of base units, exactly. Anything else, a sign or an exponent included, is null and never zero. */
export function units(json: Json | undefined): bigint | null {
  const found = written(json);
  return found === null ? null : digits(found);
}

/** What JavaScript calls empty: the signer drops these from an optional field, and so a quote may carry them unasked. */
export function isEmpty(json: Json | undefined): boolean {
  if (json === undefined || json === null || json === false || json === "") return true;
  if (json instanceof JsonNumber) return Number(json.text) === 0;
  return Array.isArray(json) && json.length === 0;
}

/** The text json-stable-stringify writes: keys in order, no spaces, strings escaped as JavaScript escapes them. */
export function stableText(json: Json): string {
  if (json instanceof JsonNumber) return json.text;
  if (Array.isArray(json)) return `[${json.map(stableText).join(",")}]`;
  if (!isObject(json)) return JSON.stringify(json);
  return `{${Object.keys(json)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableText(json[key]!)}`)
    .join(",")}}`;
}

export const same = (a: Json | undefined, b: Json | undefined): boolean =>
  a === undefined || b === undefined ? a === b : stableText(a) === stableText(b);

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function parse(source: string | Uint8Array): Json {
  if (typeof source !== "string") {
    try {
      source = strict.decode(source);
    } catch {
      throw new Malformed();
    }
  }
  return new Parser(source).document();
}

export function tryParse(source: string | Uint8Array): Json | undefined {
  try {
    return parse(source);
  } catch {
    return undefined;
  }
}

const escapes: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

class Parser {
  private at = 0;
  private readonly source: string;
  constructor(source: string) {
    this.source = source;
  }

  document(): Json {
    const value = this.value(0);
    this.space();
    if (this.at !== this.source.length) throw new Malformed();
    return value;
  }

  private space(): void {
    for (;;) {
      const code = this.source.charCodeAt(this.at);
      if (code !== 0x20 && code !== 0x0a && code !== 0x0d && code !== 0x09) return;
      this.at += 1;
    }
  }

  private take(expected: string): void {
    if (!this.source.startsWith(expected, this.at)) throw new Malformed();
    this.at += expected.length;
  }

  private value(depth: number): Json {
    if (depth >= 64) throw new Malformed();
    this.space();
    switch (this.source[this.at]) {
      case "{":
        return this.object(depth);
      case "[":
        return this.array(depth);
      case '"':
        return this.string();
      case "t":
        this.take("true");
        return true;
      case "f":
        this.take("false");
        return false;
      case "n":
        this.take("null");
        return null;
      default:
        return this.number();
    }
  }

  private object(depth: number): JsonObject {
    this.take("{");
    const fields = Object.create(null) as Record<string, Json>;
    this.space();
    if (this.source[this.at] === "}") {
      this.at += 1;
      return fields;
    }
    for (;;) {
      this.space();
      const key = this.string();
      if (Object.hasOwn(fields, key)) throw new Malformed();
      this.space();
      this.take(":");
      fields[key] = this.value(depth + 1);
      this.space();
      if (this.source[this.at] === "}") {
        this.at += 1;
        return fields;
      }
      this.take(",");
    }
  }

  private array(depth: number): Json[] {
    this.take("[");
    const items: Json[] = [];
    this.space();
    if (this.source[this.at] === "]") {
      this.at += 1;
      return items;
    }
    for (;;) {
      items.push(this.value(depth + 1));
      this.space();
      if (this.source[this.at] === "]") {
        this.at += 1;
        return items;
      }
      this.take(",");
    }
  }

  private number(): JsonNumber {
    const form = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
    form.lastIndex = this.at;
    const found = form.exec(this.source);
    if (!found) throw new Malformed();
    this.at += found[0].length;
    return new JsonNumber(found[0]);
  }

  private string(): string {
    this.take('"');
    let out = "";
    for (;;) {
      const start = this.at;
      let code = this.source.charCodeAt(this.at);
      while (code >= 0x20 && code !== 0x22 && code !== 0x5c) code = this.source.charCodeAt((this.at += 1));
      out += this.source.slice(start, this.at);
      if (code === 0x22) {
        this.at += 1;
        return out;
      }
      // A raw control character, or the end of the text.
      if (code !== 0x5c) throw new Malformed();
      this.at += 1;
      out += this.escape();
    }
  }

  private escape(): string {
    const letter = this.source[this.at] ?? "";
    this.at += 1;
    if (letter !== "u") {
      const meant = escapes[letter];
      if (meant === undefined) throw new Malformed();
      return meant;
    }
    const high = this.hex4();
    if (high < 0xd800 || high > 0xdfff) return String.fromCharCode(high);
    this.take("\\u");
    const low = this.hex4();
    if (high > 0xdbff || low < 0xdc00 || low > 0xdfff) throw new Malformed();
    return String.fromCharCode(high, low);
  }

  private hex4(): number {
    const found = this.source.slice(this.at, this.at + 4);
    if (!/^[0-9a-fA-F]{4}$/.test(found)) throw new Malformed();
    this.at += 4;
    return parseInt(found, 16);
  }
}
