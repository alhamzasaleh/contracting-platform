import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { CustodyVoucherDocument, type CustodyVoucherDoc } from "@/components/finance/custody-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";

/*
 * Custody vouchers (same page as /print/custody/<CU>) — the petty-cash page's story: CU-2026-001 Ahmed's 1,000 from
 * the bank, CU-2026-002 Saad's 500 from the box, CU-2026-003 cancelled, CU-2026-004 Saad reimbursed 200 of a 500
 * top-up, CU-2026-005 a return of 175 to the box.
 */
const AHMED = "أحمد سالم · مشرف";
const SAAD = "سعد الحربي · فني";
const SAMPLES: Record<string, CustodyVoucherDoc> = {
  "CU-2026-001": { number: "CU-2026-001", kind: "topup", entry_date: "2026-11-20", amount: 1000, description: "تعبئة أسبوعية", cash_side: "bank", balance_before: 0, holder: AHMED, cancelled: null },
  "CU-2026-002": { number: "CU-2026-002", kind: "topup", entry_date: "2026-11-23", amount: 500, description: "تعبئة", cash_side: "cash", balance_before: 0, holder: SAAD, cancelled: null },
  "CU-2026-003": { number: "CU-2026-003", kind: "topup", entry_date: "2026-11-22", amount: 300, description: "تعبئة", cash_side: "cash", balance_before: 0, holder: SAAD, cancelled: { on: "2026-11-23", reason: "انسجّلت مرتين" } },
  "CU-2026-004": { number: "CU-2026-004", kind: "topup", entry_date: "2026-11-25", amount: 500, description: "تعويض مصروف من جيبه", cash_side: "cash", balance_before: -200, holder: SAAD, cancelled: null },
  "CU-2026-005": { number: "CU-2026-005", kind: "return", entry_date: "2026-12-01", amount: 1234.5, description: "استرجاع نقد", cash_side: "cash", balance_before: 1500, holder: AHMED, cancelled: null },
};

export default async function PreviewCustodyVoucher({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const data = SAMPLES[number] ?? SAMPLES["CU-2026-001"];
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <CustodyVoucherDocument org={{ name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113", city: "الرياض", signatory_name: "صالح", signatory_title: "المالك", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
