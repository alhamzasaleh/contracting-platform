import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL_WORK } from "../../sample-projects";
import { previewNoop, previewReadTransfer } from "../../preview-actions";

/** A project in progress on a view-only link (the client's engineer): stages, sheets and payments to read, nothing to answer. */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  const data = { ...SAMPLE_PORTAL_WORK, shared: true, projects: [] };
  return (
    <>
      <BrandStyle primary={data.org.brand.primary} accent={data.org.brand.accent} />
      <PortalView data={data} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" onAnswerMeasurement={previewNoop} transfer={{ read: previewReadTransfer, send: previewNoop }} />
    </>
  );
}
