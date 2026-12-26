import { useApp } from "../context";
import { chooseLanguage, intl, lang, locales, names, t } from "../i18n";
import { Icon } from "../kit/Icon";
import { PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { Sheet } from "../kit/Sheet";
import { tap, useBack } from "../shell";

export function LanguagePage() {
  const { model } = useApp();
  useBack(() => model.go({ at: "settings" }));
  return (
    <>
      <PageTitle text={t("Language")} glide="title-language" />
      <Scroller className="form settings">
        <Languages />
      </Scroller>
    </>
  );
}

/** The same list before there is a wallet. The one that is on is closed by its own tap, any other draws the first page anew. */
export function LanguageSheet({ close }: { close: () => void }) {
  return (
    <Sheet title={t("Language")} icon={<Icon name="language" size={26} />} canDrag close={close}>
      <Languages keep={close} />
    </Sheet>
  );
}

/** Each language in its own name, and under it in the language of now, so both the person and whoever helps them can find it. */
function Languages({ keep }: { keep?: () => void }) {
  const now = lang(), called = new Intl.DisplayNames(intl(), { type: "language" });
  return (
    <section className="card rows" data-enter="fade" data-enter-wait={60} data-leave="">
      {locales.map((locale) => {
        const here = called.of(locale);
        return (
          <button key={locale} type="button" className="row" data-testid={`language-${locale}`} aria-pressed={locale === now} onClick={() => (tap(), locale === now && keep ? keep() : void chooseLanguage(locale))}>
            <span className="row-words" lang={locale}>
              {names[locale]}
              {here && here !== names[locale] && <span className="row-note" lang={now}>{here}</span>}
            </span>
            {locale === now && <span className="row-side"><Icon name="check" size={18} /></span>}
          </button>
        );
      })}
    </section>
  );
}
