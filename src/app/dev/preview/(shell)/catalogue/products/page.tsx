import { ProductLinesView } from "@/components/catalogue/product-lines-view";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_SUPPLIERS } from "../../../sample-catalogue";
import { SAMPLE_BRANDS, SAMPLE_LINES } from "../../../sample-engine";

export default async function P({ searchParams }: { searchParams: Promise<{ stale?: string }> }) {
  const { stale } = await searchParams;
  return <ProductLinesView
      stale={stale === "1" ? { days: 90, today: "2027-03-01" } : null}
      lines={SAMPLE_LINES.map((l, i) => ({ ...l, number: `MT-2026-${String(i + 1).padStart(3, "0")}` }))}
      base="/dev/preview"
      brands={SAMPLE_BRANDS}
      suppliers={SAMPLE_SUPPLIERS}
      canManage
      canSeeCosts
      canDelete
      actions={{ seed: previewNoop, saveLine: previewNoop, addBrand: previewNoop, updateBrand: previewNoop, addPack: previewNoop, deletePack: previewNoop, addPrice: previewNoop }}
      datasheetSample={{
        product_name: "Fenomastic My Home Smooth", brand: "Jotun", category: "finish_paint", unit: "L", coverage_m2_per_unit: 10,
        coverage_text: "10–12 م²/لتر للوجه", pack_sizes: [18, 3.6, 1], recommended_coats: 2, drying_time: "جاف باللمس ساعة، الوجه الثاني بعد ٤ ساعات",
        use: "interior", notes: ["يُخفّف بالماء ٥–١٠٪ للوجه الأول"], unclear: [], flags: [],
      }}
    />;
}
