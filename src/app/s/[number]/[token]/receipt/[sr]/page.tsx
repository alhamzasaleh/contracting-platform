import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubReceiptDocument } from "@/components/subcontractors/documents";
import { loadSubPortalReceipt } from "@/lib/sub-portal";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** The subcontractor's page → a receipt for money he gave back (piece 5ج-1; same token checks and rate limit as the page). */
export default async function SubReceiptPage({ params }: { params: Promise<{ number: string; token: string; sr: string }> }) {
  const { number, token, sr } = await params;
  const n = decodeURIComponent(number);
  const r = decodeURIComponent(sr);
  const { doc, org, brand } = await loadSubPortalReceipt(n, token, r);
  if (!doc || !org || !brand) notFound();
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={brand.primary} accent={brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/s/${encodeURIComponent(n)}/${token}/pdf/${encodeURIComponent(r)}`} />
      </div>
      <SubReceiptDocument org={org} data={doc} />
    </main>
  );
}
