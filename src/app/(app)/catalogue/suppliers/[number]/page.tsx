import { SupplierDetailView } from "@/components/catalogue/supplier-detail-view";
import { getSession } from "@/lib/auth/session";
import { loadSupplierPage } from "@/lib/data/supplier-prices";
import { addPackPrice, applySupplierQuote, deleteSupplierAlias, readSupplierQuoteAi, setPreferredSupplier } from "../../engine-actions";

/** One supplier (SU-…): what he sells, his prices now and before (costs.view). */
export default async function SupplierPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await getSession();
  const data = await loadSupplierPage(session, decodeURIComponent(number));
  return <SupplierDetailView data={data} actions={{ addPrice: addPackPrice, setPreferred: setPreferredSupplier, readQuote: readSupplierQuoteAi, applyQuote: applySupplierQuote, deleteAlias: deleteSupplierAlias }} />;
}
