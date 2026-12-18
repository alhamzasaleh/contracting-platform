import { CashTransfersView } from "@/components/finance/cash-transfers-view";
import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_CASH } from "../../../sample-cash";

/** «النقدية» (/reports?tab=cash): Abdulaziz's example A */
export default function P() {
  return (
    <>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner cashTab basePath="/dev/preview" />
      <CashTransfersView data={SAMPLE_CASH} base="/dev/preview" actions={{ record: previewNoop as never, cancel: previewNoop }} />
    </>
  );
}
