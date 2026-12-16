import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubAgreementPortalView } from "@/components/subcontractors/agreement-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { sampleAgreementPage } from "../../sample-sub-agreement";
import { SAMPLE_SUB_PAGE } from "../../sample-subs";

/** his agreement page with sample data (same view as /s/<SC>/<token>/agreement/<SA>); answering works on the page only */
export function AgreementPreview({ kind }: { kind: Parameters<typeof sampleAgreementPage>[0] }) {
  if (!isDesignPreviewEnabled()) notFound();
  const doc = sampleAgreementPage(kind);
  return (
    <div className="min-h-dvh bg-background">
      <BrandStyle primary={SAMPLE_SUB_PAGE.org.brand.primary} accent={SAMPLE_SUB_PAGE.org.brand.accent} />
      <SubAgreementPortalView number={doc.terms.sub.number} token="previewtoken0001" agreement={doc.terms.number} doc={doc} logoUrl={SAMPLE_LOGO} />
    </div>
  );
}
