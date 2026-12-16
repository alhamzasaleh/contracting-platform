import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubReceiptDocument } from "@/components/subcontractors/documents";
import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth/session";
import { loadSubReceiptDoc } from "@/lib/data/subcontractors";
import { orgLogoUrl } from "@/lib/org";

/** A receipt voucher from a subcontractor (SR-, piece 5ج-1) — finance.view and purchases.view, as his payment vouchers. */
export default async function PrintSubReceiptPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("finance.view");
  if (!can(session, "purchases.view")) notFound();
  const o = session.organization;
  const n = decodeURIComponent(number);
  const [doc, logoUrl] = await Promise.all([loadSubReceiptDoc(session, n), orgLogoUrl(o)]);
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/sub-receipts/${encodeURIComponent(n)}`} />
      </div>
      <SubReceiptDocument
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, logoUrl }}
        data={doc}
      />
    </main>
  );
}
