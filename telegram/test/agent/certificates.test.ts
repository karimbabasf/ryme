import { beforeAll, describe, expect, test } from "vitest";
import { joined } from "../../src/agent/sealed/wire";
import { certificatesIn, Der, halves, hexOf, keyIn, timeOf, Unsound } from "../../src/agent/sealed/der";
import { checkQuote, type IntelPapers } from "../../src/agent/sealed/hardware-proof";
import { extensionsIn } from "../../src/agent/sealed/near-list";
import { asDer, authority, bent, certificate, der, ecdsa, extension, fromHex, newPair, noAuthority, oid, type Pair, pem, row, signed, time, title, uses, utf8, whole, type Wish } from "./der-writer";
import { chipFacts, names, now, PretendIntel } from "./pretend-intel";

/**
 * Intel's certificates, read here without iOS. Each rule of RFC 5280 that Intel's chains use, and each way to write the same certificate twice, is tried with certificates made on the spot and signed for
 * real, through `checkQuote`, so nothing else stands in the way. The same cases went through Apple's own check (SecTrust) and agree with it, or are refused here where iOS lets them by.
 */
let intel: PretendIntel, papers: IntelPapers, k: PretendIntel["keys"], chip: Uint8Array, platform: Uint8Array, root: Uint8Array, signer: Uint8Array, other: Pair;
beforeAll(async () => {
  intel = await PretendIntel.start();
  [papers, chip, platform, root, signer, other] = await Promise.all([intel.papers(), intel.chipPaper(), intel.platformPaper(), intel.rootPaper(), intel.signerPaper(), newPair()]);
  k = intel.keys;
});

const why = (work: Promise<unknown>): Promise<string> => work.then(() => "holds", (error: Error) => error.message);
/** What a quote that travels with these certificates comes to. */
const withChain = async (...certificates: readonly Uint8Array[]): Promise<string> => why(checkQuote(await intel.quote({ chain: pem(...certificates) }), papers, now, intel.trusted));
const withPapers = async (change: Partial<IntelPapers>, at = now): Promise<string> => why(checkQuote(await intel.quote(), { ...papers, ...change }, at, intel.trusted));

/** A certificate taken apart at its top: the signed body, the algorithm, and the signature. */
function topOf(certificate: Uint8Array): { body: Uint8Array; algorithm: Uint8Array; bits: Uint8Array; r: Uint8Array; s: Uint8Array } {
  const parts = new Der(new Der(certificate).next(0x30).body), body = parts.next(0x30).whole, algorithm = parts.next(0x30).whole, bits = parts.next(0x03).whole;
  const numbers = new Der(new Der(new Der(bits).next(0x03).body.subarray(1)).next(0x30).body);
  return { body, algorithm, bits, r: numbers.next(0x02).body, s: numbers.next(0x02).body };
}
/** Another length form for the same element, which says the same in four bytes. */
const longForm = (element: Uint8Array): Uint8Array => { const { tag, body } = new Der(element).next(); return joined([tag, 0x84, 0, 0, body.length >> 8, body.length & 0xff], body); };
/** The chip's certificate with its parts changed before the platform signs it. */
const chipWith = (bend: Wish["bend"]): Promise<Uint8Array> => intel.chipPaper({ bend });

test("a chain as Intel makes it holds, and so does its quote", async () => {
  expect(await withChain(chip, platform, root)).toBe("holds");
  expect(await withPapers({})).toBe("holds");
});

describe("a chain that ends anywhere but at Intel's root is no chain", () => {
  test("another root with the same name", async () => {
    const fake = await certificate({ subject: names.root, of: other, issuer: names.root, by: other, until: "2049-12-31T23:59:59Z", extensions: [uses(0x06), authority(1)] });
    const middle = await intel.platformPaper({ by: other });
    expect(await withChain(chip, middle, fake)).toBe("notSigned: root");
    // The true root at the end, and in the middle one that a root of the same name signed.
    expect(await withChain(chip, middle, root)).toBe("notSigned: certificates");
  });
  test("a root that didn't sign itself, or is out of its time, or may not sign so far down", async () => {
    for (const change of [{ by: other }, { until: "2026-12-01T00:00:00Z" }, { from: "2027-01-01T00:00:00Z" }, { extensions: [uses(0x06)] }, { extensions: [uses(0x06), authority(0)] }, { extensions: [uses(0x06), authority(1), extension("2a0304", der(0x05), true)] }]) {
      expect(await withChain(chip, platform, await intel.rootPaper(change)), JSON.stringify(change.extensions?.length ?? change)).toBe("notSigned: certificates");
    }
  });
  test("too few or too many, or the root first", async () => {
    expect(await withChain(root)).toBe("notSigned: root");
    expect(await withChain(chip, platform, platform, platform, root)).toBe("notSigned: root");
    expect(await withChain(root, chip, platform)).toBe("notSigned: root");
    expect(await withChain(platform, chip, root), "iOS would sort them, this check takes them in Intel's order").toBe("notSigned: certificates");
    expect(await withChain(chip, root), "the chip's issuer is no root").toBe("notSigned: certificates");
  });
});

describe("only an authority signs others, and no further down than it may", () => {
  const below = () => intel.chipPaper({ subject: "Somebody", of: k.quote, issuer: names.chip, by: k.chip });
  test("a leaf that signs another certificate", async () => {
    expect(await withChain(await below(), chip, platform, root)).toBe("notSigned: certificates");
  });
  test("a leaf that calls itself an authority, below a middle whose path length is used up", async () => {
    for (const most of [undefined, 0, 5]) expect(await withChain(await below(), await intel.chipPaper({ extensions: [uses(0xc4), authority(most), chipFacts()] }), platform, root), String(most)).toBe("notSigned: certificates");
  });
  test("a middle that isn't an authority, may not sign certificates, or doesn't say", async () => {
    for (const extensions of [[uses(0x06), noAuthority], [uses(0x02), authority(0)], [authority(0)], [uses(0x06)], [uses(0x06), authority(0), extension("2a0304", der(0x05), true)]]) {
      expect(await withChain(chip, await intel.platformPaper({ extensions }), root), String(extensions.length)).toBe("notSigned: certificates");
    }
    expect(await withChain(chip, await intel.platformPaper({ extensions: [uses(0x06), extension("551d13", row(der(0x01, [0xff]), whole([0])))] }), root), "basic constraints that are not critical still count").toBe("holds");
  });
  test("as on iPhone, a chip that calls itself an authority still signs its quote", async () => {
    // iOS's basic policy lets it by. dcap-qvl refuses an authority at the end of a chain. Intel makes no such chip.
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc4), authority(), chipFacts()] }), platform, root)).toBe("holds");
  });
});

describe("each certificate is signed by the one above it, for its very bytes", () => {
  test("names that don't join up", async () => {
    for (const issuer of ["Intel SGX PCK Processor CA", names.platform.toLowerCase(), `${names.platform} `]) expect(await withChain(await intel.chipPaper({ issuer }), platform, root), issuer).toBe("notSigned: certificates");
    const printable = row(der(0x31, row(oid("550403"), der(0x13, utf8(names.platform)))), der(0x31, row(oid("55040a"), der(0x13, utf8("Intel Corporation")))));
    expect(await withChain(await chipWith((parts) => [...parts.slice(0, 3), printable, ...parts.slice(4)]), platform, root), "the same words in another kind of text").toBe("notSigned: certificates");
  });
  test("a signature by another key", async () => {
    expect(await withChain(await intel.chipPaper({ by: other }), platform, root)).toBe("notSigned: certificates");
    expect(await withChain(chip, await intel.platformPaper({ by: k.platform }), root)).toBe("notSigned: certificates");
  });
  test("one bit changed anywhere in any of the three", async () => {
    for (const [name, paper] of [["chip", chip], ["platform", platform], ["root", root]] as const) {
      for (let place = 0; place < paper.length; place += 1) {
        const certificates = [chip, platform, root].map((one) => (one === paper ? bent(paper, place) : one));
        expect(await withChain(...certificates), `${name} byte ${place}`).not.toBe("holds");
      }
    }
  });
});

describe("every certificate is in its time", () => {
  test("expired or not yet, anywhere in the chain", async () => {
    for (const life of [{ until: "2026-12-20T09:59:59Z" }, { from: "2026-12-20T10:00:01Z" }, { from: "2027-01-01T00:00:00Z", until: "2028-01-01T00:00:00Z" }]) {
      expect(await withChain(await intel.chipPaper(life), platform, root), `chip ${JSON.stringify(life)}`).toBe("notSigned: certificates");
      expect(await withChain(chip, await intel.platformPaper(life), root), `platform ${JSON.stringify(life)}`).toBe("notSigned: certificates");
    }
  });
  test("its first and last second count", async () => {
    expect(await withChain(await intel.chipPaper({ until: "2026-12-20T10:00:00Z" }), platform, root)).toBe("holds");
    expect(await withChain(await intel.chipPaper({ from: "2026-12-20T10:00:00Z" }), platform, root)).toBe("holds");
    const long = await chipWith((parts) => [...parts.slice(0, 4), row(der(0x18, utf8("20180521105010Z")), der(0x18, utf8("20330521105010Z"))), ...parts.slice(5)]);
    expect(await withChain(long, platform, root), "in the long form too").toBe("holds");
  });
  test("a time that isn't one", async () => {
    for (const [from, until] of [["1805211050Z", "3305211050Z"], ["181321105010Z", "331321105010Z"], ["180521105010", "330521105010"], ["180521105010+0100", "330521105010+0100"]]) {
      expect(await withChain(await chipWith((parts) => [...parts.slice(0, 4), row(der(0x17, utf8(from!)), der(0x17, utf8(until!))), ...parts.slice(5)]), platform, root), from).toBe("time");
    }
  });
});

describe("a rule this check doesn't know, called critical, is a no", () => {
  test("an unknown critical extension anywhere", async () => {
    const unknown = extension("2a0304", der(0x05), true);
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc0), noAuthority, chipFacts(), unknown] }), platform, root)).toBe("notSigned: certificates");
    expect(await withChain(chip, await intel.platformPaper({ extensions: [uses(0x06), authority(0), unknown] }), root)).toBe("notSigned: certificates");
  });
  test("the same one twice, critical written as 01, or no extensions at all", async () => {
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc0), uses(0xc0), noAuthority, chipFacts()] }), platform, root)).toBe("extensions");
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc0), noAuthority, chipFacts(), extension("551d0e", octets([1])), extension("551d0e", octets([2]))] }), platform, root)).toBe("extensions");
    expect(await withChain(await intel.chipPaper({ extensions: [row(oid("551d0f"), der(0x01, [1]), octets(der(0x03, [6], [0xc0]))), noAuthority, chipFacts()] }), platform, root)).toBe("extensions");
    expect(await withChain(await intel.chipPaper({ extensions: [] }), platform, root)).toBe("extensions");
    expect(await withChain(await chipWith((parts) => parts.slice(0, 7)), platform, root)).toBe("der");
  });
  test("a no written out, as iOS reads it", async () => {
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc0), noAuthority, chipFacts(), row(oid("551d0e"), der(0x01, [0]), octets(octets([1])))] }), platform, root)).toBe("holds");
  });
});
const octets = (inside: readonly number[] | Uint8Array): Uint8Array => der(0x04, inside);

describe("one way to write a certificate, and only one", () => {
  test("a byte after any of them, where no signature would notice it, which iOS lets by", async () => {
    expect(await withChain(joined(chip, [0]), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(chip, joined(platform, [0]), root)).toBe("unreadable: certificates");
    expect(await withChain(chip, platform, joined(root, [0]))).toBe("unreadable: certificates");
  });
  test("lengths written longer than they need to be, or without an end", async () => {
    const { body, algorithm, bits } = topOf(chip);
    expect(await withChain(longForm(chip), platform, root)).toBe("der");
    expect(await withChain(row(body, algorithm, longForm(bits)), platform, root)).toBe("der");
    expect(await withChain(joined([0x30, 0x80], body, algorithm, bits, [0, 0]), platform, root)).toBe("der");
  });
  test("bytes after the life of a certificate", async () => {
    expect(await withChain(await chipWith((parts) => [...parts.slice(0, 4), row(time("2018-05-21T10:50:10Z"), time("2033-05-21T10:50:10Z"), der(0x05)), ...parts.slice(5)]), platform, root)).toBe("unreadable: certificates");
  });
  test("bytes after the signature, after the extensions, or inside one", async () => {
    const { body, algorithm, bits } = topOf(chip);
    expect(await withChain(row(body, algorithm, bits, [5, 0]), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(await chipWith((parts) => [...parts, octets([1])]), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(await intel.chipPaper({ extensions: [uses(0xc0), noAuthority, chipFacts(), joined(extension("551d0e", octets([1])).subarray(0, 1), [extension("551d0e", octets([1])).length], extension("551d0e", octets([1])).subarray(2), [5, 0])] }), platform, root)).not.toBe("holds");
  });
  test("a signature with a zero too many, without its sign, with unused bits, or of zero", async () => {
    const { body, algorithm, r, s } = topOf(chip), signature = (first: readonly number[] | Uint8Array, second: readonly number[] | Uint8Array, unused = 0) => row(body, algorithm, der(0x03, [unused], row(der(0x02, first), der(0x02, second))));
    expect(await withChain(signature([0, ...r], s), platform, root)).toBe("signature");
    expect(await withChain(signature(r, [0, ...s]), platform, root)).toBe("signature");
    expect(await withChain(signature(r, s, 1), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(signature([0], s), platform, root)).toBe("signature");
    expect(await withChain(signature(r, [0]), platform, root)).toBe("signature");
    // A byte too long whatever `r` is: it is random, and one time in 256 it is a byte short, so a byte before it would only make another number.
    expect(await withChain(signature([1, ...new Uint8Array(32)], s), platform, root)).toBe("signature");
    expect(await withChain(signature([1, ...new Uint8Array(31)], s), platform, root)).toBe("notSigned: certificates");
  });
  test("another version, another algorithm, another curve, unique names, or nobody in the subject", async () => {
    expect(await withChain(await chipWith((parts) => parts.slice(1)), platform, root)).toBe("der");
    expect(await withChain(await chipWith((parts) => [der(0xa0, whole([1])), ...parts.slice(1)]), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(await chipWith((parts) => [...parts.slice(0, 2), row(oid("2a8648ce3d040302"), der(0x05)), ...parts.slice(3)]), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(await intel.chipPaper({ of: await newPair("P-384") }), platform, root)).toBe("unreadable: certificates");
    expect(await withChain(await chipWith((parts) => [...parts.slice(0, 7), der(0x81, [0, 1]), parts[7]!]), platform, root)).toBe("der");
    expect(await withChain(await chipWith((parts) => [...parts.slice(0, 5), row(), ...parts.slice(6)]), platform, root)).toBe("unreadable: certificates");
    const sha384 = row(der(0xa0, whole([2])), whole([1]), row(oid("2a8648ce3d040303")), title(names.platform), row(time("2018-05-21T10:50:10Z"), time("2033-05-21T10:50:10Z")), title(names.chip), k.chip.info, der(0xa3, row(uses(0xc0), noAuthority, chipFacts())));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-384" }, k.platform.secret, joined(sha384)));
    expect(await withChain(row(sha384, row(oid("2a8648ce3d040303")), der(0x03, [0], asDer(raw))), platform, root)).toBe("unreadable: certificates");
  });
  test("text that isn't a certificate", async () => {
    expect(await why(checkQuote(await intel.quote({ chain: pem(chip, platform, root).replace("MI", "M!") }), papers, now, intel.trusted))).toBe("certificates");
    expect(await why(checkQuote(await intel.quote({ chain: "" }), papers, now, intel.trusted))).toBe("notSigned: root");
  });
});

describe("neither the chip's certificate nor the one above it has been taken back", () => {
  test("a chip that was taken back, also when its number is written with zeros in front", async () => {
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { serials: [[0x6f], [0xef, 0xae]] }) })).toBe("notSigned: certificate taken back");
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { bend: (parts) => [...parts, row(row(der(0x02, [0, 0, 0xef, 0xae]), time("2026-12-01T00:00:00Z")))] }) })).toBe("notSigned: certificate taken back");
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { serials: [[0xef, 0xae]], bend: (parts) => parts.slice(1) }) }), "in a list of the first version").toBe("notSigned: certificate taken back");
  });
  test("a chip's chain has three certificates, also when four would make a chain", async () => {
    const other = await newPair(), between = await certificate({ subject: "Intel SGX Middle CA", of: other, issuer: names.root, by: k.root, extensions: [uses(0x06), authority(1)] });
    const deeper = await intel.platformPaper({ issuer: "Intel SGX Middle CA", by: other }), tall = await intel.rootPaper({ extensions: [uses(0x06), authority(2)] });
    expect(await withChain(chip, deeper, between, tall)).toBe("unreadable: certificates");
  });
  test("a middle that was taken back", async () => {
    expect(await withPapers({ rootCrl: await intel.tookBack("root", { serials: [[0x95, 0x6f]] }) })).toBe("notSigned: certificate taken back");
    expect(await withPapers({ rootCrl: await intel.tookBack("root", { serials: [[0xef, 0xae]] }) }), "the root's list is about the ones it signed").toBe("holds");
  });
  test("a list that is old, not yet good, or without its next day", async () => {
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { from: "2026-11-01T00:00:00Z", until: "2026-12-01T00:00:00Z" }) })).toBe("outOfDate: revocation list");
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { from: "2026-12-21T00:00:00Z" }) })).toBe("outOfDate: revocation list");
    expect(await withPapers({ rootCrl: await intel.tookBack("root", { until: "2026-12-19T00:00:00Z" }) })).toBe("outOfDate: revocation list");
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { bend: (parts) => parts.filter((_, index) => index !== 4) }) })).toBe("der");
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { until: "2026-12-20T10:00:00Z" }) }), "its last second counts").toBe("holds");
  });
  test("a list that somebody else signed, or that is about the other issuer", async () => {
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { by: other }) })).toBe("notSigned: revocation list");
    expect(await withPapers({ rootCrl: await intel.tookBack("root", { by: k.platform }) })).toBe("notSigned: revocation list");
    expect(await withPapers({ pckCrl: papers.rootCrl, rootCrl: papers.pckCrl })).toBe("notSigned: revocation list");
    expect(await withPapers({ pckCrl: bent(papers.pckCrl, 40) })).not.toBe("holds");
    // Intel keeps a list for the processor issuer too. One for the other would say nothing about this chip.
    expect(await withPapers({ pckCrlChain: pem(await intel.platformPaper({ subject: "Intel SGX PCK Processor CA", of: other }), root) })).toBe("notOurs: revocation list");
    expect(await withPapers({ pckCrlChain: pem(await intel.platformPaper({ until: "2026-12-01T00:00:00Z" }), root) })).toBe("notSigned: certificates");
    expect(await withPapers({ pckCrlChain: pem(platform) })).toBe("notSigned: root");
    expect(await withPapers({ pckCrlChain: "" })).toBe("notSigned: root");
  });
  test("one way to write a list too", async () => {
    const outer = new Der(papers.pckCrl).next();
    expect(await withPapers({ pckCrl: joined([0x30, 0x84, 0, 0, outer.body.length >> 8, outer.body.length & 0xff], outer.body) })).toBe("der");
    const parts = new Der(outer.body), body = parts.next(0x30).whole, algorithm = parts.next(0x30).whole, numbers = new Der(new Der(parts.next(0x03).body.subarray(1)).next(0x30).body), r = numbers.next(0x02).body, s = numbers.next(0x02).body;
    expect(await withPapers({ pckCrl: row(body, algorithm, der(0x03, [0], row(der(0x02, [0], r), der(0x02, s)))) })).toBe("signature");
  });
  test("as on iPhone, a critical extension in a list changes nothing", async () => {
    // dcap-qvl refuses one, because a list could then be about part of the certificates only. Only Intel could write it.
    expect(await withPapers({ pckCrl: await intel.tookBack("platform", { bend: (parts) => [...parts, der(0xa0, row(extension("551d1c", row(der(0x81, [0xff])), true)))] }) })).toBe("holds");
  });
});

describe("only Intel's signer signs papers", () => {
  const tcb = async (by: Pair, chain: readonly Uint8Array[]) => withPapers({ tcb: await intel.says("tcbInfo", JSON.parse(JSON.stringify((await import("./pretend-intel")).tcbFacts)), by), tcbChain: pem(...chain) });
  test("a paper signed by a chip's certificate", async () => {
    expect(await tcb(k.chip, [chip, platform, root])).toBe("notSigned: tcbInfo");
    expect(await tcb(k.platform, [platform, root])).toBe("notSigned: tcbInfo");
    expect(await tcb(k.root, [root, root]), "not even by the root itself").toBe("notSigned: tcbInfo");
  });
  test("a signer the chip made for itself", async () => {
    const own = await certificate({ subject: names.signer, of: other, issuer: names.chip, by: k.chip, extensions: [uses(0xc0), noAuthority] });
    expect(await tcb(other, [own, chip, platform, root])).toBe("notSigned: certificates");
  });
  test("a signer out of its time, or of the same name under another root", async () => {
    expect(await tcb(k.signer, [await intel.signerPaper({ until: "2026-12-01T00:00:00Z" }), root])).toBe("notSigned: certificates");
    const fake = await certificate({ subject: names.root, of: other, issuer: names.root, by: other, until: "2049-12-31T23:59:59Z", extensions: [uses(0x06), authority(1)] });
    expect(await tcb(k.signer, [await intel.signerPaper({ by: other }), fake])).toBe("notSigned: root");
  });
  test("as on iPhone, a signer of papers that Intel's root took back still signs", async () => {
    // Intel's library and dcap-qvl hold the signer against the root's list. Neither the iPhone nor this port does: who held a signer's key after Intel took it back could write papers. Reported.
    expect(await withPapers({ rootCrl: await intel.tookBack("root", { serials: [[0x7e, 0x38]] }) })).toBe("holds");
  });
  test("as on iPhone, a signer of Intel's name counts under the platform's authority too", async () => {
    // dcap-qvl and Intel's own library want it right below the root. Only Intel could make one.
    const under = await certificate({ subject: names.signer, of: k.signer, issuer: names.platform, by: k.platform, extensions: [uses(0xc0), noAuthority] });
    expect(await tcb(k.signer, [under, platform, root])).toBe("holds");
  });
  test("the same for the paper about the quoting enclave", async () => {
    const { enclaveFacts } = await import("./pretend-intel");
    expect(await withPapers({ qe: await intel.says("enclaveIdentity", enclaveFacts, k.chip), qeChain: pem(chip, platform, root) })).toBe("notSigned: enclaveIdentity");
    expect(await withPapers({ qeChain: pem(signer) })).toBe("notSigned: root");
  });
});

// The parts by themselves

describe("DER, one element after the other", () => {
  const read = (bytes: readonly number[], wanted?: number): string => { try { return hexOf(new Der(Uint8Array.from(bytes)).next(wanted).body); } catch (error) { return (error as Error).message; } };
  test("short and long lengths, each in its shortest form", () => {
    expect(read([0x04, 2, 1, 2])).toBe("0102");
    expect(read([0x04, 0x81, 0x80, ...new Uint8Array(128)])).toBe("00".repeat(128));
    expect(read([0x04, 0x81, 0x7f, ...new Uint8Array(127)]), "a length that fits the short form").toBe("der");
    expect(read([0x04, 0x82, 0x00, 0x80, ...new Uint8Array(128)]), "a zero in front").toBe("der");
    expect(read([0x04, 0x80, 1, 0, 0]), "no length at all").toBe("der");
    expect(read([0x04, 0x85, 0, 0, 0, 0, 1, 0]), "five bytes of length").toBe("der");
  });
  test("a length that runs past the end, or a tag that isn't the one wanted", () => {
    expect(read([0x04, 3, 1, 2])).toBe("der");
    expect(read([0x04, 0x82, 0x01])).toBe("der");
    expect(read([0x04])).toBe("der");
    expect(read([])).toBe("der");
    expect(read([0x04, 1, 9], 0x30)).toBe("der");
    expect(read([0x30, 0x84, 0xff, 0xff, 0xff, 0xff, 0])).toBe("der");
  });
  test("what comes next, and nothing at the end", () => {
    const der = new Der(Uint8Array.of(0x02, 1, 5, 0x05, 0));
    expect([der.tag, hexOf(der.next(0x02).whole), der.tag, hexOf(der.next().body), der.tag]).toEqual([2, "020105", 5, "", undefined]);
  });
});

test("a signature's two numbers, as CryptoKit reads them", () => {
  const r = Array.from({ length: 32 }, (_, index) => index + 1), high = [0x80, ...r.slice(1)], pair = (a: readonly number[], b: readonly number[]) => row(der(0x02, a), der(0x02, b));
  const read = (bytes: Uint8Array, size = 32): string => { try { return hexOf(halves(bytes, size)); } catch (error) { return (error as Error).message; } };
  expect(read(pair(r, r))).toBe(hexOf(Uint8Array.from([...r, ...r])));
  expect(read(pair([1], [2]))).toBe(`${"00".repeat(31)}01${"00".repeat(31)}02`);
  expect(read(pair([0, ...high], [0, ...high]))).toBe(hexOf(Uint8Array.from([...high, ...high])));
  for (const [name, bytes] of [
    ["high bit without its zero", pair(high, r)], ["a zero too many", pair([0, ...r], r)], ["two zeros", pair([0, 0, ...high], r)], ["zero", pair([0], r)], ["zero too", pair(r, [0])], ["nothing", pair([], r)], ["too long", pair([1, ...r], r)],
    ["a third number", row(der(0x02, r), der(0x02, r), der(0x02, [1]))], ["a byte after", joined(pair(r, r), [0])], ["one number", row(der(0x02, r))], ["a set", der(0x31, der(0x02, r), der(0x02, r))],
  ] as const) expect(read(bytes), name).toMatch(/^(?:signature|der)$/);
  expect(read(pair([...r, ...r.slice(0, 16)], r), 48), "a number of P-384").toHaveLength(192);
});

test("a time, and no day that isn't in the calendar", () => {
  const at = (tag: number, text: string): string => { try { return new Date(timeOf(new Der(der(tag, utf8(text))).next())).toISOString(); } catch (error) { return (error as Error).message; } };
  expect(at(0x17, "261220103000Z")).toBe("2026-12-20T10:30:00.000Z");
  expect(at(0x18, "20261220103000Z")).toBe("2026-12-20T10:30:00.000Z");
  expect([at(0x17, "491231235959Z"), at(0x17, "500101000000Z"), at(0x18, "00490101000000Z")]).toEqual(["2049-12-31T23:59:59.000Z", "1950-01-01T00:00:00.000Z", "0049-01-01T00:00:00.000Z"]);
  expect(at(0x17, "280229000000Z")).toBe("2028-02-29T00:00:00.000Z");
  for (const text of ["261320103000Z", "261232103000Z", "270230103000Z", "270229000000Z", "261220243000Z", "261220106000Z", "261220103060Z", "261220103000", "261220103000+0100", "2612201030Z", "２６1220103000Z"]) expect(at(0x17, text), text).toBe("time");
  expect(at(0x18, "20261220103000.5Z")).toBe("time");
  expect(at(0x04, "261220103000Z")).toBe("time");
});

test("a key as a certificate has it", async () => {
  const pair = await newPair(), big = await newPair("P-384");
  expect([hexOf(keyIn(pair.info).raw), keyIn(big.info).size]).toEqual([hexOf(pair.raw), 48]);
  const read = (info: Uint8Array): string => { try { return hexOf(keyIn(info).raw).slice(0, 4); } catch (error) { return (error as Error).message; } };
  const named = (curve: string, bits: Uint8Array) => row(row(oid("2a8648ce3d0201"), oid(curve)), der(0x03, bits));
  expect(read(named("2a8648ce3d030107", joined([0, 4], pair.raw)))).toBe(hexOf(pair.raw).slice(0, 4));
  for (const [name, info] of [
    ["half of it", named("2a8648ce3d030107", joined([0, 2], pair.raw.subarray(0, 32)))], ["another curve", named("2b8104000a", joined([0, 4], pair.raw))], ["unused bits", named("2a8648ce3d030107", joined([1, 4], pair.raw))],
    ["a byte short", named("2a8648ce3d030107", joined([0, 4], pair.raw.subarray(1)))], ["another kind of key", row(row(oid("2a864886f70d010101"), der(0x05)), der(0x03, joined([0, 4], pair.raw)))],
  ] as const) expect(read(info), name).toMatch(/^(?:key|der)$/);
});

test("extensions by name, each once, at least one", () => {
  const wrapped = (...rows: Uint8Array[]) => der(0xa3, row(...rows)).subarray(2), read = (bytes: Uint8Array): string => { try { return [...extensionsIn(bytes)].map(([name, { isCritical }]) => `${name}${isCritical ? "!" : ""}`).join(); } catch (error) { return (error as Error).message; } };
  expect(read(wrapped(uses(0x06), authority(0), extension("551d0e", der(0x04, [1]))))).toBe("551d0f!,551d13!,551d0e");
  expect(read(wrapped(row(oid("551d0e"), der(0x01, [0]), der(0x04, [1]))))).toBe("551d0e");
  for (const [name, bytes] of [
    ["none", wrapped()], ["twice", wrapped(uses(0x06), uses(0x06))], ["a yes written as 01", wrapped(row(oid("551d0e"), der(0x01, [1]), der(0x04, [1])))], ["a yes of two bytes", wrapped(row(oid("551d0e"), der(0x01, [0xff, 0xff]), der(0x04, [1])))],
    ["a byte after a row", wrapped(row(oid("551d0e"), der(0x04, [1]), der(0x05)))], ["a byte after the rows", joined(wrapped(uses(0x06)), [0])], ["no value", wrapped(row(oid("551d0e")))],
  ] as const) expect(read(bytes), name).toMatch(/^(?:extensions|der)$/);
});

test("certificates out of their text", async () => {
  const text = pem(chip, platform);
  expect(certificatesIn(text).map(hexOf)).toEqual([hexOf(chip), hexOf(platform)]);
  expect(certificatesIn(text.replaceAll("\n", "\r\n")).length, "with any blanks in between").toBe(2);
  expect(certificatesIn("no certificate here")).toEqual([]);
  expect(() => certificatesIn(text.replace("MI", "M*"))).toThrow(Unsound);
  expect(() => certificatesIn("-----BEGIN CERTIFICATE-----\nMI\n-----END CERTIFICATE-----")).toThrow(Unsound);
  void fromHex; void signed; void ecdsa;
});
