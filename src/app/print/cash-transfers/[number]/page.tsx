import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { CashTransferVoucherDocument } from "@/components/finance/cash-transfer-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { can, getSession } from "@/lib/auth/session";
import { loadCashTransferVoucher } from "@/lib/data/cash-transfers";
import { orgLogoUrl } from "@/lib/org";

/** «سند تحويل داخلي» (TR-, cash sheet piece 1): finance.view (the table's RLS says the same). */
export default async function PrintCashTransferPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await getSession();
  if (!can(session, "finance.view")) notFound();
  const o = session.organization;
  const n = decodeURIComponent(number);
  const [doc, logoUrl] = await Promise.all([loadCashTransferVoucher(session, n), orgLogoUrl(o)]);
  if (!doc) notFound();
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/cash-transfers/${encodeURIComponent(n)}`} />
      </div>
      <CashTransferVoucherDocument
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, logoUrl }}
        data={doc}
      />
    </main>
  );
}
