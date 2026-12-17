import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_INVOICE } from "../../sample-subs";

/** His page when he is VAT-registered (piece 4هـ-3): each repair deduction with our tax invoice, a cancelled one with its credit note. */
export default function PreviewSubPageInvoice() {
  if (!isDesignPreviewEnabled()) notFound();
  const d = SAMPLE_SUB_PAGE_INVOICE;
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" maintenanceActions={{ answer: previewNoop, finish: previewNoop }} />
    </>
  );
}
