/**
 * The part of Node's Buffer that @ton/core and @ton/crypto use, on top of Uint8Array. test/buffer.test.ts holds it to the
 * real one. Import this file before either of them: they reach for the global while they load.
 */
export class Bytes extends Uint8Array {
  static isBuffer(value: unknown): value is Bytes {
    return value instanceof Bytes;
  }

  static alloc(size: number): Bytes {
    return new Bytes(size);
  }

  static concat(pieces: readonly Uint8Array[]): Bytes {
    const whole = new Bytes(pieces.reduce((size, piece) => size + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    return whole;
  }

  static override from(value: unknown, encoding?: unknown): Bytes {
    if (typeof value === "string") return fromText(value, typeof encoding === "string" ? encoding : "utf8");
    if (value instanceof ArrayBuffer) return new Bytes(value);
    return new Bytes(value as ArrayLike<number>);
  }

  equals(that: Uint8Array): boolean {
    return this.length === that.length && this.every((byte, index) => byte === that[index]);
  }

  copy(target: Uint8Array, targetStart = 0, start = 0, end = this.length): number {
    const piece = this.subarray(start, Math.min(end, start + target.length - targetStart));
    target.set(piece, targetStart);
    return piece.length;
  }

  /** Shares its memory, as Node's does. */
  override slice(start?: number, end?: number): Bytes {
    return this.subarray(start, end) as Bytes;
  }

  override toString(encoding: string = "utf8"): string {
    if (encoding === "hex") return [...this].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (encoding === "base64") return btoa(Array.from(this, (byte) => String.fromCharCode(byte)).join(""));
    if (encoding === "utf8" || encoding === "utf-8") return new TextDecoder("utf-8", { ignoreBOM: true }).decode(this);
    throw new Error(`No such encoding here: ${encoding}`);
  }

  writeInt32LE(value: number, at = 0): number {
    new DataView(this.buffer as ArrayBuffer, this.byteOffset, this.byteLength).setInt32(at, value, true);
    return at + 4;
  }

  writeUInt32BE(value: number, at = 0): number {
    new DataView(this.buffer as ArrayBuffer, this.byteOffset, this.byteLength).setUint32(at, value, false);
    return at + 4;
  }
}

function fromText(text: string, encoding: string): Bytes {
  if (encoding === "utf8" || encoding === "utf-8") return new Bytes(new TextEncoder().encode(text));
  if (encoding === "base64") {
    const letters = atob(text.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, ""));
    return new Bytes(Array.from(letters, (letter) => letter.charCodeAt(0)));
  }
  if (encoding === "hex") return new Bytes((text.match(/^(?:[0-9a-f]{2})*/i)?.[0].match(/../g) ?? []).map((pair) => parseInt(pair, 16)));
  throw new Error(`No such encoding here: ${encoding}`);
}

const place = globalThis as { Buffer?: unknown };
place.Buffer ??= Bytes;
