import { useRef } from "react";
import { useApp, useWallet } from "./context";
import { t } from "./i18n";
import { MovePage } from "./home/MovePage";
import { UnreadPage } from "./home/Unread";
import type { Page } from "./model";
import { SendPage } from "./send/SendPage";
import { BackupPage } from "./settings/BackupPage";
import { NewPasswordPage } from "./settings/NewPasswordPage";
import { SettingsPage } from "./settings/SettingsPage";
import { LanguagePage } from "./settings/LanguagePage";
import { TermsPage } from "./settings/TermsPage";
import { AgentSettingsPart, ReceivePart } from "./tabs/Part";

/** What lies over the one page. It comes up from below like the iPhone app's sheets, and turns in place. */
export function Pages() {
  const page = useWallet((s) => s.page);
  const turn = useRef({ page, count: 0 });
  if (turn.current.page !== page) turn.current = { page, count: turn.current.count + 1 };
  if (!page) return null;
  return (
    <div className="page" data-glide="page" data-enter="sheet" data-leave="sheet">
      <Content key={turn.current.count} page={page} />
    </div>
  );
}

function Content({ page }: { page: Page }) {
  const { model } = useApp();
  const isRead = useWallet((s) => s.snapshot !== null);
  switch (page.at) {
    case "send": return isRead ? <SendPage coin={page.coin} /> : <UnreadPage title={t("Send")} />;
    // Where money can come to does not hang on what is there, so the coins of the last time will do.
    case "receive": return model.read ? <ReceivePart coin={page.coin} /> : <UnreadPage title={t("Receive")} />;
    case "move": return <MovePage move={page.move} />;
    case "settings": return <SettingsPage />;
    case "backup": return <BackupPage from={page.from} />;
    case "password": return <NewPasswordPage />;
    case "terms": return <TermsPage />;
    case "language": return <LanguagePage />;
    case "agent": return <AgentSettingsPart />;
  }
}
