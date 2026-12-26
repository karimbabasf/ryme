import { WalletError, type WalletProblem } from "../wallet";

/** Anything the wallet did not name is the network not answering. */
export const problemOf = (error: unknown): WalletProblem => (error instanceof WalletError ? error.problem : { kind: "offline" });
export const isCalledOff = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";
