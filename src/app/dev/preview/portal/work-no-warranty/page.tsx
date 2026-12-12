import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import type { PortalData } from "@/lib/portal";
import { SAMPLE_PORTAL_HANDED } from "../../sample-projects";
import { previewNoop, previewReadTransfer } from "../../preview-actions";

/** The handed-over project with no warranty (0 months): nothing about a warranty or maintenance is shown. */
const DATA: PortalData = {
  ...SAMPLE_PORTAL_HANDED,
  expires_at: "2027-03-10T21:00:00Z", // handover + 90 days (no warranty)
  contract: { ...SAMPLE_PORTAL_HANDED.contract, warranty_months: 0 },
  warranty: { handover_at: SAMPLE_PORTAL_HANDED.warranty?.handover_at ?? null, warranty_end: null, active: false, requests: [] },
};

export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={DATA.org.brand.primary} accent={DATA.org.brand.accent} />
      <PortalView data={DATA} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" onAnswerMeasurement={previewNoop} transfer={{ read: previewReadTransfer, send: previewNoop }} />
    </>
  );
}
