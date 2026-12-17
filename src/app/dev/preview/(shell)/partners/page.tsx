import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { FinanceTabs } from "@/components/finance/finance-tabs";
import { getTranslations } from "next-intl/server";
import { MarketersView } from "@/components/marketers/marketers-view";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_MARKETERS } from "../../sample-marketers";

export default async function P() {
  const t = await getTranslations("marketers");
  return (
    <div>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner basePath="/dev/preview" title={t("title")} />
      <MarketersView data={SAMPLE_MARKETERS} base="/dev/preview" highlight="k1" actions={{ save: previewNoop as never, issueLink: previewNoop as never, revokeLinks: previewNoop, pay: previewNoop as never, remove: previewNoop }} />
    </div>
  );
}
