import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_REFUND } from "../../sample-subs";

/** His page after he gave back part of a repair taken off him (piece 5ج-1): the receipt line and its voucher. */
export default function PreviewSubPageRefund() {
  if (!isDesignPreviewEnabled()) notFound();
  const d = SAMPLE_SUB_PAGE_REFUND;
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
