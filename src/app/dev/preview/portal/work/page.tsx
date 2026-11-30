import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL_WORK } from "../../sample-projects";
import { previewNoop, previewReadTransfer } from "../../preview-actions";

export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_PORTAL_WORK.org.brand.primary} accent={SAMPLE_PORTAL_WORK.org.brand.accent} />
      <PortalView data={SAMPLE_PORTAL_WORK} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" onAnswerMeasurement={previewNoop} transfer={{ read: previewReadTransfer, send: previewNoop }} />
    </>
  );
}
