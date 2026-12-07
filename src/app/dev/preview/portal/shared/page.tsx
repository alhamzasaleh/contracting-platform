import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL } from "../../sample-contracts";

/** A link to this project only, sent to someone other than the client: view only. */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  const data = { ...SAMPLE_PORTAL, shared: true, projects: [] };
  return (
    <>
      <BrandStyle primary={SAMPLE_PORTAL.org.brand.primary} accent={SAMPLE_PORTAL.org.brand.accent} />
      <PortalView data={data} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" />
    </>
  );
}
