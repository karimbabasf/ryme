import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { base64 } from "@scure/base";
import { beforeAll, expect, test } from "vitest";
import { flag, type Json, num, parse, stableText } from "../../src/engine/json";
import { days } from "../../src/engine/clock";
import { dig, rows, textAt, wholeAt } from "../../src/agent/chains/json";
import { hexOf } from "../../src/agent/sealed/der";
import { binding, type IntelPapers, ProofTrouble } from "../../src/agent/sealed/hardware-proof";
import { type Kind, lock, LockTrouble, Opener, padded, type Question, requestLabel } from "../../src/agent/sealed/lock";
import { isGood, models } from "../../src/agent/sealed/near-door";
import { NearList, readRun } from "../../src/agent/sealed/near-list";
import { bent, fromHex, utf8 } from "./der-writer";
import { at, type Judging, objectAt, RecordedProof, setting, shipped } from "./recorded-proof";
import { fixture } from "./support";

/** SealedTests.swift: held to the vectors NEAR's four SDKs share (`e2ee-v4.json`), and to a real proof of 2026-12-20 that Phala's dcap-qvl 0.7.5 calls UpToDate (`model-proof.json`). */
const file = parse(fixture("e2ee-v4.json")), suite = dig(file, "suite")!;
const bytes = (path: string): Uint8Array => fromHex(at(suite, path));

/** What the model's side does: its signing seed in its other form, and the same lock from the inside. */
function opened(locked: string, label: Uint8Array): { frame: Uint8Array; secret: Uint8Array } {
  const blob = fromHex(locked), secret = x25519.getSharedSecret(sha512(bytes("model_private_key_hex")).slice(0, 32), blob.slice(0, 32));
  return { frame: xchacha20poly1305(hkdf(sha256, secret, undefined, utf8("ed25519_encryption"), 32), blob.slice(32, 56), label).decrypt(blob.slice(56)), secret };
}

test("the sizes are theirs", () => {
  const cases = rows(file, "padme_cases");
  expect(cases.length).toBe(16);
  for (const row of cases) {
    const size = wholeAt(row, "input")!;
    expect([padded(size, 256), padded(size, 64)], String(size)).toEqual([wholeAt(row, "req_padded"), wholeAt(row, "resp_padded")]);
  }
});

test.each(["request", "stream_request"])("their %s opens with our keys and labels", (name) => {
  const label = requestLabel(bytes("canonical_reply_public_key_hex"), at(suite, "model"), flag(dig(suite, `${name}.stream`)) === true);
  expect(hexOf(label)).toBe(at(suite, `${name}.aad_hex`));
  const { frame, secret } = opened(at(suite, `${name}.ciphertext_hex`), label);
  expect([hexOf(secret), frame[0], frame.length]).toEqual([at(suite, `${name}.shared_secret_hex`), 4, 256]);
});

test("their question is ours to the last bit, with their dice", () => {
  // Not in the Swift tests, because CryptoKit can't be given a key for the pair there.
  for (const name of ["request", "stream_request"]) {
    const isStream = name === "stream_request", said = fromHex(at(suite, `${name}.ciphertext_hex`)), body = utf8(stableText(dig(suite, `${name}.inner_json`)!));
    const dice = { reply: bytes("canonical_reply_public_key_hex"), pair: new Uint8Array(32).fill(1), nonce: bytes("request_nonce_hex"), seal: said.slice(32, 56) };
    const own = lock(body, bytes("model_public_key_hex"), at(suite, "model"), isStream, wholeAt(suite, "unix_secs")! * 1000, dice), { frame } = opened(own.locked, requestLabel(dice.reply, at(suite, "model"), isStream));
    const theirs = opened(hexOf(said), requestLabel(dice.reply, at(suite, "model"), isStream)).frame;
    // The head and the form are theirs. They write the keys of the JSON in another order, which nobody has to match.
    expect(hexOf(frame.slice(0, 25)), name).toBe(hexOf(theirs.slice(0, 25)));
    expect(frame.length).toBe(theirs.length);
    expect(stableText(parse(theirs.slice(29, 29 + new DataView(theirs.slice(25, 29).buffer).getUint32(0))))).toBe(new TextDecoder().decode(body));
  }
});

test("our question opens on their side", () => {
  const body = utf8('{"model":"m","stream":true,"messages":[]}'), key = bytes("model_public_key_hex"), now = Date.parse("2026-12-20T10:00:00Z");
  const question = lock(body, key, "m", true, now), reply = fromHex(question.replyKey), { frame, secret } = opened(question.locked, requestLabel(reply, "m", true));
  expect([hexOf(secret), hexOf(frame.slice(29, 29 + body.length)), hexOf(frame.slice(9, 25))]).toEqual([hexOf(question.secret), hexOf(body), hexOf(question.nonce)]);
  expect(new DataView(frame.slice(1, 9).buffer).getBigUint64(0)).toBe(BigInt(now / 1000));
  expect(frame.slice(29 + body.length).every((one) => one === 0)).toBe(true);
  expect(lock(body, key, "m", true, now).locked).not.toBe(question.locked);
  expect(() => opened(question.locked, requestLabel(reply, "other", true))).toThrow();
  expect(() => opened(question.locked, requestLabel(reply, "m", false))).toThrow();
  // A key that makes the same secret with everybody is no key: the few points of small order, and what is no point at all.
  for (const bad of [new Uint8Array(32), Uint8Array.of(1, ...new Uint8Array(31)), new Uint8Array(31), Uint8Array.of(0xec, ...new Uint8Array(30).fill(0xff), 0x7f), fromHex("26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05")]) {
    expect(() => lock(body, bad, "m", true, now), hexOf(bad)).toThrow(new LockTrouble("badKey"));
  }
  expect(() => lock(new Uint8Array(4_000_000), key, "m", true, now)).toThrow(new LockTrouble("broken"));
});

const question = (name: string, isStream: boolean): Question => ({ locked: "", replyKey: "", secret: bytes(`${name}.shared_secret_hex`), nonce: bytes("request_nonce_hex"), reply: bytes("canonical_reply_public_key_hex"), isStream });

test("their answers open in order and in no other", () => {
  expect(stableText(parse(new Opener(question("request", false)).open(at(suite, "json_response.ciphertext_hex"), "whole")))).toBe(stableText(dig(suite, "json_response.plaintext")!));

  const events = rows(suite, "sse.events").map((one) => at(one, "ciphertext_hex")), end = at(suite, "sse.end.ciphertext_hex"), stream = question("stream_request", true);
  const all = new Opener(stream);
  for (const [index, event] of events.entries()) expect(stableText(parse(all.open(event, "event")))).toBe(stableText(dig(suite, `sse.events.${index}.plaintext`)!));
  expect(stableText(parse(all.open(end, "end")))).toBe('{"chunk_count":2}');
  const abort = new Opener(stream);
  abort.open(events[0]!, "event");
  expect(wholeAt(parse(abort.open(at(suite, "sse.abort.ciphertext_hex"), "abort")), "chunk_count")).toBe(1);

  // Swapped, repeated, cut short, called something else, or changed by one bit.
  const fails = (opener: Opener, locked: string, kind: Kind) => expect(() => opener.open(locked, kind)).toThrow(new LockTrouble("broken"));
  fails(new Opener(stream), events[1]!, "event");
  const twice = new Opener(stream);
  twice.open(events[0]!, "event");
  fails(twice, events[0]!, "event");
  fails(new Opener(stream), end, "end");
  fails(new Opener(stream), events[0]!, "end");
  fails(new Opener(stream), events[0]!.slice(0, -1) + (events[0]!.endsWith("0") ? "1" : "0"), "event");
  fails(new Opener({ ...stream, isStream: false }), events[0]!, "event");
  fails(new Opener(question("request", true)), events[0]!, "event");
  // No hex, half a byte, and too short to hold anything.
  for (const odd of ["", "zz".repeat(60), events[0]!.slice(1), "00".repeat(59), `${events[0]!.slice(0, -2)}２５`]) fails(new Opener(stream), odd, "event");
});

// The machine's proof: two machines of NEAR's, one for each model, and the list that came with the app

let proof: RecordedProof;
beforeAll(async () => { proof = await RecordedProof.read(); });

/** What is wrong with it, or null. */
async function problem(report?: Json, judging?: Judging): Promise<string | null> {
  try {
    await proof.key(0, report, judging);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "thrown";
  }
}

test("real proofs hold", async () => {
  expect(proof.machines.map((one) => one.model)).toEqual(models.map((one) => one.name));
  expect(proof.papers.size).toBe(2);
  for (const [index, machine] of proof.machines.entries()) expect(hexOf(await proof.key(index))).toBe(at(machine.report, "signing_public_key"));
});

test("anything else does not", async () => {
  const { report } = proof.machines[0]!, quote = at(report, "intel_quote"), papers = proof.papers.get("90c06f000000")!, fails = async (bad?: Json, judging?: Judging) => (await problem(bad, judging)) !== null;
  expect(await fails(undefined, { nonce: new Uint8Array(32) })).toBe(true);
  expect(await fails(undefined, { model: "another/model" })).toBe(true);
  expect(await fails(undefined, { model: proof.machines[1]!.model })).toBe(true);
  expect(await fails(setting(setting(report, ["signing_public_key"], "a".repeat(64)), ["signing_address"], "a".repeat(64)))).toBe(true);
  // An old proof shown again, with the new number written over the old one everywhere but in what the chip signed.
  const fresh = new Uint8Array(32).fill(7), old = setting(setting(report, ["request_nonce"], hexOf(fresh)), ["compose_manager_attestation", "nonce"], hexOf(fresh));
  expect(await problem(old, { nonce: fresh })).toBe("notOurs: key");
  // The key every machine shares, which NEAR gives out when nobody asks for the other kind.
  expect(await fails(setting(report, ["key_mode"], undefined))).toBe(true);
  // Intel's papers are old by then, or not written yet.
  expect(await fails(undefined, { now: proof.now + days(60) })).toBe(true);
  expect(await fails(undefined, { now: proof.now - days(400) })).toBe(true);
  expect(await fails(setting(report, ["dstack_attestation"], ""))).toBe(true);
  // One bit anywhere in what is signed: header, registers, report data, signatures, the quoting enclave.
  for (const place of [2, 60, 200, 400, 600, 690, 800, 1000, 1100, 1250]) expect(await fails(setting(report, ["intel_quote"], hexOf(bent(fromHex(quote), place)))), `byte ${place}`).toBe(true);
  expect(await fails(setting(report, ["intel_quote"], quote.slice(0, 3000)))).toBe(true);
  expect(await fails(setting(report, ["event_log"], []))).toBe(true);
  // Changed after Intel signed it.
  const changedPapers: IntelPapers[] = [{ ...papers, tcb: papers.tcb.replaceAll("UpToDate", "OutOfDate") }, { ...papers, pckCrl: bent(papers.pckCrl, papers.pckCrl.length >> 1) }];
  for (const bad of changedPapers) expect(await fails(undefined, { papers: bad })).toBe(true);
  expect(await problem(undefined, { papers: proof.papers.get("00a06d080000")! }), "another chip's papers").toBe("notOurs: chip");
});

/** What runs on the machine is on NEAR's list, down to the file the model is started from. */
test("everything that runs is on the list", async () => {
  const { report } = proof.machines[0]!, diary = rows(report, "compose_manager_attestation.actions"), place = ["compose_manager_attestation", "actions"];
  expect(diary.length).toBe(108);
  expect(await problem(setting(report, place, diary.slice(0, -1))), "a page torn out").toBe("notOurs: diary");
  expect(await problem(setting(report, place, diary.toReversed()))).toBe("notOurs: diary");
  expect(await problem(setting(report, ["compose_manager_attestation"], undefined))).toBe("unreadable: files");
  expect(await problem(setting(report, ["compose_manager_attestation"], dig(proof.machines[1]!.report, "compose_manager_attestation"))), "another machine's diary").not.toBeNull();
  expect(await problem(setting(report, ["info", "tcb_info", "app_compose"], "{}"))).toBe("notOurs: configuration");

  // The same machine against a list that lacks one thing, has taken it back, or doesn't count it yet.
  const full = parse(shipped()[0]), image = "41e6a743c1632eed", day = "2026-12-19T00:00:00Z";
  function listWith(group: string, isIt: (name: string) => boolean, change: (entry: Json) => Json | undefined): NearList {
    const all = objectAt(full, group), name = Object.keys(all).find(isIt)!;
    expect(name, group).toBeDefined();
    return new NearList({ ...(full as Record<string, Json>), [group]: setting(all, [name], change(all[name]!)) });
  }
  expect(await problem(undefined, { list: new NearList(full) })).toBeNull();
  const changes: ((entry: Json) => Json | undefined)[] = [() => undefined, (one) => setting(one, ["revoked_at"], day), (one) => setting(one, ["valid_from"], "2027-01-01T00:00:00Z"), (one) => setting(one, ["path"], "prod/other.yaml")];
  for (const change of changes) expect(await problem(undefined, { list: listWith("compose_files", (name) => name.startsWith(image), change) })).toBe("notOurs: files");
  expect(await problem(undefined, { list: listWith("compose_files", (name) => name.startsWith(image), (one) => setting(one, ["revoked_at"], "2027-01-01T00:00:00Z")) }), "still good until then").toBeNull();
  expect(await problem(undefined, { list: listWith("os_images", (name) => name.startsWith("3bb7d262"), (one) => setting(one, ["revoked_at"], day)) })).toBe("notOurs: system");
  expect(await problem(undefined, { list: listWith("os_images", (name) => name.startsWith("3bb7d262"), (one) => setting(one, ["kind"], "cloud_api")) })).toBe("notOurs: system");
  expect(await problem(undefined, { list: listWith("images", (name) => name === "nearaidev/compose-manager", () => undefined) })).toBe("notOurs: programs");
  expect(await problem(undefined, { list: listWith("images", (name) => name === "certbot/dns-cloudflare", () => undefined) }), "also one that only starts with the machine").toBe("notOurs: programs");
  expect(await problem(undefined, { list: new NearList(setting(full, ["keys", "accepted_mr_kms"], ["00"])) })).toBe("notOurs: key service");
  expect(await problem(undefined, { list: new NearList(setting(full, ["keys", "app_ids", "inference"], "00")) })).toBe("notOurs: application");
});

test("nobody but NEAR can write the list", async () => {
  const [text, signature] = shipped(), list = await NearList.signed(text, signature), bundle = parse(signature), says = (why: Json, own = text) => NearList.signed(own, utf8(stableText(why))).then(() => null, (error: Error) => error.message);
  expect(list.published).toBeGreaterThan(Date.parse("2026-12-19T00:00:00Z"));
  expect([list.app, list.keyServices.size]).toEqual(["2c0a0c96cb6dbd659bf1446e2f3fce58172ff91b", 2]);
  expect(await says(bundle)).toBeNull();
  expect(await says(bundle, bent(text, text.length >> 1))).toBe("entry");

  // Every part of the signature, changed by one bit or put in another's place.
  const row = rows(bundle, "verificationMaterial.tlogEntries")[0]!, bend = (json: Json, path: string, place: number): Json => base64.encode(bent(base64.decode(at(json, path)), place));
  const entry = (path: string[], value: Json) => says(setting(bundle, ["verificationMaterial", "tlogEntries"], [setting(row, path, value)]));
  for (const place of [100, 400, 900, -5]) expect(await says(setting(bundle, ["verificationMaterial", "certificate", "rawBytes"], bend(bundle, "verificationMaterial.certificate.rawBytes", place))), String(place)).not.toBeNull();
  expect(await says(setting(bundle, ["messageSignature", "signature"], bend(bundle, "messageSignature.signature", 20)))).not.toBeNull();
  expect(await entry(["integratedTime"], "1797718142")).toBe("log");
  expect(await entry(["logIndex"], "1")).toBe("log");
  expect(await entry(["canonicalizedBody"], bend(row, "canonicalizedBody", 200))).toBe("log");
  expect(await entry(["inclusionPromise", "signedEntryTimestamp"], bend(row, "inclusionPromise.signedEntryTimestamp", 20))).not.toBeNull();
  expect(await says(setting(bundle, ["verificationMaterial", "tlogEntries"], []))).toBe("bundle");
});

/** Anybody may write into Sigstore's log, with a certificate of his own making. So it has to be one that Sigstore's authority made out to this very workflow, and not to another one of NEAR's. */
test("only that workflow's certificate counts", async () => {
  const own = base64.decode(at(parse(shipped()[1]), "verificationMaterial.certificate.rawBytes")), run = await readRun(own);
  expect(run.until).toBeGreaterThan(run.from);
  for (const place of [60, 300, 700, -3]) await expect(readRun(bent(own, place)), String(place)).rejects.toThrow();
  await expect(readRun(bent(own, -3))).rejects.toThrow("certificate");
  await expect(readRun(base64.decode(at(parse(fixture("near-receipts.json")), "other_workflow")))).rejects.toThrow("name");
});

/** NEAR's own examples for a key that lives in one process, and for the receipt a model signs (inference-sdk, test-fixtures). */
test("their keys and receipts are read their way", () => {
  const examples = parse(fixture("near-receipts.json")), keys = rows(examples, "keys");
  expect(keys.length).toBe(2);
  for (const one of keys) expect(hexOf(binding(fromHex(at(one, "public_key")), at(one, "model")))).toBe(at(one, "report_data").slice(0, 64));
  const hash = (name: string) => hexOf(sha256(utf8(at(examples, name)))), text = `canonical-model:${hash("request")}:${hash("response")}`, all = rows(examples, "signatures"), key = fromHex(at(all[0], "signer.signingAddress"));
  const receipt = (one: Json): Json => ({ signature_kind: at(one, "kind"), signing_algo: "ed25519", signing_address: at(one, "signer.signingAddress"), text: at(one, "signedText"), signature: at(one, "signature") }), good = receipt(all[1]!);
  expect(textAt(good, "text")).toBe(text);
  expect(isGood(good, text, key)).toBe(true);
  expect(isGood(setting(good, ["signature"], `0x${at(good, "signature")}`), text, key), "with 0x in front it is the same").toBe(true);
  expect(isGood(receipt(all[0]!), text, key), "NEAR's gateway signed that one, and not the model").toBe(false);
  expect([isGood(good, `${text}0`, key), isGood(good, text, new Uint8Array(32))]).toEqual([false, false]);
  for (const [name, value] of [["text", "x"], ["signature", at(all[0], "signature")], ["signature_kind", "gateway"], ["signing_algo", "ecdsa"], ["signing_address", "00".repeat(32)], ["signature", ""], ["signature", num(1)]] as const) {
    expect(isGood(setting(good, [name], value), text, key), name).toBe(false);
  }
});

test("a trouble with a proof has a kind and says what", () => {
  expect(new ProofTrouble("notOurs", "key")).toMatchObject({ kind: "notOurs", message: "notOurs: key" });
});
