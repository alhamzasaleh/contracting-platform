import { ProductLinesView } from "@/components/catalogue/product-lines-view";
import { can, getSession } from "@/lib/auth/session";
import { loadPricingSettings } from "@/lib/data/catalogue";
import { loadProductLines } from "@/lib/data/engine";
import { addBrandToLine, addPackPrice, addProductPack, deleteProductPack, readDatasheetAi, saveLine, seedPricingEngine, updateBrandRow } from "../engine-actions";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ stale?: string }> }) {
  const session = await getSession();
  const [{ lines, unlinked, brands, suppliers }, sp, settings] = await Promise.all([loadProductLines(session), searchParams, loadPricingSettings(session)]);
  const stale = sp.stale === "1" && can(session, "costs.view") ? { days: settings?.price_stale_days ?? 90 } : null;
  return (
    <ProductLinesView
      lines={lines}
      unlinked={unlinked}
      brands={brands}
      suppliers={suppliers}
      canManage={can(session, "catalogue.manage")}
      canSeeCosts={can(session, "costs.view")}
      canDelete={can(session, "catalogue.delete")}
      stale={stale}
      actions={{
        seed: seedPricingEngine,
        saveLine,
        addBrand: addBrandToLine,
        updateBrand: updateBrandRow,
        addPack: addProductPack,
        deletePack: deleteProductPack,
        addPrice: addPackPrice,
        readDatasheet: readDatasheetAi,
      }}
    />
  );
}
