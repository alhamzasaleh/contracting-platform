import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_STAGES } from "../../sample-subs";

/** The subcontractor's own page paid by the order's stages (same view as /s/<SC>/<token>). */
export default function PreviewSubPageStages() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_SUB_PAGE_STAGES.org.brand.primary} accent={SAMPLE_SUB_PAGE_STAGES.org.brand.accent} />
      <SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
