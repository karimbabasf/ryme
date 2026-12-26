import { useApp, useWallet } from "../context";
import { isMac } from "../device";
import { t } from "../i18n";
import type { Page } from "../model";

/** Until the 12 words are on paper, where it matters: before money comes in, right after, and at the password. Home never nags. A Mac never shows them, so there it says where, and has no button. */
export function BackupLine({ from, text }: { from: Page; text: string }) {
  const { model } = useApp();
  const isBackedUp = useWallet((s) => s.isBackedUp);
  if (isBackedUp) return null;
  return (
    <div className="backup-line" data-testid="backup-line" data-enter="fade" data-enter-wait={120} data-leave="">
      <p>{isMac() ? t("Not backed up yet. Do it in Ryme on your iPhone.") : text}</p>
      {!isMac() && (
        <button type="button" onClick={() => model.go({ at: "backup", from })}>
          {t("Back up")}
        </button>
      )}
    </div>
  );
}
