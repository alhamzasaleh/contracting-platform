import { BrandStyle } from "@/components/brand-style";
import { HandoverCertificate } from "@/components/projects/handover-certificate";
import { PrintButton } from "@/components/quotes/print-button";
import { requirePermission } from "@/lib/auth/session";
import { loadCertificate } from "@/lib/data/projects";
import { orgLogoUrl } from "@/lib/org";

/** Print-ready final handover certificate (Share → Print → Save as PDF). */
export default async function PrintHandoverPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("projects.view");
  const [c, logoUrl] = await Promise.all([loadCertificate(session, decodeURIComponent(number)), orgLogoUrl(session.organization)]);
  const o = session.organization;
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={`/api/pdf/handover/${encodeURIComponent(c.contract.number)}`} />
      </div>
      <HandoverCertificate
        data={{
          org: { name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, logoUrl },
          client: { name: c.client?.name ?? "—", id_number: c.client?.id_number ?? null },
          contract: { number: c.contract.number, service: c.contract.service, warranty_months: c.contract.warranty_months, title: c.contract.title ?? null, accepted_at: c.contract.accepted_at },
          final: { confirmed_at: c.final.confirmed_at!, confirmed_name: c.final.confirmed_name, signature: c.final.confirmed_signature, sent_at: c.final.sent_at },
          supply: c.supply,
        }}
      />
    </main>
  );
}
