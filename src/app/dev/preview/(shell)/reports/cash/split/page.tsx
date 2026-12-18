import { CashTransfersView } from "@/components/finance/cash-transfers-view";
import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_CASH_SPLIT } from "../../../../sample-cash";

/** example B: the box written before the split, the custody kept apart from it */
export default function P() {
  return (
    <>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner cashTab basePath="/dev/preview" />
      <CashTransfersView data={SAMPLE_CASH_SPLIT} base="/dev/preview" actions={{ record: previewNoop as never, cancel: previewNoop }} />
    </>
  );
}
