import { MaterialDetailView } from "@/components/catalogue/material-detail-view";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_BOARD_PAGE, SAMPLE_MATERIAL_PAGE } from "../../../../sample-supplier-prices";

/** A material page: suppliers per pack, preferred, history (MT-2026-011 = a board with its specs). */
export default async function P({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const data = decodeURIComponent(number) === SAMPLE_BOARD_PAGE.line.number ? SAMPLE_BOARD_PAGE : SAMPLE_MATERIAL_PAGE;
  const a = { addPrice: previewNoop, setPreferred: previewNoop, deleteLine: previewNoop, deleteBrand: previewNoop, deletePack: previewNoop, updateBrand: previewNoop };
  return <MaterialDetailView data={data} actions={a} base="/dev/preview" />;
}
