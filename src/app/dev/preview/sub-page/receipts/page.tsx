import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_RECEIPTS } from "../../sample-subs";

/** His answers on his vouchers (piece 5أ): one confirmed, one reported short, the newest waiting. */
export default function PreviewSubPageReceipts() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_SUB_PAGE_RECEIPTS.org.brand.primary} accent={SAMPLE_SUB_PAGE_RECEIPTS.org.brand.accent} />
      <SubPortalView data={SAMPLE_SUB_PAGE_RECEIPTS} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
