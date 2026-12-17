import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_ORDERS } from "../../sample-subs";

/** His page with paid extra work offered to him (piece 4ز): one waiting, one accepted, one declined. */
export default function PreviewSubPageOrders() {
  if (!isDesignPreviewEnabled()) notFound();
  const d = SAMPLE_SUB_PAGE_ORDERS;
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" orderAction={previewNoop} />
    </>
  );
}
