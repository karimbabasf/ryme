/** A GIF and a PNG from frames of color numbers. Both keep the exact colors, and nothing is worked out twice. */
import { deflateSync } from "node:zlib";

const big = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const small = (n) => Buffer.from([n & 255, n >> 8]);

/**
 * GIF's LZW for 16 colors. Where `free` says so a pixel may also be `clear`, and takes whichever makes the longer match.
 * A full dictionary is thrown away (`fresh`) or kept: a picture of rows that repeat does better with the one it has.
 */
function squeeze(pixels, free, clear, fresh) {
  const out = [], next = new Int16Array(4096 * 16);
  let bits = 0, held = 0, size = 5, last = 17, code = -1;
  const put = (value) => { held |= value << bits; bits += size; while (bits >= 8) { out.push(held & 255); held >>>= 8; bits -= 8; } };
  put(16);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = free?.[i] ? clear : pixels[i];
    if (code < 0) { code = pixel; continue; }
    const known = next[code * 16 + pixel] || next[code * 16 + pixels[i]];
    if (known) { code = known; continue; }
    put(code);
    if (last < 4095) {
      next[code * 16 + pixel] = ++last;
      if (last === 1 << size) size++;
    } else if (fresh) {
      put(16); next.fill(0); size = 5; last = 17;
    }
    code = pixel;
  }
  put(code); put(17);
  if (bits) out.push(held & 255);
  const parts = [Buffer.from([4])];
  for (let i = 0; i < out.length; i += 255) parts.push(Buffer.from([Math.min(255, out.length - i)]), Buffer.from(out.slice(i, i + 255)));
  return Buffer.concat([...parts, Buffer.from([0])]);
}

/** Loops for good. Each frame holds only the box that changed, and is `clear` where that is shorter and nothing changed. */
export function gif({ frames, delays, cols, rows, scale, colors, clear }) {
  const table = Buffer.alloc(48);
  colors.forEach((color, i) => table.set(color, i * 3));
  const parts = [Buffer.from("GIF89a"), small(cols * scale), small(rows * scale), Buffer.from([0xf3, 0, 0]), table, Buffer.from("\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00", "latin1")];
  let before = null;
  frames.forEach((frame, f) => {
    let [x0, y0, x1, y1] = before ? [cols, rows, -1, -1] : [0, 0, cols - 1, rows - 1];
    if (before) frame.forEach((c, i) => { if (c !== before[i]) { const x = i % cols, y = (i / cols) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } });
    if (x1 < 0) x0 = y0 = x1 = y1 = 0;
    const wide = (x1 - x0 + 1) * scale, high = (y1 - y0 + 1) * scale;
    const box = (color) => { const out = new Uint8Array(wide * high); for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) out[y * wide + x] = color((y0 + ((y / scale) | 0)) * cols + x0 + ((x / scale) | 0)); return out; };
    const pixels = box((i) => frame[i]), same = before && box((i) => frame[i] === before[i]);
    const tries = [true, false].flatMap((fresh) => [squeeze(pixels, null, clear, fresh), ...(same ? [squeeze(pixels, same, clear, fresh)] : [])]);
    parts.push(Buffer.from([0x21, 0xf9, 4, 0b101]), small(delays[f]), Buffer.from([clear, 0, 0x2c]), small(x0 * scale), small(y0 * scale), small(wide), small(high), Buffer.from([0]), tries.sort((a, b) => a.length - b.length)[0]);
    before = frame;
  });
  return Buffer.concat([...parts, Buffer.from([0x3b])]);
}

export function png({ frame, cols, rows, scale, colors, clear }) {
  const wide = cols * scale, high = rows * scale, raw = Buffer.alloc((wide / 2 + 1) * high);
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) raw[y * (wide / 2 + 1) + 1 + (x >> 1)] |= frame[((y / scale) | 0) * cols + ((x / scale) | 0)] << (x & 1 ? 0 : 4);
  const crcs = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]); let crc = -1; for (const b of body) crc = crcs[(crc ^ b) & 255] ^ (crc >>> 8); return Buffer.concat([big(data.length), body, big(~crc)]); };
  const palette = Buffer.alloc((clear + 1) * 3), alpha = Buffer.alloc(clear + 1, 255);
  colors.forEach((color, i) => palette.set(color, i * 3));
  alpha[clear] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", Buffer.concat([big(wide), big(high), Buffer.from([4, 3, 0, 0, 0])])), chunk("PLTE", palette), chunk("tRNS", alpha), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
