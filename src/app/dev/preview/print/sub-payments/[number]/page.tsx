import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubVoucherDocument } from "@/components/subcontractors/documents";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_SUBS, SAMPLE_SUB_VOUCHER, SAMPLE_SUB_VOUCHER_HEAVY, SAMPLE_SUB_VOUCHER_PART, SAMPLE_SUB_VOUCHER_VAT } from "../../../sample-subs";

/** A subcontractor payment voucher with sample data (same page as /print/sub-payments/<SP>). */
export default async function PreviewSubVoucher({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  // SP-2026-002 = a registered subcontractor's voucher with his VAT; SP-2026-006 = that one cancelled; SP-2026-003 = the voucher the owner cancelled in the sample (stamped «ملغى» with its reason)
  const v = SAMPLE_SUBS.agreements[0].voids?.find((x) => x.number === number);
  const data = v
    ? { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, number: v.number, reference: null, earned_then: null, paid_before: null, cancelled: { on: v.cancelled_at, reason: v.reason } } }
    : number === SAMPLE_SUB_VOUCHER_VAT.voucher.number
    ? SAMPLE_SUB_VOUCHER_VAT
    : number === SAMPLE_SUB_VOUCHER_HEAVY.voucher.number
    ? SAMPLE_SUB_VOUCHER_HEAVY
    : number === SAMPLE_SUB_VOUCHER_PART.voucher.number
    ? SAMPLE_SUB_VOUCHER_PART
    : number === "SP-2026-006"
    ? // the same voucher cancelled: no VAT lines on a void copy
      { ...SAMPLE_SUB_VOUCHER_VAT, voucher: { ...SAMPLE_SUB_VOUCHER_VAT.voucher, number, earned_then: null, paid_before: null, cancelled: { on: "2026-12-13", reason: "حوالة مكررة" } } }
    : SAMPLE_SUB_VOUCHER;
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <SubVoucherDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", signatory_name: "صالح", signatory_title: "المدير", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
