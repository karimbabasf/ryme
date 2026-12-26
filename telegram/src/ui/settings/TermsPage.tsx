import { useApp } from "../context";
import { t } from "../i18n";
import { PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { useBack } from "../shell";
import { TermsPart } from "../tabs/Part";

export function TermsPage() {
  const { model } = useApp();
  useBack(() => model.go({ at: "settings" }));
  return (
    <>
      <PageTitle text={t("Terms")} glide="title-terms" />
      <Scroller>
        <TermsPart />
      </Scroller>
    </>
  );
}
