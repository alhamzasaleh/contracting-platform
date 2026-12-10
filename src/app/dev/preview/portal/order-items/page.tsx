import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ITEMS_ORDER } from "../../sample-items";

/** The client page after accepting an items quote: the order, payments, no contract step. */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_ITEMS_ORDER.org.brand.primary} accent={SAMPLE_ITEMS_ORDER.org.brand.accent} />
      <PortalView data={SAMPLE_ITEMS_ORDER} logoUrl={SAMPLE_LOGO} number="C-2026-012" token="preview" />
    </>
  );
}
