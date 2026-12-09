import { PricingView } from "@/components/pricing/pricing-view";
import { SERVICE_KINDS } from "@/lib/pricing";
import { linesToCatalogue } from "@/lib/catalogue/product-lines";
import { SAMPLE_ENGINE_DATA, SAMPLE_LINES } from "../../../sample-engine";
import type { CatalogueProduct } from "@/lib/engine/catalogue";

// studs / tracks in two widths (50 and 75 mm): the metal step then asks for the profile width
const profile = (role: "stud" | "track", mm: number, price: number): CatalogueProduct => ({
  id: `${role}-${mm}`, lineId: `line-${role}-${mm}`, role, brand: null, name: `${role === "stud" ? "ستد" : "مسار"} ${mm} مم 3م`, unit: "bar",
  refPackSize: 3, coveragePerPack: null, surfaceFactor: 1, lengthM: 3, contentsPerPack: null, areaM2: null, colourSpecific: false, wastePercent: null,
  packs: [{ size: 3, price }], specs: { widthMm: mm },
});
const STUDS = [profile("stud", 50, 14), profile("stud", 75, 19), profile("track", 50, 11), profile("track", 75, 15)];

const SAMPLE_CTX = {
  catalogue: { ...SAMPLE_ENGINE_DATA, products: [...linesToCatalogue(SAMPLE_LINES), ...STUDS] },
  external: [
    { id: "00000000-0000-4000-8000-000000000001", name: "مقاول أبو فهد", service: "exterior" as const, basis: "external_per_unit" as const, rate: 5 },
    { id: "00000000-0000-4000-8000-000000000002", name: "مؤسسة الإتقان", service: "gypsum" as const, basis: "external_per_unit" as const, rate: 11 },
  ],
  crew: [
    { id: "00000000-0000-4000-8000-000000000011", name: "محمد رفيق", job: "دهّان", perDay: 162 },
    { id: "00000000-0000-4000-8000-000000000012", name: "أنور حسين", job: "دهّان", perDay: 148 },
    { id: "00000000-0000-4000-8000-000000000013", name: "سالم عبدالله", job: "فني جبس", perDay: 175 },
  ],
  vatPercent: 0,
};

// a material added to the exterior template from a purchase («أضفها لقالب الخدمة»)
const EXTRA = SAMPLE_CTX.catalogue.products.find((p) => p.role === "masking_tape") ?? SAMPLE_CTX.catalogue.products[0];

export default async function P({ searchParams }: { searchParams: Promise<{ service?: string }> }) {
  const { service } = await searchParams;
  return <PricingView ctx={SAMPLE_CTX} templates={{ exterior: { extras: [{ productId: EXTRA.id, perM2: 0.05 }] } }} canManage canSeeCrewCost initialKind={SERVICE_KINDS.find((k) => k === service)} />;
}
