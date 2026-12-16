import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_SUB_PAGE_MAINTENANCE } from "../../sample-subs";

/** His page with warranty requests the company sent him (piece 4هـ-1): one waiting, one accepted, one done. */
export default function PreviewSubPageMaintenance() {
  if (!isDesignPreviewEnabled()) notFound();
  const d = SAMPLE_SUB_PAGE_MAINTENANCE;
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" maintenanceActions={{ answer: previewNoop, finish: previewNoop }} />
    </>
  );
}
