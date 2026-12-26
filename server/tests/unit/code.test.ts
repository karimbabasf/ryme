import { assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import { makeCode, readCode } from "../../supabase/functions/_shared/code.ts";
import { Refusal } from "../../supabase/functions/_shared/http.ts";

const secret = "sb_secret_for_tests", noon = Date.UTC(2026, 11, 19, 12);

Deno.test("a fresh code is good for five minutes and no longer", () => {
  const code = makeCode(secret, noon);
  assertEquals(readCode(secret, code, noon).until, new Date(noon + 300_000).toISOString());
  assertEquals(readCode(secret, code, noon + 299_000).code, code);
  assertEquals(assertThrows(() => readCode(secret, code, noon + 301_000), Refusal).word, "code");
});

Deno.test("two codes of the same moment differ", () => {
  assertNotEquals(makeCode(secret, noon), makeCode(secret, noon));
});

Deno.test("a code nobody here made is refused", () => {
  const code = makeCode(secret, noon), other = makeCode("another server", noon);
  const flipped = (code[10] === "A" ? "B" : "A");
  for (const bad of [other, code.slice(0, 10) + flipped + code.slice(11), code.slice(0, -1), code + "A", "", "x", "{}", "é".repeat(54)]) {
    assertEquals(assertThrows(() => readCode(secret, bad, noon), Refusal).word, "code", bad);
  }
});

Deno.test("a code from the future is refused, because only this server's clock counts", () => {
  assertThrows(() => readCode(secret, makeCode(secret, noon + 60_000), noon), Refusal);
  readCode(secret, makeCode(secret, noon + 5_000), noon); // two machines a little apart
});
