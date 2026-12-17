import { getTranslations } from "next-intl/server";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { FinanceTabs } from "@/components/finance/finance-tabs";
import { InvoicesView } from "@/components/finance/invoices-view";
import { SAMPLE_INVOICES } from "../../sample-invoices";

export default async function PreviewInvoices() {
  const t = await getTranslations("invoice");
  return (
    <div>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner basePath="/dev/preview" title={t("listTitle")} />
      <InvoicesView data={SAMPLE_INVOICES} base="/dev/preview" today="2026-11-23" />
    </div>
  );
}
