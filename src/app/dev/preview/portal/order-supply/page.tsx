import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SUPPLY_STATES, supplyPortal, type SupplyState } from "../../sample-supply";

/** The client page of a supply-only order: the items coming, delivered (sign or remark), received. ?state= */
export default async function P({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { state } = await searchParams;
  const s: SupplyState = SUPPLY_STATES.includes(state as SupplyState) ? (state as SupplyState) : "delivered";
  const data = supplyPortal(s);
  return (
    <>
      <BrandStyle primary={data.org.brand.primary} accent={data.org.brand.accent} />
      <PortalView data={data} logoUrl={SAMPLE_LOGO} number="C-2026-013" token="preview" />
    </>
  );
}
