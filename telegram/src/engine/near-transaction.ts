// NEAR's own transaction format. Loaded when plain NEAR is brought in, never at the start.
import { actionCreators, createTransaction, encodeTransaction, SignedTransaction } from "@near-js/transactions";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64 } from "@scure/base";
import { type JsonObject, stableText } from "./json";
import type { SigningKey } from "./keys";
import { contract } from "./ledger";
import { registration, type Waiting, wrapper } from "./near-deposit";
import { TransferError } from "./transfer";

const teragas = 1_000_000_000_000n;

const call = (method: string, args: JsonObject, gas: bigint, deposit: bigint) =>
  actionCreators.functionCall(method, new TextEncoder().encode(stableText(args)), gas * teragas, deposit);

/** Wraps the plain NEAR and hands all of it to intents.near, in one transaction. Signs it for this account and no other. */
export function signNearDeposit(waiting: Waiting, account: string, nonce: bigint, blockHash: Uint8Array, key: SigningKey): { bytes: string; hash: string } {
  if (key.hex !== account) throw new TransferError("wrongSigner");
  if (blockHash.length !== 32) throw new TransferError("unreadable");
  const transaction = createTransaction(
    account,
    // The plain shape their encoder reads. Their PublicKey class would bring a second curve library along.
    { ed25519Key: { data: key.publicKey } } as unknown as Parameters<typeof createTransaction>[1],
    wrapper,
    nonce,
    [
      ...(waiting.needsRegistration ? [call("storage_deposit", { registration_only: true }, 10n, registration)] : []),
      ...(waiting.plain > 0n ? [call("near_deposit", {}, 10n, waiting.plain)] : []),
      // An empty message credits the sender, which is this same account inside intents.near.
      call("ft_transfer_call", { receiver_id: contract, amount: String(waiting.plain + waiting.wrapped), msg: "" }, 100n, 1n),
    ],
    blockHash,
  );
  const hash = sha256(encodeTransaction(transaction));
  const signature = { ed25519Signature: { data: key.sign(hash) } } as unknown as SignedTransaction["signature"];
  return { bytes: base64.encode(encodeTransaction(new SignedTransaction({ transaction, signature }))), hash: base58.encode(hash) };
}
