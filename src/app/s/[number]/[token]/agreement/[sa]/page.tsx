import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubAgreementPortalView } from "@/components/subcontractors/agreement-portal";
import { loadSubPortalAgreement } from "@/lib/sub-portal";
import { signSubAgreementPortal } from "@/app/s/actions";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** The subcontractor's page → his agreement to read and sign (piece 5ب; same token checks and rate limit as the page). */
export default async function SubAgreementPage({ params }: { params: Promise<{ number: string; token: string; sa: string }> }) {
  const { number, token, sa } = await params;
  const n = decodeURIComponent(number);
  const a = decodeURIComponent(sa);
  const { doc, logoUrl, brand } = await loadSubPortalAgreement(n, token, a);
  if (!doc || !brand) notFound();
  return (
    <div className="min-h-dvh bg-background print:bg-white">
      <BrandStyle primary={brand.primary} accent={brand.accent} />
      <SubAgreementPortalView number={n} token={token} agreement={a} doc={doc} logoUrl={logoUrl} action={signSubAgreementPortal} />
    </div>
  );
}
