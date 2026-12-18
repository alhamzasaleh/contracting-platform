import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { CashTransferVoucherDocument } from "@/components/finance/cash-transfer-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_CASH_MORE } from "../../../sample-cash";
import { SAMPLE_LOGO } from "../../../sample-logo";

/** The internal transfer voucher (same page as /print/cash-transfers/<TR>): TR-2026-001 drawn to the box, TR-2026-002 deposited, TR-2026-003 cancelled. */
export default async function PreviewCashTransferVoucher({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const x = SAMPLE_CASH_MORE.transfers.find((m) => m.number === number) ?? SAMPLE_CASH_MORE.transfers[2];
  const data = { ...x, cancelled_on: x.status === "cancelled" ? "2026-12-17" : null, bank: { bank_name: "مصرف الراجحي", account_name: "مؤسسة لاست كوت", iban: "SA0380000000608010167519" } };
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <CashTransferVoucherDocument org={{ name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113", city: "الرياض", signatory_name: "صالح", signatory_title: "المالك", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
