import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { CustodyVoucherDocument } from "@/components/finance/custody-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { getSession } from "@/lib/auth/session";
import { loadCustodyVoucher } from "@/lib/data/subcontractors";
import { orgLogoUrl } from "@/lib/org";

/** «سند صرف / استرداد عهدة» (CU-, cash sheet piece 3): read under RLS — finance, purchases with costs, or the holder; anyone else «not found». */
export default async function PrintCustodyVoucherPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await getSession();
  const o = session.organization;
  const n = decodeURIComponent(number);
  const [doc, logoUrl] = await Promise.all([loadCustodyVoucher(session, n), orgLogoUrl(o)]);
  if (!doc) notFound();
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/custody/${encodeURIComponent(n)}`} />
      </div>
      <CustodyVoucherDocument
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, logoUrl }}
        data={doc}
      />
    </main>
  );
}
