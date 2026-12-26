import { readFileSync } from "node:fs";
import { exactText, parseAmount } from "../../src/amount";
import type { Clock } from "../../src/engine/clock";
import { coins as table, decimalsOf, offered } from "../../src/engine/coins";
import { networkIds } from "../../src/engine/networks";
import { readAddress } from "../../src/engine/addresses";
import { networkOf } from "../../src/agent/cards";
import type { AgentCard, AgentLimits } from "../../src/agent/contract";
import { sealing } from "../../src/agent/memory";
import { usualLimits } from "../../src/agent/settings";
import type { Notes } from "../../src/agent/store";
import type { Coin, Network } from "../../src/wallet";

/** The iPhone's own fixtures, so both are held to the same ones: `fixture("model-proof.json")`. */
export const fixture = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../RymeTests/Fixtures/${path}`, import.meta.url)));
export const fixtureJson = <T>(path: string): T => JSON.parse(new TextDecoder().decode(fixture(path))) as T;

/** The wallet most agent tests talk about: $1,000 in USDC, 2 ETH at $2,000, 10 SOL at $100 and nothing else. The twin of `TestWallet` in MoneyRulesTests.swift. */
export const friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", evil = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", solana = "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu";
/** One they paid some days ago, and one nobody has paid. */
export const second = "0x6d8fD0E563fF800172a1D2a08662f48b1A226e96", stranger = "0xfe4Dfdf785Ecb304136c697A6B8AD18477622C46";

const held: Record<string, [string, number]> = { USDC: ["1000", 1], ETH: ["2", 2000], SOL: ["10", 100] }, prices: Record<string, number> = { BTC: 50_000, NEAR: 2, USDT: 1, PEPE: 0.000004, XRP: 1 };
export const coins: readonly Coin[] = table.map((entry): Coin => {
  const [balance, price] = held[entry.symbol] ?? ["0", prices[entry.symbol] ?? null], amount = parseAmount(balance)!;
  const networks = offered(entry).map((asset): Network => ({ ...networkOf(asset.network), canSend: asset.native === true || networkOf(asset.network).canSend && asset.network !== "ton", takesComment: asset.native === true }));
  return {
    id: entry.symbol, symbol: entry.symbol, name: entry.name, decimals: decimalsOf(entry), networks, hasChart: true, isDollar: entry.dollarPair !== undefined, balance: amount, spendable: amount, price, dayChange: 0.01, isOffered: true,
  };
});
/** As the wallet answers it. */
export const networks = (address: string): Network[] => networkIds.filter((id) => readAddress(id, address) !== null).map(networkOf);
/** Agreed, and with no limit a move, so a rule under test is not hidden by the $10 a new phone starts with. Tests of the limit set their own. */
export const agreed: AgentLimits = { ...usualLimits, isAgreed: true, mostPerMove: null };

/** "100 USDC ETH" for a swap, "25 USDC base 0x..." for a send, with "-" for what stays empty. The twin of `Talk.parts`. */
export function parts(card: AgentCard): string {
  if (card.kind === "swap") return [card.draft.pay && exactText(card.draft.pay), card.draft.from, card.draft.to].map((one) => one ?? "-").join(" ");
  if (card.kind === "send") return [card.draft.amount && exactText(card.draft.amount), card.draft.coin, card.draft.network?.id, card.draft.address].map((one) => one ?? "-").join(" ");
  return "";
}

/** Time that only passes when somebody waits. */
export class TestClock implements Clock {
  time: number;
  constructor(time = Date.parse("2026-12-20T10:00:00Z")) {
    this.time = time;
  }
  now(): number {
    return this.time;
  }
  steady(): number {
    return this.time;
  }
  pause(milliseconds: number): Promise<void> {
    this.time += milliseconds;
    return new Promise((resolve) => setImmediate(resolve));
  }
}

export class MemoryNotes implements Notes {
  readonly kept = new Map<string, string>();
  get(key: string): Promise<string | null> {
    return Promise.resolve(this.kept.get(key) ?? null);
  }
  set(key: string, value: string): Promise<void> {
    this.kept.set(key, value);
    return Promise.resolve();
  }
  remove(key: string): Promise<void> {
    this.kept.delete(key);
    return Promise.resolve();
  }
}

/** The chats' key of one wallet, for tests that need a wallet to keep anything. */
export const testKey = (): Promise<Uint8Array> => Promise.resolve(new Uint8Array(32).fill(7));

/** Which wallet a settings note belongs to, as `Settings` writes it. */
export const markOf = async (key: () => Promise<Uint8Array> = testKey): Promise<string> => (await sealing(key))!.print;

/** The settings note as the wallet of `key` keeps it. Text that is no object stays as it is. */
export async function keptSettings(limits: object | string, key: () => Promise<Uint8Array> = testKey): Promise<string> {
  const text = typeof limits === "string" ? limits : JSON.stringify(limits);
  let read: unknown;
  try { read = JSON.parse(text); } catch { return text; }
  return read !== null && typeof read === "object" && !Array.isArray(read) ? JSON.stringify({ ...read, owner: await markOf(key) }) : text;
}
