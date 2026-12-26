import type { Amount } from "../src/amount";
import { type NetworkId, networkName } from "../src/engine/networks";
import { amountIn, shortAddress } from "../src/ui/format";
import { intlOf } from "../src/ui/i18n/locale";
import { coinMarks, marks } from "./emoji";
import type { Talk } from "./i18n/say";

/**
 * Everything the bot says, as Telegram's HTML: a mark and a title, the amount with its coin's mark, then one line of what it means.
 * Every number in it was read from the chain or from 1Click, none came from the phone, and all of it is escaped all the same: each line
 * after it is filled in, so a translation is escaped too. The marks and the bold stay outside the words, so translators never see a tag.
 */
export interface Sum {
  readonly symbol: string;
  readonly amount: Amount;
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A custom emoji. Where Telegram can't show one (a notification, a forward), the plain emoji inside it shows. */
const emoji = ({ id, emoji: plain }: { readonly id: string; readonly emoji: string }): string => `<tg-emoji emoji-id="${id}">${plain}</tg-emoji>`;
const mark = (name: keyof typeof marks): string => emoji(marks[name]);
const coinMark = (symbol: string): string => (coinMarks[symbol] ? `${emoji(coinMarks[symbol])} ` : "");

/** Not escaped yet: it goes into a line, and the line is. */
const plain = (t: Talk, { symbol, amount }: Sum): string => amountIn(intlOf(t.locale), { symbol }, amount);
const money = (t: Talk, sum: Sum): string => `${coinMark(sum.symbol)}<b>${escape(plain(t, sum))}</b>`;
const goes = (t: Talk, to: string, on: NetworkId): string => t("{address} on {network}", { address: shortAddress(to), network: networkName(on) });
const card = (status: keyof typeof marks, title: string, ...lines: string[]): string => [`${mark(status)} <b>${escape(title)}</b>`, "", ...lines].join("\n");
const trade = (t: Talk, paid: Sum, got: Sum): string => `${money(t, paid)}  →  ${money(t, got)}`;

/** The button under every message. The cubes, calm, in front of its name. */
export const openRyme = (t: Talk, app: string) => ({ text: t("Open Ryme"), icon_custom_emoji_id: marks.calm.id, web_app: { url: app } });

/** The answer to /start. */
export const welcome = (t: Talk): string =>
  [
    `${mark("calm")} <b>${escape(t("Welcome to Ryme"))}</b>`,
    "",
    escape(t("The simple crypto wallet, right here in Telegram.")),
    escape(t("Send, receive and swap in a few taps. Only you hold the key.")),
    escape(t("On iPhone and Mac for now.")),
  ].join("\n");

/** Points promise nothing, so nothing in here sounds like money or like a reward. */
export const pointsFull = (t: Talk): string => card("done", t("Points are full"), escape(t("Claim them in Ryme and they start filling again.")));
/**
 * Thieves send reminders like this one. So it never asks for the phrase, says that Ryme doesn't either, and is calm: no money is in danger. The app
 * can't open at a page, so the words say where it is.
 */
export const backUp = (t: Talk): string =>
  card("backup", t("Back up your seed phrase"), escape(t("It brings your wallet back on a new phone. In Ryme, go to Settings, then Backup.")), escape(t("Ryme never asks for it in a chat.")));

export const received = (t: Talk, came: Sum): string => card("received", t("Received"), money(t, came), escape(t("It's in your Ryme wallet.")));
/** With no amount and no promise of an address: the app knows until when it still takes the rest. */
export const tooLittle = (t: Talk, came: Sum): string =>
  card("alert", t("Deposit too small"), money(t, came), escape(t("That's too little to go through. Open Ryme to send the rest.")));
/** 1Click says "failed" for money that is stuck and for money that never left. Only the app can tell which. */
export const troubleComing = (t: Talk, symbol: string): string =>
  card("alert", t("Deposit problem"), escape(t("Something went wrong with your {coin} deposit. Open Ryme to see what happened.", { coin: symbol })));
/** Plain NEAR waits at the wallet's own address for one yes. */
export const nearWaits = (t: Talk, came: Sum): string =>
  card("pending", t("Waiting for you"), money(t, came), escape(t("It arrived at your address. Open Ryme to add it to your balance.")));

export const arrived = (t: Talk, what: Sum, to: string, on: NetworkId): string =>
  card("complete", t("Send complete"), money(t, what), escape(t("Arrived at {place}.", { place: goes(t, to, on) })));
export const cameBack = (t: Talk, what: Sum, to: string, on: NetworkId): string =>
  card("returned", t("Send returned"), money(t, what), escape(t("It didn't reach {place}. It's back in your Ryme wallet.", { place: goes(t, to, on) })));
export const arrivedInPart = (t: Talk, what: Sum, back: Sum, to: string, on: NetworkId): string =>
  card("complete", t("Send partly complete"), money(t, what), escape(t("Arrived at {place}. The other {amount} is back in your Ryme wallet.", { place: goes(t, to, on), amount: plain(t, back) })));
export const troubleGoing = (t: Talk, symbol: string, to: string, on: NetworkId): string =>
  card("alert", t("Send problem"), escape(t("Something went wrong with your {coin} to {place}. Open Ryme to see what happened.", { coin: symbol, place: goes(t, to, on) })));
export const late = (t: Talk, symbol: string, to: string, on: NetworkId): string =>
  card("pending", t("Send delayed"), escape(t("Not all of your {coin} has arrived at {place} yet. Open Ryme to see where it is.", { coin: symbol, place: goes(t, to, on) })));
export const lost = (t: Talk): string => card("pending", t("Send delayed"), escape(t("Your send hasn't arrived yet. Open Ryme to see where it is.")));
export const gramArrived = (t: Talk, what: Sum): string => card("complete", t("Send complete"), money(t, what), escape(t("It arrived.")));
export const gramCameBack = (t: Talk, what: Sum): string => card("returned", t("Send returned"), money(t, what), escape(t("It came back. It's in your Ryme wallet.")));

export const swapped = (t: Talk, paid: Sum, got: Sum): string => card("swapped", t("Swap complete"), trade(t, paid, got));
export const swapCameBack = (t: Talk, back: Sum, into: string): string =>
  card("returned", t("Swap returned"), money(t, back), escape(t("Your swap to {coin} didn't go through. It's back in your Ryme wallet.", { coin: into })));
export const swappedInPart = (t: Talk, paid: Sum, got: Sum, back: Sum): string =>
  card("swapped", t("Swap partly complete"), trade(t, paid, got), escape(t("The other {amount} is back in your Ryme wallet.", { amount: plain(t, back) })));
export const troubleSwapping = (t: Talk, from: string, into: string): string =>
  card("alert", t("Swap problem"), escape(t("Something went wrong with your swap of {from} to {into}. Open Ryme to see what happened.", { from, into })));
