import { FinanceTabs } from "@/components/finance/finance-tabs";
import { OwnerAccountView } from "@/components/finance/owner-account-view";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_OWNER } from "../../../sample-owner";

/** the finance page opened on «جاري المالك» (/reports?tab=owner): Abdulaziz's example, criteria 1–6 */
export default function P() {
  return (
    <>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner ownerTab basePath="/dev/preview" />
      <OwnerAccountView data={SAMPLE_OWNER} base="/dev/preview" actions={{ record: previewNoop as never, cancel: previewNoop }} />
    </>
  );
}
