import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubStatementDocument } from "@/components/subcontractors/documents";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../../sample";
import { SAMPLE_LOGO } from "../../../../sample-logo";
import { SAMPLE_SUB_STATEMENT, SAMPLE_SUB_STATEMENT_VAT } from "../../../../sample-subs";

/** A subcontractor statement with sample data (same page as /print/subcontractors/<SC>/statement). */
export default async function PreviewSubStatement({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  // SC-2026-010 = a VAT-registered subcontractor (piece 2d); any other number the first sample
  const data = decodeURIComponent(number) === SAMPLE_SUB_STATEMENT_VAT.sub.number ? SAMPLE_SUB_STATEMENT_VAT : SAMPLE_SUB_STATEMENT;
  return (
    <main className="min-h-dvh bg-background py-6">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <SubStatementDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
