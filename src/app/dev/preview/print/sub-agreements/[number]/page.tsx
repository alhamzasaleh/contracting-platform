import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubAgreementDocument } from "@/components/subcontractors/agreement-document";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_AGREEMENT_CAMERAS, SAMPLE_AGREEMENT_GYPSUM, SAMPLE_AGREEMENT_PAINT, SAMPLE_AGREEMENT_SIGNATURE } from "../../../sample-sub-agreement";

/**
 * A subcontractor's agreement with sample data (same page as /print/sub-agreements/<SA>):
 * SA-2026-001 signed (gypsum per m²), SA-2026-002 a draft never sent (paint, no warranty),
 * SA-2026-003 waiting for his signature (cameras, by the order's stages); any other number opens the first.
 */
export default async function PreviewSubAgreement({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const n = decodeURIComponent(number);
  const doc =
    n === "SA-2026-002"
      ? { terms: SAMPLE_AGREEMENT_PAINT, version: null }
      : n === "SA-2026-003"
        ? { terms: SAMPLE_AGREEMENT_CAMERAS, version: { version: 1, status: "sent" as const, sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, signature: null, id_number: null } }
        : { terms: SAMPLE_AGREEMENT_GYPSUM, version: { version: 1, status: "signed" as const, sent_at: "2026-11-19T09:00:00Z", signed_at: "2026-11-19T17:40:00Z", signed_name: "خالد سعد القحطاني", signature: SAMPLE_AGREEMENT_SIGNATURE, id_number: "1023456789" } };
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <SubAgreementDocument terms={doc.terms} version={doc.version} logoUrl={SAMPLE_LOGO} />
    </main>
  );
}
