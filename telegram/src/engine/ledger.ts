import { hex } from "@scure/base";
import { Unreadable } from "./http";
import { at, flag, list, num, text, units } from "./json";
import type { NearRpc } from "./near-rpc";
import type { Nonce } from "./transfer";

/** The one contract that holds the money. */
export const contract = "intents.near";
const page = 250;
/** How many pages of ids are read. Anybody can credit anything to any account, for next to nothing and without end. */
const mostPages = 2;

/** The balances and nonces kept inside intents.near. */
export class Ledger {
  readonly rpc: NearRpc;

  constructor(rpc: NearRpc) {
    this.rpc = rpc;
  }

  /**
   * The ids of what the account holds right now. The contract forgets one that falls to zero (near/intents, `Amounts` over `entry_or_default`), so
   * this says nothing about before. `isAll` is false when there are more than anybody would page through.
   */
  async assets(account: string): Promise<{ ids: string[]; isAll: boolean }> {
    const ids: string[] = [];
    for (let turn = 0; turn < mostPages; turn += 1) {
      const rows = list(await this.rpc.view(contract, "mt_tokens_for_owner", { account_id: account, from_index: String(ids.length), limit: num(page) }));
      const found = rows?.map((row) => text(at(row, "token_id")));
      if (!found || found.includes(null)) throw new Unreadable();
      ids.push(...(found as string[]));
      if (found.length < page) return { ids, isAll: true };
    }
    return { ids, isAll: false };
  }

  /** How much the account holds of these, in exact base units. In pages, because one call counts only so many. */
  async balances(account: string, ids: string[]): Promise<Map<string, bigint>> {
    const pages = Array.from({ length: Math.ceil(ids.length / page) }, (_, index) => ids.slice(index * page, (index + 1) * page));
    const held = await Promise.all(
      pages.map(async (some) => {
        const answer = list(await this.rpc.view(contract, "mt_batch_balance_of", { account_id: account, token_ids: some }))?.map((one) => units(one));
        // The answer is matched by position, so a short one would put a balance on the wrong coin.
        if (answer?.length !== some.length || answer.includes(null)) throw new Unreadable();
        return answer as bigint[];
      }),
    );
    return new Map(held.flat().map((one, index) => [ids[index]!, one]));
  }

  /** The four bytes every nonce has to carry. They change, so they are read and never kept. */
  async salt(): Promise<Uint8Array> {
    const found = text(await this.rpc.view(contract, "current_salt"));
    if (found === null || !/^[0-9a-f]{8}$/i.test(found)) throw new Unreadable();
    return hex.decode(found);
  }

  /** Whether a transfer signed under this nonce has run, at that block. */
  async hasRun(nonce: Nonce, account: string, block: string): Promise<boolean> {
    const used = flag(await this.rpc.view(contract, "is_nonce_used", { account_id: account, nonce: nonce.text }, block));
    if (used === null) throw new Unreadable();
    return used;
  }

  async accepts(salt: Uint8Array, block: string): Promise<boolean> {
    const valid = flag(await this.rpc.view(contract, "is_valid_salt", { salt: hex.encode(salt) }, block));
    if (valid === null) throw new Unreadable();
    return valid;
  }
}
