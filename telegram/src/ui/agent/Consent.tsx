import { isMac } from "../device";
import { t } from "../i18n";
import { Icon, type IconName } from "../kit/Icon";

/** The same words on the card and in Settings. Not as on iPhone: here most lookups go through Ryme's server, and NEAR, TON, Hyperliquid and charts straight from the phone. */
export const summary = (): string =>
  isMac()
    ? t("Your messages, balances, recent moves and what it remembers go to an AI model run by NEAR AI. They are encrypted on this Mac, and Ryme's server can't read them. Most lookups go through Ryme's server, which never writes down what was looked up, only how many lookups your Telegram account made today. NEAR, TON and Hyperliquid lookups and charts go from this Mac straight to those services, which see your IP address.")
    : t("Your messages, balances, recent moves and what it remembers go to an AI model run by NEAR AI. They are encrypted on this phone, and Ryme's server can't read them. Most lookups go through Ryme's server, which never writes down what was looked up, only how many lookups your Telegram account made today. NEAR, TON and Hyperliquid lookups and charts go from this phone straight to those services, which see your IP address.");

/** Asked once, before the first word leaves the phone: what goes out, to whom, and who can't read it on the way. It says nothing that can't be held, so not that nobody could ever read it: the model has to. Settings takes the yes back. Its button is in the foot of the page (AgentPage.tsx), in sight at every size. */
export function Consent() {
  const lines: { icon: IconName; title: string; text: string }[] = [
    { icon: "arrowUp", title: t("What it gets"), text: t("Your messages, your balances, your recent moves, and what you ask it to remember.") },
    { icon: "bot", title: t("Who answers"), text: t("An AI model run by NEAR AI.") },
    { icon: "lock", title: t("On the way"), text: isMac() ? t("Encrypted on this Mac. Ryme's server passes it on and can't read it.") : t("Encrypted on this phone. Ryme's server passes it on and can't read it.") },
    {
      icon: "search",
      title: t("What it looks up"),
      text: isMac()
        ? t("Most lookups go through Ryme's server, which only counts them. NEAR, TON, Hyperliquid and charts go straight from this Mac, and those services see your IP address.")
        : t("Most lookups go through Ryme's server, which only counts them. NEAR, TON, Hyperliquid and charts go straight from this phone, and those services see your IP address."),
    },
  ];
  return (
    <section className="consent" data-testid="agent-consent">
      <h3 className="consent-title">{t("Before you start")}</h3>
      {lines.map(({ icon, title, text }) => (
        <div key={title} className="consent-line">
          <span className="consent-mark"><Icon name={icon} size={16} /></span>
          <p><b>{title}</b>{text}</p>
        </div>
      ))}
      <p className="consent-note">{t("You can turn it off in Settings at any time.")}</p>
    </section>
  );
}
