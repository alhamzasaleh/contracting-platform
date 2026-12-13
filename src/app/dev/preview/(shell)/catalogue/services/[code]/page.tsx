import { ServiceDetailView } from "@/components/catalogue/service-detail-view";
import { SERVICE_KIND_OF, templateMaterials } from "@/lib/pricing";
import { SAMPLE_MATERIALS, SAMPLE_RECIPE, SAMPLE_SERVICES, SAMPLE_SPECS, SAMPLE_STAGES } from "../../../../sample-catalogue";
import { SAMPLE_ITEMS_SERVICE, SAMPLE_SERVICE_ITEMS } from "../../../../sample-items";
import { SAMPLE_ENGINE_DATA } from "../../../../sample-engine";
import { previewApplyServiceItems, previewNoop, previewReadServiceItems } from "../../../../preview-actions";

export default async function P({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ read?: string }> }) {
  const { code } = await params;
  const { read } = await searchParams;
  // a service priced by items (cameras): its items instead of materials
  const items = decodeURIComponent(code) === SAMPLE_ITEMS_SERVICE.code;
  const service = items
    ? { ...SAMPLE_SERVICES[0], id: SAMPLE_ITEMS_SERVICE.id, code: SAMPLE_ITEMS_SERVICE.code, name_ar: SAMPLE_ITEMS_SERVICE.name, name_en: SAMPLE_ITEMS_SERVICE.nameEn, unit: "lump" as const, pricing: "items" as const, subcontractor_id: "sub1", order_days: 3, warranty_months: 12, recipeLines: 0 }
    : (SAMPLE_SERVICES.find((s) => s.code === decodeURIComponent(code)) ?? SAMPLE_SERVICES[0]);
  const kind = items ? undefined : SERVICE_KIND_OF[service.code];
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
      template={items ? null : template}
      items={items ? SAMPLE_SERVICE_ITEMS : null}
      subcontractors={[{ id: "sub1", name: "عدسة رؤيا الأمنية" }]}
      defaultWastePercent={5}
      canManage
      canSeeCosts
      basePath="/dev/preview"
      openRead={read === "1"}
      actions={items ? { saveService: previewNoop, saveStage: previewNoop, moveStage: previewNoop, deleteStage: previewNoop, saveSpec: previewNoop, deleteSpec: previewNoop, saveRecipeLine: previewNoop, deleteRecipeLine: previewNoop, saveServiceItem: previewNoop, deleteServiceItem: previewNoop, readServiceItems: previewReadServiceItems, applyServiceItems: previewApplyServiceItems } : undefined}
    />
  );
}
