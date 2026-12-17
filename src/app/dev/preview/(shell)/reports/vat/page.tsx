import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { ReportsView } from "@/components/finance/reports-view";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_FINANCE } from "../../../sample-finance";
import { SAMPLE_INPUT_VAT } from "../../../sample-input-vat";

/** the finance page opened on «ضريبة المشتريات» (/reports?tab=vat) */
export default function P() {
  return (
    <>
    <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner basePath="/dev/preview" vat />
    <ReportsView
      f={SAMPLE_FINANCE}
      base="/dev/preview"
      hasBank
      inputVat={SAMPLE_INPUT_VAT}
      initialTab="vat"
      actions={{ record: previewNoop, recordProof: previewNoop, expected: previewNoop, vat: { close: previewNoop, reopen: previewNoop } }}
    />
    </>
  );
}
