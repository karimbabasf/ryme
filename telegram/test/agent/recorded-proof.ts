import { readFileSync } from "node:fs";
import { base64 } from "@scure/base";
import { type Json, type JsonObject, isObject, parse } from "../../src/engine/json";
import { dig, rows, textAt, timeAt } from "../../src/agent/chains/json";
import { familyOf, type IntelPapers, modelKey } from "../../src/agent/sealed/hardware-proof";
import { NearList } from "../../src/agent/sealed/near-list";
import { fromHex } from "./der-writer";
import { fixture } from "./support";

/** A copy with one part of it changed, or taken out with undefined. The twin of `JSON.setting` in QuoteTests.swift. */
export function setting(json: Json | undefined, [first, ...rest]: readonly string[], value: Json | undefined): Json {
  if (!isObject(json) || first === undefined) return json ?? null;
  const { [first]: old, ...others } = json, next = rest.length === 0 ? value : setting(old ?? {}, rest, value);
  return next === undefined ? others : { ...others, [first]: next };
}
export const at = (json: Json | undefined, path: string): string => textAt(json, path) ?? "";
export const objectAt = (json: Json | undefined, path: string): JsonObject => { const found = path === "" ? json : dig(json, path); return isObject(found) ? found : {}; };

const near = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../Ryme/Resources/NEAR/${name}`, import.meta.url)));
/** NEAR's list as the app ships it, and its signature. */
export const shipped = (): [list: Uint8Array, signature: Uint8Array] => [near("golden-measurements.json"), near("golden-measurements.json.sigstore.json")];

export interface Judging {
  readonly nonce?: Uint8Array;
  readonly model?: string;
  readonly papers?: IntelPapers;
  readonly list?: NearList;
  readonly now?: number;
}

/** Two machines of NEAR's, one for each model, as they were on 2026-12-20, with Intel's papers of that day and the list that came with the app. dcap-qvl 0.7.5 calls both of them UpToDate. */
export class RecordedProof {
  readonly machines: readonly { readonly model: string; readonly nonce: Uint8Array; readonly report: Json }[];
  readonly papers: ReadonlyMap<string, IntelPapers>;
  readonly now: number;
  readonly list: NearList;

  private constructor(file: Json, list: NearList) {
    this.papers = new Map(Object.entries(objectAt(file, "collateral")).map(([family, row]) => [
      family, { tcb: at(row, "tcb"), tcbChain: at(row, "tcbChain"), qe: at(row, "qe"), qeChain: at(row, "qeChain"), pckCrl: base64.decode(at(row, "pckCRL")), pckCrlChain: at(row, "pckCRLChain"), rootCrl: base64.decode(at(row, "rootCRL")) },
    ]));
    this.machines = rows(file, "proofs").flatMap((row) => rows(row, "machines").map((report) => ({ model: at(row, "model"), nonce: fromHex(at(row, "nonce")), report })));
    [this.now, this.list] = [timeAt(file, "at")!, list];
  }
  static async read(): Promise<RecordedProof> {
    return new RecordedProof(parse(fixture("model-proof.json")), await NearList.signed(...shipped()));
  }

  quoteOf(index: number): Uint8Array {
    return fromHex(at(this.machines[index]!.report, "intel_quote"));
  }
  papersOf(index: number): IntelPapers {
    return this.papers.get(familyOf(this.quoteOf(index))!)!;
  }
  key(index = 0, report: Json | undefined = undefined, { nonce, model, papers, list, now }: Judging = {}): Promise<Uint8Array> {
    const machine = this.machines[index]!;
    return modelKey(report ?? machine.report, model ?? machine.model, nonce ?? machine.nonce, papers ?? this.papersOf(index), list ?? this.list, now ?? this.now);
  }
}
