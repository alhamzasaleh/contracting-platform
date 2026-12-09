import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { AddendumDocument, type AddendumDoc } from "@/components/contracts/addendum-document";
import { PrintButton } from "@/components/quotes/print-button";
import { loadPortal } from "@/lib/portal";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Client page → one additional-works addendum (same token checks and rate limit as the page itself). */
export default async function PortalAddendumPage({ params }: { params: Promise<{ number: string; token: string; ad: string }> }) {
  const { number, token, ad } = await params;
  const n = decodeURIComponent(number);
  const adNumber = decodeURIComponent(ad);
  if (!/^AD-\d{4}-\d{3,6}$/.test(adNumber)) notFound();
  const { data, logoUrl } = await loadPortal(n, token);
  if (!data) notFound();
  const { data: raw, error } = await createAdminClient().rpc("portal_addendum_doc", { p_number: n, p_token: token, p_addendum: adNumber });
  // a failed read is the error page (try again), never «not found»; the code only — never the token
  if (error) throw new Error(`portal_addendum_doc failed: ${error.code}`);
  const a = raw as unknown as AddendumDoc["addendum"] | null;
  if (!a) notFound();
  const o = data.org;
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/p/${encodeURIComponent(n)}/${token}/pdf/${encodeURIComponent(adNumber)}`} />
      </div>
      <AddendumDocument
        data={{
          // the account it was sent with (none when the company had none then)
          org: { name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, ...(data.docBanks?.addenda[adNumber] ?? { bank_name: null, bank_account_name: null, bank_iban: null }), logoUrl },
          client: { name: data.client.name },
          contract: { number: data.contract.number, title: data.project ?? null },
          addendum: { ...a, amount: Number(a.amount), vat_percent: Number(a.vat_percent), vat: Number(a.vat), total: Number(a.total) },
        }}
      />
    </main>
  );
}
