import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { InvoiceDocument } from "@/components/finance/invoice-document";
import { PrintButton } from "@/components/quotes/print-button";
import { invoiceQr } from "@/lib/qr";
import { loadSubPortalInvoice } from "@/lib/sub-portal";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * The subcontractor's page → our tax invoice for a repair cost taken off him, or the credit note that cancelled it
 * (piece 4هـ-3; same token checks and rate limit as the page). He needs it to deduct its VAT on his side.
 */
export default async function SubInvoicePage({ params }: { params: Promise<{ number: string; token: string; doc: string }> }) {
  const { number, token, doc } = await params;
  const n = decodeURIComponent(number);
  const d = decodeURIComponent(doc);
  const { doc: inv, logoUrl, brand } = await loadSubPortalInvoice(n, token, d);
  if (!inv || !brand) notFound();
  const { credit, ...data } = inv;
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={brand.primary} accent={brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/s/${encodeURIComponent(n)}/${token}/pdf/${encodeURIComponent(d)}`} />
      </div>
      <InvoiceDocument data={data} logoUrl={logoUrl} qr={await invoiceQr(data)} credit={credit ?? undefined} />
    </main>
  );
}
