import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubStatementDocument } from "@/components/subcontractors/documents";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../../sample";
import { SAMPLE_LOGO } from "../../../../sample-logo";
import { SAMPLE_SUB_STATEMENT, SAMPLE_SUB_STATEMENT_BACKCHARGE, SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX, SAMPLE_SUB_STATEMENT_BEFORE_REG, SAMPLE_SUB_STATEMENT_CREDIT, SAMPLE_SUB_STATEMENT_REFUND, SAMPLE_SUB_STATEMENT_VAT } from "../../../../sample-subs";

/** A subcontractor statement with sample data (same page as /print/subcontractors/<SC>/statement). */
export default async function PreviewSubStatement({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ credit?: string; tax?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  // SC-2026-014 = a VAT-registered subcontractor, SC-2026-005 = registered after part of his work (piece 2d);
  // SC-2026-009 = repair costs taken off him (piece 4هـ-2); SC-2026-010 = money he gave back (piece 5ج-1);
  // `?credit=1` = his credit note recorded (piece 5ج-2); `?tax=1` = SC-2026-009 VAT-registered, our invoices (4هـ-3); any other number the first sample
  const sp = await searchParams;
  const data = sp.credit === "1" ? SAMPLE_SUB_STATEMENT_CREDIT : sp.tax === "1" ? SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX : [SAMPLE_SUB_STATEMENT_VAT, SAMPLE_SUB_STATEMENT_BEFORE_REG, SAMPLE_SUB_STATEMENT_BACKCHARGE, SAMPLE_SUB_STATEMENT_REFUND].find((d) => d.sub.number === decodeURIComponent(number)) ?? SAMPLE_SUB_STATEMENT;
  return (
    <main className="min-h-dvh bg-background py-6">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <SubStatementDocument org={{ name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113", city: "الرياض", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
