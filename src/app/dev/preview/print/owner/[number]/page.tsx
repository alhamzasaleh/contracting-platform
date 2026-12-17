import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { OwnerVoucherDocument } from "@/components/finance/owner-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_OWNER } from "../../../sample-owner";

/** The owner's voucher (same page as /print/owner/<OD>): OD-2026-001 drawing out, OD-2026-004 repaid in, OD-2026-009 cancelled. */
export default async function PreviewOwnerVoucher({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const base = SAMPLE_OWNER.moves.find((m) => m.number === number) ?? SAMPLE_OWNER.moves[0];
  const data = number === "OD-2026-009"
    ? { ...SAMPLE_OWNER.moves[4], number, status: "cancelled" as const, cancel_reason: "انسجّل مرتين", cancelled_on: "2026-12-16" }
    : { ...base, cancelled_on: null };
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <OwnerVoucherDocument org={{ name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113", city: "الرياض", signatory_name: "صالح", signatory_title: "المالك", logoUrl: SAMPLE_LOGO }} data={data} />
    </main>
  );
}
