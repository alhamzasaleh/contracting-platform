import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { getTranslations } from "next-intl/server";
import { MarketersView } from "@/components/marketers/marketers-view";
import { PageHeader } from "@/components/shell/app-shell";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_MARKETERS_EMPTY } from "../../../sample-marketers";

export default async function P() {
  const t = await getTranslations("marketers");
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} basePath="/dev/preview" />
      <MarketersView data={SAMPLE_MARKETERS_EMPTY} base="/dev/preview" actions={{ save: previewNoop as never, issueLink: previewNoop as never, revokeLinks: previewNoop, pay: previewNoop as never, remove: previewNoop }} />
    </div>
  );
}
