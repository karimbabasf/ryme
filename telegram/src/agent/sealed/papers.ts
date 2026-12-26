import { base64 } from "@scure/base";
import { type Clock, days, hours, minutes } from "../../engine/clock";
import { NoAnswer } from "../../engine/http";
import { isObject, type Json } from "../../engine/json";
import { bytesOf } from "../chains/evm";
import { orNull } from "../chains/read";
import { textAt } from "../chains/json";
import { noteNames, type Notes } from "../store";
import type { Look } from "../web";
import { checkedFamily, datesOf, type IntelPapers, modelKey, type PaperDates, ProofTrouble } from "./hardware-proof";
import { NearList, type Sigstore } from "./near-list";
import { hexOf } from "./der";

/** NEAR's list as it came with the app, and its signature. */
export type Shipped = () => Promise<readonly [list: Uint8Array, signature: Uint8Array]>;
/** Whom the papers are held against. Intel's root and Sigstore's keys unless a test plays them. */
export interface Trusted {
  readonly root?: string;
  readonly sigstore?: Sigstore;
  /** When the list this app was built with was published. No older list counts, also when that one could not be fetched. */
  readonly floor?: number;
}

const names = ["golden-measurements.json", "golden-measurements.json.sigstore.json"] as const;
/**
 * Intel signs its TCB info, its quoting enclave's identity and the list of chips taken back anew at least twice a day (seen live, 2026-12-20), and each says it is good for 30 days. Older than this, a
 * paper may be one from before Intel downgraded or took back a chip, handed back by whoever runs `look`. Its root's list is signed once a year, and only never goes back.
 */
const freshFor = hours(72);
/** A family's papers were 17 KB on 2026-12-20, as the phone keeps them. */
const mostFamilies = 4, mostPerFamily = 40_000;
/** NEAR's list comes through `look` too, so how fresh it is would be up to whoever runs that. Older than this, the check is out of date and nothing is sent. */
const listLife = days(30);
interface Kept {
  readonly papers: IntelPapers;
  readonly read: number;
  readonly dates: PaperDates;
}
const isFresh = ({ tcb, qe, pckCrl }: PaperDates, now: number): boolean => [tcb, qe, pckCrl].every((issued) => now - issued <= freshFor);
/** Whether any of them is older than what this phone has seen for the family. */
const isOlder = (one: PaperDates, seen: PaperDates): boolean => (Object.keys(seen) as (keyof PaperDates)[]).some((name) => one[name] < seen[name]);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text), readable = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/**
 * What a machine's proof is held against: Intel's word on its chips, and NEAR's list of what may run. Both come straight from whoever signed them and are looked up again once a day. Nothing on the way
 * has to be trusted, Ryme's server included, because every part carries a signature that is checked here.
 */
export class Papers {
  private readonly look: Look;
  private readonly notes: Notes;
  private readonly clock: Clock;
  private readonly shipped: Shipped;
  private readonly trusted: Trusted;
  private readonly intel = new Map<string, Kept>();
  private list: NearList | null = null;
  /** When a newer list was last looked for. Kept with the list, because this page starts anew each time it is opened. */
  private asked = 0;
  private asking: Promise<void> | null = null;

  constructor(look: Look, notes: Notes, clock: Clock, shipped: Shipped, trusted: Trusted = {}) {
    [this.look, this.notes, this.clock, this.shipped, this.trusted] = [look, notes, clock, shipped, trusted];
  }

  /** The keys of the machines whose proof holds, for this model and this very nonce. Throws only when there was nothing to judge them by. */
  async keys(reports: readonly Json[], model: string, nonce: Uint8Array): Promise<Uint8Array[]> {
    let list = await this.nearList();
    if (list && this.clock.now() - list.published > listLife) {
      await this.lookForNewer(minutes(10));
      if (this.clock.now() - this.list!.published > listLife) throw new ProofTrouble("outOfDate", "list");
      list = this.list;
    }
    while (list) {
      const keys: Uint8Array[] = [];
      let isUnknown = false, silence: NoAnswer | null = null;
      for (const report of reports) {
        const quote = bytesOf(textAt(report, "intel_quote") ?? "-"), family = quote && (await checkedFamily(quote, this.clock.now(), this.trusted.root));
        if (!family) continue;
        try {
          const key = await modelKey(report, model, nonce, await this.papersFor(family), list, this.clock.now(), this.trusted.root);
          if (!keys.some((one) => hexOf(one) === hexOf(key))) keys.push(key);
        } catch (error) {
          if (error instanceof ProofTrouble && error.kind === "notOurs") isUnknown = true;
          if (error instanceof NoAnswer) silence = error;
        }
      }
      if (keys.length > 0) return keys;
      if (silence) throw silence;
      // NEAR may have put something new on its list since this phone read it.
      const old = list.published;
      if (!isUnknown) return [];
      await this.lookForNewer(minutes(10));
      list = this.list && this.list.published > old ? this.list : null;
    }
    return [];
  }

  // Intel

  /** Asked for again once a day. Only papers that Intel signed, no older than three days, and none older than what was seen before for this family, are kept or used. */
  private async papersFor(family: string): Promise<IntelPapers> {
    const now = this.clock.now(), kept = this.intel.get(family) ?? (await this.keptOf(family));
    if (kept) this.remember(family, kept);
    if (kept && Math.abs(now - kept.read) < days(1) && isFresh(kept.dates, now)) return kept.papers;
    let fresh: Kept;
    try {
      const papers = await this.fetch(family), dates = await datesOf(papers, family, now, this.trusted.root);
      if (!isFresh(dates, now) || (kept && isOlder(dates, kept.dates))) throw new ProofTrouble("outOfDate", "papers");
      fresh = { papers, read: now, dates };
    } catch (error) {
      // Yesterday's still count while Intel is away, for as long as they are fresh.
      if (kept && isFresh(kept.dates, now)) return kept.papers;
      throw kept ? new ProofTrouble("outOfDate", "papers") : error;
    }
    this.remember(family, fresh);
    await this.keep(family, fresh).catch(() => undefined);
    return fresh.papers;
  }

  /** NEAR's machines run on a few kinds of chip. More than that in memory is somebody's game. */
  private remember(family: string, papers: Kept): void {
    this.intel.delete(family);
    this.intel.set(family, papers);
    for (const [oldest] of this.intel) if (this.intel.size > mostFamilies) this.intel.delete(oldest);
  }

  /** All that the phone kept, as it was written: one note for every family, so a log out takes it by its name. */
  private noted(): Promise<Record<string, string>> {
    return this.notes.get(noteNames.intel).then((text) => {
      const all = JSON.parse(text ?? "{}") as Json;
      return isObject(all) ? Object.fromEntries(Object.entries(all).filter((one): one is [string, string] => typeof one[1] === "string")) : {};
    }).catch(() => ({}));
  }

  /** What the phone kept, checked again as if it had just come: the notes are no safer than `look`. */
  private async keptOf(family: string): Promise<Kept | null> {
    const kept = readKept((await this.noted())[family] ?? ""), dates = kept && (await datesOf(kept.papers, family, this.clock.now(), this.trusted.root).catch(() => null));
    return kept && dates ? { ...kept, dates } : null;
  }

  /** The newest families first, and only as many as fit: DeviceStorage holds 5 MB for everything of the app. */
  private async keep(family: string, { read, papers }: Kept): Promise<void> {
    const entry = JSON.stringify({ read, ...papers, pckCrl: base64.encode(papers.pckCrl), rootCrl: base64.encode(papers.rootCrl) }), all = { ...(await this.noted()) };
    delete all[family];
    const newest = [...(entry.length <= mostPerFamily ? [[family, entry] as const] : []), ...Object.entries(all).sort(([, a], [, b]) => (readKept(b)?.read ?? 0) - (readKept(a)?.read ?? 0))];
    const kept: Record<string, string> = {};
    for (const [name, text] of newest.slice(0, mostFamilies)) if (JSON.stringify({ ...kept, [name]: text }).length <= mostPerFamily * mostFamilies) kept[name] = text;
    await this.notes.set(noteNames.intel, JSON.stringify(kept));
  }

  private async fetch(family: string): Promise<IntelPapers> {
    const read = async (to: string, path: string, header = ""): Promise<{ body: Uint8Array; chain: string }> => {
      const answer = await this.look({ to, path, body: null, timeout: 10_000 });
      if (answer.status !== 200) throw new NoAnswer();
      return { body: answer.body, chain: header === "" ? "" : decodeURIComponent(answer.headers?.[header] ?? "") };
    };
    const intel = "api.trustedservices.intel.com";
    const [tcb, qe, pck, root] = await Promise.all([
      read(intel, `/tdx/certification/v4/tcb?fmspc=${family}`, "tcb-info-issuer-chain"), read(intel, "/tdx/certification/v4/qe/identity", "sgx-enclave-identity-issuer-chain"),
      read(intel, "/sgx/certification/v4/pckcrl?ca=platform&encoding=der", "sgx-pck-crl-issuer-chain"), read("certificates.trustedservices.intel.com", "/IntelSGXRootCA.der"),
    ]);
    return { tcb: readable(tcb.body), tcbChain: tcb.chain, qe: readable(qe.body), qeChain: qe.chain, pckCrl: pck.body, pckCrlChain: pck.chain, rootCrl: root.body };
  }

  // NEAR

  /** The newest list this phone has: the one that came with the app, or one it has found since. It looks for the next one by the way. */
  private async nearList(): Promise<NearList | null> {
    if (!this.list) {
      const [kept, shipped] = await Promise.all([orNull(this.keptList()), orNull(this.shipped().then(([list, signature]) => NearList.signed(list, signature, this.trusted.sigstore)))]);
      const best = [kept, shipped].filter((one) => one !== null && one.published >= this.floor).sort((a, b) => b!.published - a!.published)[0] ?? null;
      this.list ??= best;
    }
    void this.lookForNewer(days(1));
    return this.list;
  }

  private get floor(): number {
    return this.trusted.floor ?? 0;
  }

  private async keptList(): Promise<NearList | null> {
    const { list, asked } = await keptIn(await this.notes.get(noteNames.near), this.trusted.sigstore);
    if (asked !== null) this.asked = asked;
    return list;
  }

  private lookForNewer(after: number): Promise<void> {
    if (this.asking) return this.asking;
    if (Math.abs(this.clock.now() - this.asked) < after) return Promise.resolve();
    this.asked = this.clock.now();
    this.asking = this.newer().catch(() => undefined).finally(() => (this.asking = null));
    return this.asking;
  }

  private async newer(): Promise<void> {
    const [list, signature] = await Promise.all(names.map(async (name) => {
      const answer = await this.look({ to: "github.com", path: `/nearai/golden-measurements/releases/latest/download/${name}`, body: null, timeout: 15_000 });
      if (answer.status !== 200) throw new NoAnswer();
      return answer.body;
    })) as [Uint8Array, Uint8Array];
    const found = await NearList.signed(list, signature, this.trusted.sigstore);
    // A list never takes the place of a newer one, so nobody can bring back what NEAR has struck off.
    if (found.published < this.floor || (this.list && this.list.published > found.published)) return;
    // Nor of a newer one on the phone that could not be read when this page opened. A read that fails now writes nothing.
    const { list: kept } = await keptIn(await this.notes.get(noteNames.near), this.trusted.sigstore);
    if (kept && kept.published > found.published) {
      this.list = kept;
      return;
    }
    this.list = found;
    await this.notes.set(noteNames.near, JSON.stringify({ asked: this.asked, list: readable(list), signature: readable(signature) }));
  }
}

/** The list the phone kept, and when it last looked for a newer one. One that can't be read, or that NEAR didn't sign, is none. */
async function keptIn(text: string | null, sigstore: Sigstore | undefined): Promise<{ list: NearList | null; asked: number | null }> {
  try {
    const kept = JSON.parse(text ?? "{}") as { asked?: unknown; list?: unknown; signature?: unknown }, asked = typeof kept.asked === "number" ? kept.asked : null;
    const list = typeof kept.list === "string" && typeof kept.signature === "string" ? await NearList.signed(utf8(kept.list), utf8(kept.signature), sigstore).catch(() => null) : null;
    return { list, asked };
  } catch {
    return { list: null, asked: null };
  }
}

function readKept(text: string): { papers: IntelPapers; read: number } | null {
  try {
    const { read, ...papers } = JSON.parse(text) as { read: number } & Record<keyof IntelPapers, string>;
    const isWhole = typeof read === "number" && (["tcb", "tcbChain", "qe", "qeChain", "pckCrl", "pckCrlChain", "rootCrl"] as const).every((name) => typeof papers[name] === "string");
    return isWhole ? { read, papers: { ...papers, pckCrl: base64.decode(papers.pckCrl), rootCrl: base64.decode(papers.rootCrl) } } : null;
  } catch {
    return null;
  }
}
