import { type Amount, amount, exactText } from "../amount";
import { type Activity, type ActivityStatus, type Coin, type CoinId, type Network, WalletError, type WalletProblem, type WalletSnapshot } from "../wallet";
import { isOpenState, missing, type Money, type Move, rowOf, stateOf } from "./activity";
import type { BalanceSheet, Row } from "./balances";
import { canSend, gram, offered, received } from "./coins";
import { NoAnswer, Unreadable } from "./http";
import { NearRefused } from "./near-rpc";
import { exchangeNames, type NetworkId, networkName, paysOut } from "./networks";
import { Refused } from "./one-click";
import { QuoteError } from "./quote";
import { SpendError, type SpendTrouble } from "./spend";
import { gramReserve } from "./ton";
import { TransferError } from "./transfer";
import { larger, total } from "./units";
import { VaultError, type VaultTrouble } from "./vault";

/** The engine's words and numbers as the screens know them. Nothing here decides anything about money. */
export const showNetwork = (id: NetworkId, canSendThere = id === "ton" || paysOut(id), takesComment = id === "ton"): Network => ({
  id,
  name: networkName(id),
  ...(exchangeNames[id] === undefined ? {} : { exchangeName: exchangeNames[id] }),
  canSend: canSendThere,
  takesComment,
});

/** Null for something held that nobody has a number of decimals for: there is no amount to show. */
function showCoin(row: Row): Coin | null {
  if (row.amount === null) return null;
  const { scale, units } = row.amount;
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    ...(row.coin?.formerly ? { formerly: row.coin.formerly } : {}),
    ...(row.coin?.alsoCalled ? { alsoCalled: row.coin.alsoCalled } : {}),
    decimals: scale,
    networks: row.coin ? offered(row.coin).map((asset) => showNetwork(asset.network, canSend(asset), asset.native === true)) : [],
    hasChart: row.coin?.market !== undefined || row.coin?.dollarPair !== undefined,
    isDollar: row.coin?.dollarPair !== undefined,
    balance: row.amount,
    spendable: row.id === gram.symbol ? amount(larger(units - gramReserve, 0n), scale) : row.amount,
    price: row.price,
    dayChange: row.change,
    isOffered: row.coin !== null,
    ...(row.coin?.assets.find((asset) => asset.native) ? { crosses: received(row.coin).network } : {}),
  };
}

export function showSheet(sheet: BalanceSheet, waitingNear: Amount, moves: readonly Move[]): WalletSnapshot {
  const coins = sheet.rows.map(showCoin).filter((coin) => coin !== null);
  const unlisted = sheet.rows.filter((row) => row.amount === null).map((row) => row.id);
  const open = moves.filter((move) => isOpenState(stateOf(move))).map(showMove).filter((one) => one !== null);
  return {
    coins,
    // As old as its oldest number.
    readAt: new Date(Math.min(sheet.read, sheet.readTon)),
    waitingNear,
    moving: new Set(coins.map((coin) => coin.id).filter((id) => open.some((one) => touches(one, id)))),
    ...(unlisted.length === 0 ? {} : { unlisted }),
  };
}

export function touches({ what }: Activity, id: CoinId): boolean {
  return what.kind === "swap" ? what.from === id || what.to === id : what.coin === id;
}

/** Null for an address nobody has paid, because nothing has happened there. */
export function showMove(move: Move): Activity | null {
  const state = stateOf(move), leg = move.legs[0]!;
  const status = statusOf(state, move);
  if (!status) return null;
  // One part can arrive while another comes back, and then the screen says both.
  const landed = move.legs.filter((one) => one.state === "done"), back = move.legs.filter((one) => one.state === "returned" || one.state === "neverLeft");
  const isCounted = landed.length === move.legs.length || landed.every((one) => one.received);
  const isArrived = landed.length > 0 && isCounted && !isOpenState(state);
  const partly = state === "held" ? total(move.legs.flatMap((one) => one.received ?? []), move.into.amount.scale) : null;
  return {
    id: move.id,
    what: kindOf(move),
    date: new Date(leg.landed ?? move.date),
    status,
    arrived: isArrived ? move.into.amount : partly && partly.units > 0n ? partly : null,
    back: back.length === 0 ? null : total(back.map((one) => one.refunded ?? one.out), move.out.amount.scale),
    ...(move.card === undefined ? {} : { card: move.card }),
    ...(move.elsewhere ? { elsewhere: true as const } : {}),
  };
}

function statusOf(state: ReturnType<typeof stateOf>, move: Move): ActivityStatus | null {
  switch (state) {
    case "waiting":
    case "expired":
      return null;
    case "returned":
      return { kind: "refunded" };
    case "short": {
      // The rest goes to an address that only the phone that asked for it can vouch for, so here nobody is told to send more.
      if (move.elsewhere) return { kind: "held" };
      const leg = move.legs.find((one) => one.state === "short")!;
      return { kind: "short", missing: missing(leg), until: new Date(leg.deadline) };
    }
    case "moving":
      return { kind: "moving", reached: move.kind !== "deposit" ? "left" : move.legs[0]!.isConfirmed ? "confirmed" : "found" };
    case "held":
      return move.legs.some((one) => one.state === "held" && one.isFailed) ? { kind: "held", hasFailed: true } : { kind: "held" };
    default:
      return { kind: state };
  }
}

function kindOf(move: Move): Activity["what"] {
  switch (move.kind) {
    case "swap":
      return { kind: "swap", paid: move.out.amount, from: rowOf(move.out), got: move.into.amount, to: rowOf(move.into) };
    case "send": {
      const isOwn = move.legs[0]!.ton !== undefined;
      return { kind: "sent", amount: move.out.amount, coin: rowOf(move.out), to: move.recipient ?? "", network: showNetwork(move.network ?? "near", true, isOwn) };
    }
    case "deposit":
      // Until it is over, the amount on record is only what was asked for.
      return { kind: "received", amount: stateOf(move) === "done" ? move.into.amount : (move.legs[0]!.received ?? null), coin: rowOf(move.into) };
    case "nearDeposit":
      return { kind: "received", amount: move.out.amount, coin: rowOf(move.into) };
  }
}

// What the phone's own prompt says

export const spoken = (money: Money): string => `${exactText(money.amount)} ${money.symbol}`;
export const shortPlace = (address: string): string => (address.length <= 14 || address.includes(".") ? address : `${address.slice(0, 6)}...${address.slice(-4)}`);

// What an engine error means to a person. All of these stopped before anything was sent: once something was, the engine
// returns what it knows instead of throwing.

/** An abort stays what it is. Everything else becomes a `WalletError`. */
export function showError(error: unknown, have: Amount): Error {
  if (error instanceof WalletError || (error instanceof DOMException && error.name === "AbortError")) return error;
  return new WalletError(problemOf(error, have));
}

function problemOf(error: unknown, have: Amount): WalletProblem {
  if (error instanceof VaultError) return vaultProblem(error.trouble);
  if (error instanceof SpendError) return spendProblem(error.trouble, have);
  if (error instanceof QuoteError) return { kind: error.problem === "notFresh" ? "wrongClock" : "notTrusted" };
  if (error instanceof TransferError || (error instanceof Error && error.name === "OrderError")) return { kind: "keyTrouble" };
  if (error instanceof Refused) return { kind: "noPrice" };
  if (error instanceof NoAnswer || error instanceof Unreadable || error instanceof NearRefused) {
    if (globalThis.navigator?.onLine === false) return { kind: "noNetwork" };
    return error instanceof NoAnswer && error.service ? { kind: "silent", service: error.service } : { kind: "offline" };
  }
  return { kind: "notSaved" };
}

function vaultProblem(trouble: VaultTrouble): WalletProblem {
  switch (trouble.kind) {
    case "wrongPassword":
    case "wordsStayHidden":
    case "weakPassword":
    case "unknownWord":
    case "oldWallet":
      return trouble;
    case "noAnswer":
      return { kind: "offline" };
    case "wait":
      return { kind: "waitBeforeTrying", until: new Date(trouble.until) };
    case "words":
      return { kind: "wordsDoNotMatch" };
    case "walletExists":
      return { kind: "otherWallet" };
    case "faceRefused":
    case "faceChanged":
      return { kind: "faceRefused" };
    default:
      return { kind: "keyTrouble" };
  }
}

function spendProblem(trouble: SpendTrouble, have: Amount): WalletProblem {
  switch (trouble.kind) {
    case "nothingToSpend":
    case "notEnough":
      return { kind: "notEnough", have };
    case "ownAddress":
    case "badAddress":
    case "priceMoved":
    case "noPrice":
    case "alreadySent":
    case "lastMayHaveGone":
    case "needsFee":
      return trouble;
    case "paused":
      return { kind: "paused", network: networkName(trouble.network), ...(trouble.coin ? { coin: trouble.coin } : {}) };
    case "tokenContract":
      return { kind: "coinAddress" };
    case "networkNotSupported":
      return { kind: "cannotSendThere" };
    case "sameCoin":
      return { kind: "noPrice" };
    case "tooSmall":
      return { kind: "belowMinimum", minimum: trouble.least };
    case "tooMuchLoss":
      return { kind: "tooCostly", share: trouble.share };
    case "stale":
      return { kind: "quoteExpired" };
    case "unsettled":
      return { kind: "stillChecking", until: new Date(trouble.until) };
  }
}
