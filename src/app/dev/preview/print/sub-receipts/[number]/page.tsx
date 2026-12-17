import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubReceiptDocument } from "@/components/subcontractors/documents";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_SUB_RECEIPT, SAMPLE_SUB_RECEIPT_REFUND } from "../../../sample-subs";

/** A receipt voucher for money a subcontractor gave back (same page as /print/sub-receipts/<SR>); SR-2026-002 = cancelled, SR-2026-003 = SC-2026-014's refund (piece 5ج-2). */
export default async function PreviewSubReceipt({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const data = number === "SR-2026-002"
    ? { ...SAMPLE_SUB_RECEIPT, receipt: { ...SAMPLE_SUB_RECEIPT.receipt, number, cancelled: { on: "2026-12-11", reason: "سُجّل مرتين" } } }
    : number === "SR-2026-003" ? SAMPLE_SUB_RECEIPT_REFUND : SAMPLE_SUB_RECEIPT;
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <SubReceiptDocument org={{ name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113", city: "الرياض", signatory_name: "صالح", signatory_title: "المدير", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
