import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { sampleSubPageCredit } from "../../sample-subs";

/** His page with his credit note expected (piece 5ج-2); `?recorded=1` = once we recorded it. */
export default async function PreviewSubPageCredit({ searchParams }: { searchParams: Promise<{ recorded?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const d = sampleSubPageCredit((await searchParams).recorded === "1");
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
