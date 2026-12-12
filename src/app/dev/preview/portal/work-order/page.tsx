import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL_WORK } from "../../sample-projects";
import { previewNoop, previewReadTransfer } from "../../preview-actions";

/** Two stages with the client: he confirms them in order — the later one says «أكّد استلام … أولاً» (owner, Dec 2026). */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  const ex = SAMPLE_PORTAL_WORK.execution!;
  const data = {
    ...SAMPLE_PORTAL_WORK,
    execution: {
      ...ex,
      stages: ex.stages.map((s) => (s.seq === 3 ? { ...s, status: "awaiting_client" as const, progress: 100, sent_at: "2026-12-12T09:00:00Z", deemed_at: "2026-12-14T09:00:00Z", confirmed_at: null, confirmed_name: null } : s)),
    },
  };
  return (
    <>
      <BrandStyle primary={data.org.brand.primary} accent={data.org.brand.accent} />
      <PortalView data={data} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" onAnswerMeasurement={previewNoop} transfer={{ read: previewReadTransfer, send: previewNoop }} />
    </>
  );
}
