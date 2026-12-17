import { FinanceTabs } from "@/components/finance/finance-tabs";
import { OwnerAccountView } from "@/components/finance/owner-account-view";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_OWNER_CANCELLED } from "../../../../sample-owner";

/** «جاري المالك» preview (Sara, 5د-1): cancelled */
export default function P() {
  return (
    <>
      <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner ownerTab basePath="/dev/preview" />
      <OwnerAccountView data={SAMPLE_OWNER_CANCELLED} base="/dev/preview" actions={{ record: previewNoop as never, cancel: previewNoop }} />
    </>
  );
}
