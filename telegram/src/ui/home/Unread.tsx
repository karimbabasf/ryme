import { useApp, useWallet } from "../context";
import { Icon } from "../kit/Icon";
import { PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { revealing } from "../motion";
import { useBack } from "../shell";
import { t } from "../i18n";

/** Where the coins go, for as long as no read has ever worked. */
export function Unread({ text = t("This phone can't reach the network, so there are no numbers to show yet.") }: { text?: string }) {
  return useWallet((s) => s.isStale) ? <ReadFailed text={text} /> : <LoadingRows />;
}

/** A page that needs the coins, opened before they are here. */
export function UnreadPage({ title }: { title: string }) {
  const { model } = useApp();
  useBack(() => model.go(null));
  return (
    <>
      <PageTitle text={title} />
      <Scroller>
        <Unread />
      </Scroller>
    </>
  );
}

function LoadingRows() {
  return (
    <div className="bones" data-enter="fade" data-enter-wait={revealing} data-leave="" aria-hidden="true" data-testid="loading">
      {[0, 1, 2, 3, 4].map((row) => (
        <div className="bone-row" key={row}>
          <span className="bone bone-icon" />
          <span className="bone-pair">
            <span className="bone" style={{ width: "7rem" }} />
            <span className="bone" style={{ width: "4.5rem" }} />
          </span>
          <span className="bone-pair end">
            <span className="bone" style={{ width: "5rem" }} />
            <span className="bone" style={{ width: "3rem" }} />
          </span>
        </div>
      ))}
    </div>
  );
}

function ReadFailed({ text }: { text: string }) {
  const { model } = useApp();
  return (
    <section className="first failed" data-enter="fade" data-leave="" data-testid="read-failed">
      <span className="failed-mark">
        <Icon name="offline" size={26} />
      </span>
      <h2 className="first-title">{t("Your money is safe")}</h2>
      <p className="first-text">{text}</p>
      <button type="button" className="button yellow" onClick={() => void model.refresh()}>
        {t("Try again")}
      </button>
    </section>
  );
}
