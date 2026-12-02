import { SuppliersView } from "@/components/catalogue/suppliers-view";
import { aiConfigured } from "@/lib/ai/invoice";
import { can, getSession } from "@/lib/auth/session";
import { loadSuppliers } from "@/lib/data/catalogue";
import { loadQuotePacks } from "@/lib/data/supplier-prices";
import { saveSupplier } from "../actions";
import { applySupplierQuote, readSupplierQuoteAi } from "../engine-actions";

export default async function SuppliersPage() {
  const session = await getSession();
  // a quote from any supplier, on file or new (catalogue.manage + costs.view, as on his page)
  const canQuote = can(session, "catalogue.manage") && can(session, "costs.view") && aiConfigured();
  const [suppliers, packs] = await Promise.all([loadSuppliers(session), canQuote ? loadQuotePacks(session) : Promise.resolve(null)]);
  return (
    <SuppliersView
      suppliers={suppliers}
      canManage={can(session, "catalogue.manage")}
      canSeeCosts={can(session, "costs.view")}
      onSave={saveSupplier}
      quote={packs?.length ? { packs, read: readSupplierQuoteAi, apply: applySupplierQuote } : undefined}
    />
  );
}
