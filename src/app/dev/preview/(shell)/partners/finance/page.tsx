import { FinanceTabs } from "@/components/finance/finance-tabs";
import { getTranslations } from "next-intl/server";
import { MarketersView } from "@/components/marketers/marketers-view";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_MARKETERS_FINANCE } from "../../../sample-marketers";

/** What a finance.view member (no marketers.manage, no finance.manage) sees. */
export default async function P() {
  const t = await getTranslations("marketers");
  return (
    <div>
      <FinanceTabs permissions={["finance.view"]} basePath="/dev/preview" title={t("title")} />
      <MarketersView data={SAMPLE_MARKETERS_FINANCE} base="/dev/preview" actions={{ save: previewNoop as never, issueLink: previewNoop as never, revokeLinks: previewNoop, pay: previewNoop as never, remove: previewNoop }} />
    </div>
  );
}
