import type { Activity, Coin, CoinId, Network, WalletProblem } from "../wallet";
import { isMac } from "./device";
import { add, type Amount, compare, isZero, zero } from "../amount";
import { amountOf, coins, dayAndTime, exactOf, fieldShown, lossPercent, shortAddress, time, type Unread } from "./format";
import { t } from "./i18n";

/** For a swap or a send: what happened to the money first, once somebody said yes to it. Left out where an earlier move of it may have gone. */
export function sentence(problem: WalletProblem, face: string, hasTried: boolean): string {
  if (!hasTried) return reason(problem, face);
  switch (problem.kind) {
    case "alreadySent":
      return reason(problem, face);
    case "stillChecking":
    case "lastMayHaveGone":
      return t("This one was not sent. {reason}", { reason: reason(problem, face) });
    default:
      return t("Your money has not moved. {reason}", { reason: reason(problem, face) });
  }
}

export function reason(problem: WalletProblem, face: string): string {
  switch (problem.kind) {
    case "offline": return t("The network did not answer, so try again in a moment.");
    case "faceRefused": return t("{face} did not work.", { face: capital(faceWord(face)) });
    case "wrongPassword": return t("That password is not right.");
    case "waitBeforeTrying": return t("Too many wrong passwords. Wait until {time}, then try again.", { time: time(problem.until) });
    case "weakPassword": return t("That password is too easy to guess. Use a longer one, like three words nobody would connect to you.");
    case "wordsStayHidden": return t("Ryme never shows your seed phrase on a Mac. Open it on your iPhone for that.");
    case "unknownWord": return t("\"{word}\" is not a seed phrase word. Check the spelling.", { word: problem.word });
    case "wordsDoNotMatch": return t("That seed phrase doesn't work. A word is wrong or out of order.");
    case "otherWallet": return t("That seed phrase is for another wallet, so it can't open this one.");
    case "oldWallet": return t("This Telegram account had a wallet before. Close Ryme and open it again to find it.");
    case "belowMinimum": return problem.minimum ? t("It is too small to move. The smallest is {amount}.", { amount: coins(problem.minimum) }) : t("It is too small to move.");
    case "notEnough": return t("It is more than you have.");
    case "needsFee": return t("The network takes its fee in GRAM, so {amount} GRAM has to stay behind.", { amount: coins(problem.keep) });
    case "quoteExpired": return t("That price ran out.");
    case "noNetwork": return t("This phone has no network. Check your connection, then try again.");
    case "silent": return t("{service} is not answering right now. Try again in a moment.", { service: problem.service });
    case "noPrice": return t("Nobody on NEAR Intents offers a price for this right now. Try another amount or another coin.");
    case "paused": return paused(problem);
    case "priceMoved": return t("The price got worse, so here is the new one.");
    case "tooCostly": return t("Fees and price would take {share} of it. A bigger amount loses less.", { share: lossPercent(problem.share) });
    case "badAddress": return t("Nobody has that address on this network. Check it, letter by letter.");
    case "ownAddress": return t("That is your own address. This app can't show you what you send there, so don't.");
    case "coinAddress": return t("That is the address of a coin, not of a person. Anything sent there is gone.");
    case "cannotSendThere": return t("Exchanges on that network need a memo, and this app can't send one.");
    case "stillChecking": return t("Your last move of this coin has no answer yet. Wait until {time}, so it can't go twice.", { time: time(problem.until) });
    case "lastMayHaveGone": return t("Your last move of this coin may have gone through after all. Look in Activity first, and try again only if you want a second one.");
    case "notTrusted": return t("The swap service sent something this app can't check, so it stopped.");
    case "wrongClock": return isMac() ? t("This Mac's clock is wrong. Set it to automatic in the Settings app.") : t("This phone's clock is wrong. Set it to automatic in the Settings app.");
    case "keyTrouble": return isMac() ? t("This Mac could not open your key. Try again.") : t("This phone could not open your key. Try again.");
    case "notSaved": return isMac() ? t("This Mac could not write it down first. Check that it has free space.") : t("This phone could not write it down first. Check that it has free space.");
    case "alreadySent": return t("That one is already on its way. Look in Activity before you do it again.");
  }
}

/** On a button that can't be pressed while a way is closed. */
export const waitingFor = ({ network }: Extract<WalletProblem, { kind: "paused" }>): string => t("Waiting for {service}", { service: network ?? "NEAR Intents" });

/** Who is closed, what that means for this move, and that the money is safe. Never only that it does not work. */
function paused({ network, coin }: Extract<WalletProblem, { kind: "paused" }>): string {
  if (network === null) return t("NEAR Intents is paused right now. Your balance has not changed. Try again later.");
  return coin
    ? t("{network} is paused on NEAR Intents right now, so {coin} can't be swapped. Your money is safe, and the price comes back by itself.", { network, coin })
    : t("{network} is paused on NEAR Intents right now, so nothing can be sent there. Your money is safe. Try again later.", { network });
}

/**
 * Why there is no address to receive at. No price for a deposit means that the swap service has closed this way in, one network at a time, and
 * another amount or another coin would be no way out of that. `isPaused`: its status page says so too.
 */
export function noWayIn(problem: WalletProblem, coin: Coin, network: Network, isPaused: boolean, face: string): string {
  const values = { coin: coin.symbol, network: network.name }, hasOthers = coin.networks.length > 1;
  if (isPaused)
    return hasOthers
      ? t("{network} is paused on NEAR Intents right now, so {coin} can't come in over it. Pick another network, or try again later.", values)
      : t("{network} is paused on NEAR Intents right now, so {coin} can't come in over it. Try again later.", values);
  if (problem.kind !== "noPrice") return reason(problem, face);
  return hasOthers ? t("The swap service takes no {coin} on {network} right now. Pick another network, or try again later.", values) : t("The swap service takes no {coin} on {network} right now. Try again later.", values);
}

/** Under an amount field where a paste changed nothing. */
export const unreadNote = (unread: Unread): string => (unread.kind === "either" ? t("{small} or {big}? Type it in.", { small: fieldShown(unread.small), big: unread.big }) : t("That is not an amount"));

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** What the phone calls its lock, in the language of now. Face ID and Touch ID are names and stay as they are. */
export const faceWord = (face: string): string => (face === "fingerprint" ? t("fingerprint") : face === "biometrics" ? t("biometrics") : face);

/** Only another amount gets past these. */
export const isAboutAmount = (problem: WalletProblem | null): boolean =>
  problem?.kind === "belowMinimum" || problem?.kind === "notEnough" || problem?.kind === "needsFee";

/** Only another address gets past these. */
export const isAboutAddress = (problem: WalletProblem | null): boolean =>
  problem !== null && ["badAddress", "ownAddress", "coinAddress", "cannotSendThere"].includes(problem.kind);

export const isBack = (activity: Activity): boolean => activity.status.kind === "refunded" || activity.status.kind === "neverLeft";
/** What another try is about: only what came back, or the part that went through would go twice. Null when it is all of it. */
export const restOf = ({ arrived, back }: Activity): Amount | null => (arrived || (back && !isZero(back)) ? back ?? zero : null);
/** The sign beside a move. None while it is under way. */
export const markOf = (activity: Activity): "check" | "refund" | "info" | "clock" | null => {
  const { status } = activity;
  if (status.kind === "done") return "check";
  if (isBack(activity)) return "refund";
  return status.kind === "held" ? (status.hasFailed ? "info" : "clock") : status.kind === "short" ? "clock" : null;
};
export const isOver = (activity: Activity): boolean => activity.status.kind === "done" || isBack(activity);

/** Changes when there is something new to say about a move. */
export const stand = ({ id, status }: Activity): string => `${id} ${status.kind} ${status.kind === "moving" ? status.reached : status.kind === "held" && status.hasFailed ? "failed" : ""}`;

export function title(activity: Activity): string {
  switch (activity.status.kind) {
    case "checking": return t("Checking");
    case "moving":
      if (activity.what.kind === "received") return activity.status.reached === "confirmed" ? t("Confirmed") : t("Found it");
      return activity.what.kind === "swap" ? t("Swapping") : t("Sending");
    case "done": return t("status|Done");
    case "refunded": return t("Refunded");
    case "held": return activity.status.hasFailed ? t("Could not finish") : t("Not there yet");
    case "neverLeft": return activity.what.kind === "swap" ? t("Not swapped") : t("Not sent");
    case "short": return t("Too little came");
  }
}

/** How long an answer may take before anybody has to wonder. In the first seconds nothing is wrong, and "Checking" would sound as if something were. */
const handover = 20_000;
/** From when a move without an answer says so. Null for one that has its answer. */
export const wondersAt = ({ status, date }: Activity): number | null => (status.kind === "checking" ? date.getTime() + handover : null);
const isNew = (activity: Activity): boolean => activity.what.kind !== "received" && Date.now() < (wondersAt(activity) ?? 0);

/** What happened to the money, said first. */
export function story(activity: Activity, find: (id: CoinId) => Coin | undefined): string {
  const { what, status, arrived, back } = activity;
  if (isNew(activity)) return t("You said yes, and NEAR Intents is taking it. That takes a few seconds.");
  if (what.kind === "swap") {
    const from = find(what.from);
    const to = find(what.to);
    if (!from || !to) return "";
    const money = exactOf(from, what.paid);
    const all = isAll(back, what.paid);
    switch (status.kind) {
      case "checking": return unknown(money);
      case "moving": return t("Your {amount} is on its way. This usually takes under a minute. You can leave, and it shows in Activity.", { amount: money });
      case "done":
      case "short": return t("{amount} is in your balance.", { amount: amountOf(to, what.got) });
      case "held":
        if (status.hasFailed)
          return arrived || back
            ? t("The swap service could not finish all of this swap. Not all of your {amount} has arrived or come back.", { amount: money })
            : t("The swap service could not finish this swap. Your {amount} left your balance, and nothing has arrived or come back.", { amount: money });
        return arrived
          ? t("{got} arrived, which is less than the swap service promised. We keep asking it about the rest.", { got: amountOf(to, arrived) })
          : t("Your {amount} left your balance and nothing has arrived yet. We keep asking the swap service.", { amount: money });
      case "refunded":
        return all || !arrived
          ? t("Your {amount} is back in your balance. The swap did not go through.", { amount: exactOf(from, back ?? what.paid) })
          : t("{amount} came back to your balance. The rest went through as {got}.", { amount: exactOf(from, back ?? zero), got: amountOf(to, arrived) });
      case "neverLeft":
        return all || !arrived
          ? t("Your {amount} never left your balance. You can try again.", { amount: money })
          : t("{amount} never left your balance. The rest went through as {got}.", { amount: exactOf(from, back ?? zero), got: amountOf(to, arrived) });
    }
  }
  const coin = find(what.coin);
  if (!coin) return "";
  if (what.kind === "sent") {
    const money = exactOf(coin, what.amount);
    const place = shortAddress(what.to);
    const all = isAll(back, what.amount);
    switch (status.kind) {
      case "checking": return unknown(money);
      case "moving":
        if (isSlow(what.network)) return t("Your {amount} is on its way to {address}. {network} can take half an hour. You can leave, and it shows in Activity.", { amount: money, address: place, network: what.network.name });
        return t("Your {amount} is on its way to {address}. This usually takes under a minute. You can leave, and it shows in Activity.", { amount: money, address: place });
      case "done":
      case "short": return t("{amount} arrived at {address}.", { amount: amountOf(coin, arrived ?? what.amount), address: place });
      case "held":
        if (status.hasFailed)
          return arrived || back
            ? t("The swap service could not finish all of this send. Not all of your {amount} has reached {address} or come back.", { amount: money, address: place })
            : t("The swap service could not finish this send. Your {amount} left your balance, and has not reached {address} or come back.", { amount: money, address: place });
        return arrived
          ? t("{got} reached {address}, which is less than the swap service promised. We keep asking it about the rest.", { got: amountOf(coin, arrived), address: place })
          : t("Your {amount} left your balance and has not reached {address} yet. We keep asking the swap service.", { amount: money, address: place });
      case "refunded":
        return all || !arrived
          ? t("Your {amount} is back in your balance. It did not reach {address}.", { amount: exactOf(coin, back ?? what.amount), address: place })
          : t("{amount} came back to your balance. The other {got} reached {address}.", { amount: exactOf(coin, back ?? zero), got: amountOf(coin, arrived), address: place });
      case "neverLeft":
        return all || !arrived
          ? t("Your {amount} never left your balance. You can try again.", { amount: money })
          : t("{amount} never left your balance. The other {got} reached {address}.", { amount: exactOf(coin, back ?? zero), got: amountOf(coin, arrived), address: place });
    }
  }
  switch (status.kind) {
    case "done": return t("{amount} is in your balance.", { amount: amountOf(coin, what.amount ?? zero) });
    case "short":
      return t("{amount} came, which is too little. Send {missing} more to the same address before {time}, or it goes to your balance as it is.", { amount: exactOf(coin, what.amount ?? zero), missing: exactOf(coin, status.missing), time: dayAndTime(status.until) });
    case "refunded":
    case "neverLeft": return t("Your {coin} is still at your own address, and safe.", { coin: coin.symbol });
    case "checking": return t("Your {coin} is on its way into your balance.", { coin: coin.symbol });
    case "moving":
      return status.reached === "confirmed"
        ? t("Your {coin} is confirmed and on its way into your balance. You can leave, it goes on by itself.", { coin: coin.symbol })
        : t("Your {coin} was seen on the network. Once it is confirmed it goes into your balance. You can leave, it goes on by itself.", { coin: coin.symbol });
    case "held":
      return status.hasFailed
        ? t("The swap service could not finish this deposit. Your {coin} is not in your balance.", { coin: coin.symbol })
        : t("Your {coin} is not in your balance yet. We keep asking the swap service.", { coin: coin.symbol });
  }
}

/** Blocks on these come minutes apart. */
const slowNetworks = ["btc", "bch", "ltc", "zec", "doge"];
export const isSlow = ({ id }: Pick<Network, "id">): boolean => slowNetworks.includes(id);
/** How long a move takes when nothing is wrong. Only after that is it worth a word. */
export const usualTime = ({ what }: Activity): number => (what.kind === "sent" && isSlow(what.network) ? 30 : 2) * 60_000;

/**
 * From when a move names support: at once when the swap service says that something is wrong, and otherwise after the hour after which the bot
 * calls a send delayed, because it can also just stop answering. Null when nobody has to be asked.
 */
export function helpAt({ what, status, date }: Activity): number | null {
  if (status.kind === "held") return 0;
  if (status.kind !== "checking" && status.kind !== "moving") return null;
  // A chain takes the time it takes. Once the money is there for good, the rest is up to the swap service.
  const isTheirs = what.kind !== "received" || (status.kind === "moving" && status.reached === "confirmed");
  return isTheirs ? date.getTime() + 60 * 60_000 : null;
}

const isAll = (back: Amount | null, sent: Amount) => back !== null && compare(add(back, zero), sent) >= 0;

const unknown = (money: string) =>
  t("We're checking if your {amount} went. It takes a few minutes. Please wait before you try again.", { amount: money });

/** Said instead of nothing when a move takes longer than it should. Waiting must never be scary. */
export const slow = (): string => t("Longer than usual. We keep asking, and you can leave. It shows in Activity.");

export interface Step {
  text: string;
  state: "done" | "now" | "next";
}

/** How far a move has come, in the same three steps everywhere. None for money that is back, or that waits for more. */
export function steps(activity: Activity, find: (id: CoinId) => Coin | undefined): Step[] {
  const { what, status } = activity, waits = isNew(activity) ? t("Handing it over") : t("Still checking");
  // Nothing turns beside a move that failed: that would look as if it still went on.
  if (status.kind === "refunded" || status.kind === "neverLeft" || status.kind === "short" || (status.kind === "held" && status.hasFailed)) return [];
  const isKnown = status.kind !== "checking", isDone = status.kind === "done";
  let texts: string[];
  // Only what a service reported. A step is never done because time went by.
  let now = 1;
  if (what.kind === "swap") {
    const from = find(what.from), to = find(what.to);
    if (!from || !to) return [];
    texts = isKnown
      ? [t("Sent {amount}", { amount: exactOf(from, what.paid) }), isDone ? t("Swapped to {coin}", { coin: to.symbol }) : t("Swapping to {coin}", { coin: to.symbol }), t("In your balance")]
      : [t("Approved by you"), waits, t("In your balance")];
  } else if (what.kind === "sent") {
    const coin = find(what.coin);
    if (!coin) return [];
    const there = isDone ? t("Arrived at {address}", { address: shortAddress(what.to) }) : t("Arrives at {address}", { address: shortAddress(what.to) });
    texts = isKnown
      ? [t("Sent {amount}", { amount: exactOf(coin, what.amount) }), isDone ? t("Crossed to {network}", { network: what.network.name }) : t("Crossing to {network}", { network: what.network.name }), there]
      : [t("Approved by you"), waits, there];
  } else {
    texts = isKnown ? [t("Seen on the network"), t("Confirmed"), t("In your balance")] : [t("Approved by you"), t("Moving into your balance"), t("In your balance")];
    if (status.kind === "moving" && status.reached === "confirmed") now = 2;
  }
  if (status.kind === "done") now = texts.length;
  return texts.map((text, i) => ({ text, state: i < now ? "done" : i === now ? "now" : "next" }));
}

/** For the card on Home: what it is. Empty while the coin has no name yet. */
export function cardName({ what, status }: Activity, find: (id: CoinId) => Coin | undefined): string {
  const isDone = status.kind === "done";
  if (what.kind === "swap") {
    const from = find(what.from), to = find(what.to);
    if (!from || !to) return "";
    const values = { amount: amountOf(from, what.paid), coin: to.symbol };
    return isDone ? t("Swapped {amount} to {coin}", values) : t("Swapping {amount} to {coin}", values);
  }
  const coin = find(what.coin);
  if (!coin) return "";
  if (what.kind === "sent") return isDone ? t("Sent {amount}", { amount: amountOf(coin, what.amount) }) : t("Sending {amount}", { amount: amountOf(coin, what.amount) });
  const amount = what.amount ? amountOf(coin, what.amount) : coin.symbol;
  return isDone ? t("Received {amount}", { amount }) : t("Receiving {amount}", { amount });
}

/**
 * The title over a move that is followed, said with its money as Home's card says it: "Swapped 2.00 USDC to SOL", "Sent 10 USDC", "Received 25 USDC",
 * and "Swapping", "Sending", "Receiving" while it is under way. While nobody knows, and where it did not all go, the card's own words for where it is.
 */
export function headline(activity: Activity, find: (id: CoinId) => Coin | undefined): string {
  const { status, what } = activity;
  if (isNew(activity)) return t("Approved");
  // Nobody knows yet whether it went, so it never says that it goes.
  if (status.kind === "checking" || isBack(activity) || (status.kind === "short" && what.kind === "received")) return cardPlace(activity, find);
  // "Swapping" over a swap that failed would say that it goes on.
  if (status.kind === "held" && status.hasFailed) return title(activity);
  // A swap or a send that arrived with less than it said still went.
  return cardName(status.kind === "short" ? { ...activity, status: { kind: "done" } } : activity, find) || title(activity);
}

/** And where it is. */
export function cardPlace(activity: Activity, find: (id: CoinId) => Coin | undefined): string {
  const { what, status } = activity;
  const to = what.kind === "sent" ? shortAddress(what.to) : null;
  switch (status.kind) {
    case "checking": return isNew(activity) ? t("Approved. Handing it over") : t("Checking whether it went");
    case "moving":
      if (what.kind === "received") return status.reached === "confirmed" ? t("Confirmed. Going into your balance") : t("Found. The network is confirming it");
      return to ? t("On its way to {address}", { address: to }) : t("On its way to your balance");
    case "done": return to ? t("Arrived at {address}", { address: to }) : t("In your balance now");
    case "refunded": return t("Came back to your balance");
    case "neverLeft": return t("Never left your balance");
    case "held": return status.hasFailed ? t("Could not finish. Tap for help") : t("Not there yet. We keep asking");
    case "short": {
      const coin = what.kind === "received" ? find(what.coin) : undefined;
      return coin ? t("Too little came. Send {amount} more", { amount: exactOf(coin, status.missing) }) : t("Too little came");
    }
  }
}

/** What a password is for, and what it means to forget it. `face` is what the phone calls its lock. */
export const passwordUse = (face: string): string =>
  !/ID$/.test(face)
    ? t("It opens your wallet and approves every move. If you forget it, your seed phrase sets a new one.")
    : isMac()
      ? t("{face} or your Mac's password opens your wallet and sends your money. This password is for when they don't work. If you forget it, your seed phrase sets a new one.", { face })
      : t("{face} or your passcode opens your wallet and sends your money. This password is for when they don't work, and for your seed phrase. If you forget it, your seed phrase sets a new one.", { face });

/** Said on the points page and in Settings. The start page says the same, and where to turn it off. */
export const consent = (): string =>
  t("Ryme's server counts them. It sees your public address, what moves in and out and which Telegram account asks, never your seed phrase or chats.");
