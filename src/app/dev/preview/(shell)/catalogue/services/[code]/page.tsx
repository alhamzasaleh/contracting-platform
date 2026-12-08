import { ServiceDetailView } from "@/components/catalogue/service-detail-view";
import { SERVICE_KIND_OF, templateMaterials } from "@/lib/pricing";
import { SAMPLE_MATERIALS, SAMPLE_RECIPE, SAMPLE_SERVICES, SAMPLE_SPECS, SAMPLE_STAGES } from "../../../../sample-catalogue";
import { SAMPLE_ENGINE_DATA } from "../../../../sample-engine";

export default async function P({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const service = SAMPLE_SERVICES.find((s) => s.code === decodeURIComponent(code)) ?? SAMPLE_SERVICES[0];
  const kind = SERVICE_KIND_OF[service.code];
  // priced services show their pricing template's materials (interior: a saved one; others: defaults)
  const template = kind
    ? { kind, saved: kind === "interior", rows: templateMaterials(kind, SAMPLE_ENGINE_DATA, kind === "interior" ? { steps: { decorative: { lineId: null, brand: null, coats: {}, on: false } } } : null) }
    : null;
  return (
    <ServiceDetailView
      service={service}
      stages={SAMPLE_STAGES}
      specs={SAMPLE_SPECS}
      recipe={SAMPLE_RECIPE}
      materials={SAMPLE_MATERIALS.map((m) => ({ id: m.id, name_ar: m.name_ar, unit: m.unit, brand: m.brand, coverage_per_unit: m.coverage_per_unit }))}
      template={template}
      defaultWastePercent={5}
      canManage
      canSeeCosts
      basePath="/dev/preview"
    />
  );
}
