// The TON library. Loaded when an address is made or GRAM leaves, never at the start.
import "./buffer";
import { Address, beginCell, type Cell, comment as commentCell, external, internal, loadMessageRelaxed, SendMode, storeMessage } from "@ton/core";
import { WalletContractV4 } from "@ton/ton/dist/wallets/v4/WalletContractV4";
import type { TonProof } from "./activity";
import type { SigningKey } from "./keys";

/** One payment out of the wallet's own TON address, to the last letter. */
export interface TonOrder {
  readonly to: string;
  readonly units: bigint;
  readonly comment: string;
  /** Whether the network sends it back when the other side cannot take it. */
  readonly bounce: boolean;
  readonly seqno: number;
  /** In seconds. After this no block takes it. */
  readonly until: number;
  /** The first payment also puts the wallet's contract on the chain. */
  readonly isFirst: boolean;
}

export class OrderError extends Error {
  constructor(what: string) {
    super(`Not the payment that was approved: ${what}`);
    this.name = "OrderError";
  }
}

/** Fees on top of the amount. And a payment that cannot run is skipped, not tried again in every block until it expires. */
const mode = SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS;

const walletOf = (publicKey: Uint8Array) => WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(publicKey) });

/** The wallet's address, in the form that also works before it was ever used. */
export const addressOf = (publicKey: Uint8Array): string => walletOf(publicKey).address.toString({ bounceable: false, urlSafe: true });

const bodyOf = (order: TonOrder, publicKey: Uint8Array, signer: (message: Cell) => Promise<Buffer>): Promise<Cell> =>
  walletOf(publicKey).createTransfer({
    seqno: order.seqno,
    timeout: order.until,
    sendMode: mode,
    messages: [internal({ to: Address.parse(order.to), value: order.units, bounce: order.bounce, body: order.comment === "" ? undefined : commentCell(order.comment) })],
    signer,
  });

/** Reads the message back the way the contract will and throws unless it says exactly this payment. Nothing gets a signature without passing here. */
export function checkOrder(message: Cell, order: TonOrder): void {
  const need = (isRight: boolean, what: string) => {
    if (!isRight) throw new OrderError(what);
  };
  const read = message.beginParse();
  need(read.loadUint(32) === 698983191, "wallet");
  need(read.loadUint(32) === order.until, "deadline");
  need(read.loadUint(32) === order.seqno, "seqno");
  need(read.loadUint(8) === 0, "action");
  need(read.loadUint(8) === mode, "mode");
  const { info, init, body } = loadMessageRelaxed(read.loadRef().beginParse());
  need(read.remainingBits === 0 && read.remainingRefs === 0, "one payment");
  need(info.type === "internal" && !init, "kind");
  if (info.type !== "internal") return;
  need(info.dest.equals(Address.parse(order.to)), "receiver");
  need(order.units > 0n && info.value.coins === order.units && !info.value.other?.size, "amount");
  need(info.bounce === order.bounce, "bounce");
  const words = body.beginParse();
  if (order.comment === "") need(words.remainingBits === 0 && words.remainingRefs === 0, "comment");
  else need(words.loadUint(32) === 0 && words.loadStringTail() === order.comment, "comment");
}

/** Writes the message, checks it, and signs it. */
export async function signOrder(order: TonOrder, key: SigningKey): Promise<TonProof> {
  const wallet = walletOf(key.publicKey);
  const body = await bodyOf(order, key.publicKey, async (message) => {
    checkOrder(message, order);
    return Buffer.from(key.sign(message.hash()));
  });
  const whole = beginCell().store(storeMessage(external({ to: wallet.address, init: order.isFirst ? wallet.init : undefined, body }))).endCell();
  return { boc: whole.toBoc().toString("base64"), body: body.hash().toString("base64"), seqno: order.seqno, until: order.until };
}

/** The same message without a signature, for asking what it will cost. */
export async function draftOrder(order: TonOrder, publicKey: Uint8Array): Promise<{ body: string; code: string | null; data: string | null }> {
  const { init } = walletOf(publicKey), body = await bodyOf(order, publicKey, async () => Buffer.alloc(64));
  const text = (cell: Cell) => cell.toBoc().toString("base64");
  return { body: text(body), code: order.isFirst ? text(init.code) : null, data: order.isFirst ? text(init.data) : null };
}
