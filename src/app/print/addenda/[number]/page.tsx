import { BrandStyle } from "@/components/brand-style";
import { AddendumDocument } from "@/components/contracts/addendum-document";
import { PrintButton } from "@/components/quotes/print-button";
import { requirePermission } from "@/lib/auth/session";
import { loadAddendumDoc } from "@/lib/data/addenda";
import { orgLogoUrl } from "@/lib/org";

/** Print-ready additional-works addendum (Share → Print → Save as PDF). */
export default async function PrintAddendumPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("quotes.view");
  const o = session.organization;
  const n = decodeURIComponent(number);
  const [doc, logoUrl] = await Promise.all([loadAddendumDoc(session, n), orgLogoUrl(o)]);
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/addenda/${encodeURIComponent(n)}`} />
      </div>
      <AddendumDocument data={{ ...doc, org: { name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, bank_name: o.bank_name, bank_account_name: o.bank_account_name, bank_iban: o.bank_iban, logoUrl } }} />
    </main>
  );
}
