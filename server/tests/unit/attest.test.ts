import { assert, assertEquals, assertThrows } from "@std/assert";
import { checkAssertion, checkAttestation } from "../../supabase/functions/_shared/attest.ts";
import { base64, fromBase64, hash, utf8 } from "../../supabase/functions/_shared/bytes.ts";
import { Refusal } from "../../supabase/functions/_shared/http.ts";
import { PretendApple, type Wishes } from "../pretend-apple.ts";

// https://developer.apple.com/documentation/devicecheck/attestation-object-validation-guide, read 2026-12-19. Apple signed it under its real root.
const sample = {
  attestation: fromBase64(Deno.readTextFileSync(new URL("../fixtures/apple-attestation.txt", import.meta.url)).trim())!,
  key: "zgSY9YSD+7TaDXssY6WlOPVS1K3Lmk+pFhlcSWE+ZV0=", app: "1234567890.com.example.myapp",
  // The guide hands its challenge over as it is, where an app hands over its hash.
  clientDataHash: utf8("example_server_challenge"), now: new Date("2026-04-21T12:00:00Z"), allowsDevelopment: false, categories: [1],
};
const app = "35Z6P26CBD.com.rymewallet.app", challenge = hash(utf8("a code")), apple = new PretendApple(), now = new Date();

function pretend(wishes?: Wishes, change: Partial<Parameters<typeof checkAttestation>[0]> = {}) {
  const phone = apple.phone(app);
  return checkAttestation({ attestation: phone.attest(challenge, wishes), key: phone.key, app, clientDataHash: challenge, now, allowsDevelopment: false, root: apple.root, ...change });
}
const refused = (work: () => unknown, note?: string) => assertEquals(assertThrows(work, Refusal, undefined, note).word, "device", note);

Deno.test("Apple's own example is accepted, under Apple's real root", () => {
  const found = checkAttestation(sample);
  assertEquals(found.place, "production");
  assertEquals(base64(hash(found.publicKey)), sample.key);
});

Deno.test("the same example is refused for another challenge, app, key or day", () => {
  refused(() => checkAttestation({ ...sample, clientDataHash: utf8("example_server_challengf") }), "challenge");
  refused(() => checkAttestation({ ...sample, app: "1234567890.com.example.other" }), "app");
  refused(() => checkAttestation({ ...sample, key: base64(hash(utf8("another key"))) }), "key");
  refused(() => checkAttestation({ ...sample, now: new Date("2026-04-24T00:00:00Z") }), "a day after the certificate ended");
  refused(() => checkAttestation({ ...sample, now: new Date("2026-04-20T00:00:00Z") }), "a day before it began");
  refused(() => checkAttestation({ ...sample, categories: [2, 4] }), "not from TestFlight or the App Store");
});

Deno.test("no single changed byte outside the receipt gets through", () => {
  const receipt = { from: 0, to: 0 }, marker = utf8("receiptY"), bytes = sample.attestation;
  for (let at = 0; at < bytes.length; at++) if (marker.every((byte, index) => bytes[at + index] === byte)) receipt.from = at;
  receipt.to = receipt.from + marker.length + 2 + 3977;
  assert(receipt.from > 0);
  let tried = 0;
  for (let at = 0; at < bytes.length; at += 3) {
    if (at >= receipt.from && at < receipt.to) continue;
    const changed = bytes.slice();
    changed[at] ^= 1 << (at % 8);
    refused(() => checkAttestation({ ...sample, attestation: changed }), `byte ${at}`);
    tried++;
  }
  assert(tried > 600, `${tried}`);
});

Deno.test("a pretend chain of the same shape passes under its own root only", () => {
  assertEquals(pretend().place, "production");
  assertEquals(pretend({ category: 2 }).place, "production");
  refused(() => pretend({}, { root: undefined }), "Apple's root");
  refused(() => pretend({}, { root: new PretendApple().root }), "a stranger's root");
});

Deno.test("a key made in development counts only where that is allowed", () => {
  refused(() => pretend({ place: "appattestdevelop", category: 3 }));
  assertEquals(pretend({ place: "appattestdevelop", category: 3 }, { allowsDevelopment: true }).place, "development");
  refused(() => pretend({ place: "somethingelse" }, { allowsDevelopment: true }));
});

Deno.test("a chain that was bent is refused", () => {
  refused(() => pretend({ chain: (leaf) => [leaf] }), "no middle");
  refused(() => pretend({ chain: (leaf, middle) => [middle, leaf] }), "swapped");
  refused(() => pretend({ chain: (leaf, middle) => [leaf, middle, apple.root] }), "a third");
  refused(() => pretend({ chain: (leaf) => [leaf, leaf] }), "a leaf in the middle");
  refused(() => pretend({ isAuthority: false }), "a middle that may not sign others");
  refused(() => pretend({ middleSignedBy: new Uint8Array(48).fill(9) }), "a middle nobody vouched for");
  refused(() => pretend({ from: new Date(now.getTime() + 3600_000) }), "not yet");
  refused(() => pretend({ until: new Date(now.getTime() - 3600_000) }), "over");
});

Deno.test("what the phone says about itself has to fit", () => {
  refused(() => pretend({ counter: 1 }), "used before");
  refused(() => pretend({ app: "35Z6P26CBD.com.rymewallet.other" }), "another app");
  refused(() => pretend({ credential: hash(utf8("another")) }), "another key");
  refused(() => pretend({ format: "packed" }), "another format");
});

Deno.test("rubbish is refused and never an accident", () => {
  for (const attestation of [new Uint8Array(0), utf8("{}"), new Uint8Array(5000).fill(0x81), new Uint8Array(300).fill(0xFF), Uint8Array.from([0xA0])]) {
    refused(() => checkAttestation({ ...sample, attestation }));
  }
});

const request = utf8("POST /points/claim\nabc");

Deno.test("a request the phone signed is accepted, with its count", () => {
  const phone = apple.phone(app);
  assertEquals(checkAssertion({ assertion: phone.assert(request, 7), clientData: request, publicKey: phone.publicKey, app }), 7);
  // Newer phones add more behind the count.
  assertEquals(checkAssertion({ assertion: phone.assert(request, 8, app, Uint8Array.from([0xA0])), clientData: request, publicKey: phone.publicKey, app }), 8);
});

Deno.test("another request, phone or app is refused", () => {
  const phone = apple.phone(app), good = { assertion: phone.assert(request), clientData: request, publicKey: phone.publicKey, app };
  checkAssertion(good);
  refused(() => checkAssertion({ ...good, clientData: utf8("POST /points/claim\nabd") }), "another body");
  refused(() => checkAssertion({ ...good, publicKey: apple.phone(app).publicKey }), "another phone");
  refused(() => checkAssertion({ ...good, assertion: phone.assert(request, 3, "other.app") }), "another app");
  refused(() => checkAssertion({ ...good, assertion: phone.assert(request, 0) }), "a count of nothing");
  for (const assertion of [new Uint8Array(0), utf8("x"), Uint8Array.from([0xA0]), new Uint8Array(200).fill(0xFF)]) refused(() => checkAssertion({ ...good, assertion }), "rubbish");
});
