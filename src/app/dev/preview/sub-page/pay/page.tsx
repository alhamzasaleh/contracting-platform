import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { samplePayPage } from "../../sample-subs";

/** His page with the next payday and money late from before (piece 4و); ?day=thu = the payday itself. */
export default async function PreviewSubPagePay({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { day } = await searchParams;
  const d = samplePayPage(day === "thu" ? "2026-12-17" : "2026-12-16");
  return (
    <>
      <BrandStyle primary={d.org.brand.primary} accent={d.org.brand.accent} />
      <SubPortalView data={d} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
