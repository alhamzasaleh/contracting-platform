import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_VAT } from "../../sample-subs";

/** A VAT-registered subcontractor's own page (piece 2d, example A; same view as /s/<SC>/<token>). */
export default function PreviewSubPageVat() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_SUB_PAGE_VAT.org.brand.primary} accent={SAMPLE_SUB_PAGE_VAT.org.brand.accent} />
      <SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
