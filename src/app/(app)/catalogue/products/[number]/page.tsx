import { MaterialDetailView } from "@/components/catalogue/material-detail-view";
import { getSession } from "@/lib/auth/session";
import { loadMaterialPage } from "@/lib/data/supplier-prices";
import { addPackPrice, deleteBrandRow, deleteLine, deleteProductPack, setPreferredSupplier, updateBrandRow } from "../../engine-actions";

/** One material (MT-…): its brands, packs and every supplier's price. */
export default async function MaterialPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await getSession();
  const data = await loadMaterialPage(session, decodeURIComponent(number));
  return (
    <MaterialDetailView
      data={data}
      actions={{ addPrice: addPackPrice, setPreferred: setPreferredSupplier, deleteLine, deleteBrand: deleteBrandRow, deletePack: deleteProductPack, updateBrand: updateBrandRow }}
    />
  );
}
