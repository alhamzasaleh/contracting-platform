import { CashTransfersView } from "@/components/finance/cash-transfers-view";
import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_CASH_EMPTY } from "../../../../sample-cash";

/** nothing recorded, no balance written */
export default function P() {
  return (
    <>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner cashTab basePath="/dev/preview" />
      <CashTransfersView data={SAMPLE_CASH_EMPTY} base="/dev/preview" actions={{ record: previewNoop as never, cancel: previewNoop }} />
    </>
  );
}
