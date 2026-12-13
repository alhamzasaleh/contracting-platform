import { SuppliersView } from "@/components/catalogue/suppliers-view";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_SUPPLIERS } from "../../../../sample-catalogue";
import { SAMPLE_ITEMS_SUPPLIER_QUOTE, SAMPLE_NEW_SUPPLIER_QUOTE, SAMPLE_QUOTE_PACKS } from "../../../../sample-supplier-prices";

/**
 * «قراءة عرض سعر» with a camera subcontractor's quote: the notice sending it to the service's items.
 * `?mixed=1`: a materials quote with a few device lines — the materials are reviewed, the notice above.
 */
export default async function P({ searchParams }: { searchParams: Promise<{ mixed?: string }> }) {
  const { mixed } = await searchParams;
  const sample = mixed === "1" ? { ...SAMPLE_NEW_SUPPLIER_QUOTE, serviceItems: { verdict: "mixed" as const, services: SAMPLE_ITEMS_SUPPLIER_QUOTE.serviceItems!.services, lines: ["Hikvision DS-2CD2087G2-LU 8MP", "NVR DS-7608NXI-K1"] } } : SAMPLE_ITEMS_SUPPLIER_QUOTE;
  return (
    <SuppliersView
      suppliers={SAMPLE_SUPPLIERS.map((s, i) => ({ ...s, number: `SU-2026-00${i + 1}` }))}
      canManage
      canSeeCosts
      base="/dev/preview"
      quote={{ packs: SAMPLE_QUOTE_PACKS, apply: previewNoop, sample }}
    />
  );
}
