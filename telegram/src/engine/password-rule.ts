import list from "../../../Ryme/Resources/common-passwords.txt?raw";
import { isShort } from "./passwords";

/** The iPhone app's list, and what people here would add to it. With the digits and marks at the ends taken off. */
const common = new Set([
  ...list.split("\n").filter(Boolean),
  ...`mypassword login administrator trustno trustnoone iphone telegram mywallet cryptowallet bitcoin ethereum toncoin crypto hodl tothemoon ryme rymewallet hellohello
   helloworld jesuschrist godisgood onetwothree senha contrasena motdepasse haslo parol privet qweasdzxc`.split(/\s+/),
]);

const rows = ["abcdefghijklmnopqrstuvwxyz", "01234567890123456789", "qwertyuiopasdfghjklzxcvbnm", "1234567890qwertyuiop", "1qaz2wsx3edc4rfv5tgb", "1q2w3e4r5t6y7u8i9o0p"];
const runs = rows.flatMap((row) => [row, [...row].reverse().join("")]);

const plain = (text: string): string =>
  text.replace(/[@4]/g, "a").replace(/3/g, "e").replace(/[1!|]/g, "i").replace(/0/g, "o").replace(/[$5]/g, "s").replace(/7/g, "t");

/** Whether a stranger would try it early: everything the iPhone app refuses, and dates, phone numbers and "p@ssw0rd" as well. */
export function isWeak(password: string): boolean {
  if (isShort(password)) return true;
  const text = password.normalize("NFC").toLowerCase();
  if (new Set(text).size < 5) return true;
  // Dates, phone numbers and PIN codes.
  if (/^[\d\s.+/-]+$/.test(text) && text.replace(/\D/g, "").length < 14) return true;
  // One piece, again and again.
  if (/^(.+)\1+$/s.test(text)) return true;
  // "Password123!" is "password" with the tail everybody adds. Three letters or fewer around a long one change nothing.
  const core = text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""), isWord = [...core].length >= 4;
  if (common.has(text) || common.has(plain(text)) || (isWord && (common.has(core) || common.has(plain(core))))) return true;
  return runs.some((run) => run.includes(text)) || (isWord && core.length < 8 && runs.some((run) => run.includes(core)));
}
