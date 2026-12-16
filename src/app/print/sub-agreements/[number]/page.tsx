import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { SubAgreementDocument } from "@/components/subcontractors/agreement-document";
import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth/session";
import { loadSubAgreementDoc } from "@/lib/data/sub-agreement";
import { orgLogoUrl } from "@/lib/org";

/** A subcontractor's agreement (SA-, piece 5ب): purchases.view + costs.view (its price), within the viewer's projects. */
export default async function PrintSubAgreementPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ v?: string; draft?: string }> }) {
  const [{ number }, { v, draft }] = await Promise.all([params, searchParams]);
  const session = await requirePermission("purchases.view");
  if (!can(session, "costs.view")) notFound();
  const o = session.organization;
  const n = decodeURIComponent(number);
  const version = v && /^\d{1,4}$/.test(v) ? Number(v) : null;
  const [doc, logoUrl] = await Promise.all([loadSubAgreementDoc(session, n, version, draft === "1"), orgLogoUrl(o)]);
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={o.brand.primary} accent={o.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton pdfHref={version == null && draft !== "1" ? `/api/pdf/sub-agreements/${encodeURIComponent(n)}` : undefined} />
      </div>
      <SubAgreementDocument terms={doc.terms} version={doc.version} logoUrl={logoUrl} />
    </main>
  );
}
