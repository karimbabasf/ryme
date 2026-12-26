import type { Coin, Deposit, Network } from "../../wallet";
import { dateFormat, dayAndTime, exactOf } from "../format";
import { t } from "../i18n";

/** As an exchange's withdraw screen calls it: the pick there is where deposits get lost. */
export const placeOf = ({ name, exchangeName }: Network): string => exchangeName ?? name;

/** The app can take this coin in and swap it, and has no way to send it out. By its networks, so a coin leaves this list when one of them can. */
export const staysHere = ({ networks }: Pick<Coin, "networks">): boolean => networks.length > 0 && networks.every(({ canSend }) => !canSend);
export const swapsOnly = (coin: Pick<Coin, "symbol">): string => t("You can swap {coin} here, but not send it out yet.", { coin: coin.symbol });

/** With its zone, because whoever pays can be in another. */
const dayTimeAndZone = (date: Date): string => {
  const zone = dateFormat({ timeZoneName: "short" }).formatToParts(date).find(({ type }) => type === "timeZoneName")?.value;
  return zone ? `${dayAndTime(date)} ${zone}` : dayAndTime(date);
};

/**
 * What goes to whoever pays. They never see the page, so everything on it that loses money goes along: the coin, the network, the least, how long, and that
 * it works once. The address has a line of its own, so that it can be copied out.
 */
export function shareText({ address, memo, minimum, life, network }: Deposit, coin: Pick<Coin, "symbol">): string {
  const place = { coin: coin.symbol, network: placeOf(network) }, least = minimum && exactOf(coin, minimum), until = life.kind === "once" ? dayTimeAndZone(life.until) : null;
  const rule = until
    ? least
      ? t("Send {coin} on the {network} network only, at least {least}, before {until}. The address works once.", { ...place, least, until })
      : t("Send {coin} on the {network} network only, before {until}. The address works once.", { ...place, until })
    : least
      ? t("Send {coin} on the {network} network only, at least {least}.", { ...place, least })
      : t("Send {coin} on the {network} network only.", place);
  return [rule, address, ...(memo ? [t("Memo: {memo}", { memo }), t("Use both. Without the memo the money is lost.")] : [])].join("\n");
}

/** Nobody who is new to this knows which network, and the app they send from does. */
export const networkHelp = (): string => t("The app you send from shows this when you pick Withdraw or Send. Pick the same one here.");
