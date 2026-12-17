import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { OwnerVoucherDocument } from "@/components/finance/owner-voucher";
import { PrintButton } from "@/components/quotes/print-button";
import { getSession } from "@/lib/auth/session";
import { loadOwnerVoucher } from "@/lib/data/owner-account";
import { orgLogoUrl } from "@/lib/org";

/** The owner's voucher (OD-, piece 5د-2): the owner alone (the table's RLS says the same). */
export default async function PrintOwnerVoucherPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await getSession();
  if (session.role !== "owner") notFound();
  const o = session.organization;
  const n = decodeURIComponent(number);
  const [doc, logoUrl] = await Promise.all([loadOwnerVoucher(session, n), orgLogoUrl(o)]);
  if (!doc) notFound();
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/owner/${encodeURIComponent(n)}`} />
      </div>
      <OwnerVoucherDocument
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, logoUrl }}
        data={doc}
      />
    </main>
  );
}
