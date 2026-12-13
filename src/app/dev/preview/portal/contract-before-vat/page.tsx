import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL } from "../../sample-contracts";

/** A contract sent before the company registered for VAT (Dec 2026): «being updated», nothing to sign, no old figures. */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  const data = { ...SAMPLE_PORTAL, before_vat: true };
  return (
    <>
      <BrandStyle primary={data.org.brand.primary} accent={data.org.brand.accent} />
      <PortalView data={data} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" />
    </>
  );
}
