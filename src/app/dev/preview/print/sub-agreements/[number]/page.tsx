import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubAgreementDocument } from "@/components/subcontractors/agreement-document";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_AGREEMENT_CAMERAS, SAMPLE_AGREEMENT_CAMERAS_SIGNED, SAMPLE_AGREEMENT_GYPSUM, SAMPLE_AGREEMENT_ORDER_VAT, SAMPLE_AGREEMENT_PAINT, SAMPLE_AGREEMENT_PER_M2_VAT, SAMPLE_AGREEMENT_SIGNATURE } from "../../../sample-sub-agreement";

/**
 * A subcontractor's agreement with sample data (same page as /print/sub-agreements/<SA>), the same story as
 * the staff card and his page: SA-2026-001 waiting for his signature (gypsum per m²), SA-2026-002 a draft
 * never sent (paint, no warranty), SA-2026-003 signed (cameras, by the order's stages; `?draft=1` = its terms
 * after staff moved the end), SA-2026-004 an order priced with his VAT, SA-2026-005 per m² before VAT; any other number opens the first.
 */
export default async function PreviewSubAgreement({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ draft?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const [{ number }, sp] = await Promise.all([params, searchParams]);
  // «اقرأ قبل الإرسال» after an edit: the live terms as they would go now
  const draft = sp.draft === "1";
  const n = decodeURIComponent(number);
  const waiting = (sent_at: string) => ({ version: 1, status: "sent" as const, sent_at, signed_at: null, signed_name: null, signature: null, id_number: null });
  const doc =
    n === "SA-2026-002"
      ? { terms: SAMPLE_AGREEMENT_PAINT, version: null }
      : n === "SA-2026-003"
        ? { terms: draft ? SAMPLE_AGREEMENT_CAMERAS : SAMPLE_AGREEMENT_CAMERAS_SIGNED, version: draft ? null : { version: 1, status: "signed" as const, sent_at: "2026-12-11T10:00:00Z", signed_at: "2026-12-11T18:30:00Z", signed_name: "فهد العتيبي", signature: SAMPLE_AGREEMENT_SIGNATURE, id_number: null } }
        : n === "SA-2026-004"
          ? { terms: SAMPLE_AGREEMENT_ORDER_VAT, version: waiting("2026-12-16T09:00:00Z") }
          : n === "SA-2026-005"
            ? { terms: SAMPLE_AGREEMENT_PER_M2_VAT, version: waiting("2026-12-16T10:00:00Z") }
            : { terms: SAMPLE_AGREEMENT_GYPSUM, version: waiting("2026-12-15T10:00:00Z") };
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
