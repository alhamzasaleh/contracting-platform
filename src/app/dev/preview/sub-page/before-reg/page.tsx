import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_BEFORE_REG } from "../../sample-subs";

/** A VAT-registered subcontractor's own page (piece 2d, example B: registered after part of his work; same view as /s/<SC>/<token>). */
export default function PreviewSubPageBeforeReg() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_SUB_PAGE_BEFORE_REG.org.brand.primary} accent={SAMPLE_SUB_PAGE_BEFORE_REG.org.brand.accent} />
      <SubPortalView data={SAMPLE_SUB_PAGE_BEFORE_REG} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
