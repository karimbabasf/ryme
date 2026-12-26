import { isMac } from "../device";
import { ratePercent } from "../format";
import { t } from "../i18n";

const lines = () => [
  t("Ryme is a tool. It never holds your money, and it can't move, freeze or return it."),
  isMac()
    ? t("Your key stays on this Mac, in the place Telegram keeps secrets. If it is lost and your seed phrase is too, the money is gone.")
    : t("Your key stays on this phone, in the place Telegram keeps secrets. If it is lost and your seed phrase is too, the money is gone."),
  isMac()
    ? t("Logging out of Ryme deletes the key from this Mac. Logging out of Telegram, removing the Mac's password or getting a new Mac can do that too. Your seed phrase brings it back.")
    : t("Logging out of Ryme deletes the key from this phone. Logging out of Telegram, removing the phone's passcode or getting a new phone can do that too. Your seed phrase brings it back."),
  t("Your balance is held by NEAR Intents, and swaps, sends and receiving run on it. Ryme does not own it. It can be slow, stop, or have a fault that costs money."),
  // What 1Click really does with a fee was measured: it keeps half of what is asked for.
  t("Ryme takes {fee} of a swap and that service takes about the same. Both are already counted in the price you see. Sends, deposits and swaps with GRAM pay nothing to Ryme.", { fee: ratePercent(0.0025) }),
  t("The bot writes to you when a deposit or something you sent has arrived, when your points are full, and every few days for a month while your seed phrase isn't backed up. For that, Ryme's server keeps your Telegram ID with the address for a few days, or with the reminder until it is over, and then forgets it. Mute or block the bot to stop the messages."),
  t("Prices shown are estimates. The minimum in the swap details is what you can count on."),
  t("Points are counted on a server of Ryme's, once you said you understand. It keeps your wallet's public address, your swaps, sends and deposits, what the wallet is worth in dollars, and a number that stands for your Telegram account. We don't record when you open Ryme. Settings turns points off, and then nothing is sent."),
  t("Your moves are also kept on Ryme's server, locked with a key that only your seed phrase can make, so that every device with this wallet shows them, and the server sees only how many there are and when they change."),
  t("The points server never gets your seed phrase, your password or your chats. Telegram signs who is asking, with your name in it, and the server keeps only the number. Ryme doesn't write down your IP address. The company that runs the server keeps it for a few days in its log of connections, as every one does."),
  isMac()
    ? t("The agent answers through an AI model that NEAR AI runs, and only after you said yes. The model gets your messages, your balances, your recent moves and what you asked the agent to remember. All of it is encrypted on this Mac. Ryme's server passes it on and can't read it. The model has to open it to answer you. To keep it fair, the server counts how many messages each Telegram account sends, under that same number.")
    : t("The agent answers through an AI model that NEAR AI runs, and only after you said yes. The model gets your messages, your balances, your recent moves and what you asked the agent to remember. All of it is encrypted on this phone. Ryme's server passes it on and can't read it. The model has to open it to answer you. To keep it fair, the server counts how many messages each Telegram account sends, under that same number."),
  isMac()
    ? t("Most of the agent's lookups go through Ryme's server, which never writes down what was looked up, only how many lookups your Telegram account made today. NEAR, TON and Hyperliquid lookups and charts go from this Mac straight to those services, which see your IP address.")
    : t("Most of the agent's lookups go through Ryme's server, which never writes down what was looked up, only how many lookups your Telegram account made today. NEAR, TON and Hyperliquid lookups and charts go from this phone straight to those services, which see your IP address."),
  isMac()
    ? t("The agent can be wrong. It only gets a move ready, and nothing moves until you approve it. Its chats are kept on this Mac. Settings deletes them, sets limits, and switches it off, and then nothing is sent to the model.")
    : t("The agent can be wrong. It only gets a move ready, and nothing moves until you approve it. Its chats are kept on this phone. Settings deletes them, sets limits, and switches it off, and then nothing is sent to the model."),
  t("Points are not money. Ryme promises nothing for them and can change how they are counted."),
];

/** What the terms say. It is long and hardly ever read, so it isn't part of the first load. */
export const Terms = () => (
  <section className="card terms" data-enter="fade" data-leave="">
    {lines().map((line) => (
      <p key={line}>{line}</p>
    ))}
  </section>
);
