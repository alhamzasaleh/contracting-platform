import { PurchaseEditor } from "@/components/purchases/purchase-views";
import { can, requirePermission } from "@/lib/auth/session";
import { addTemplateExtra } from "@/app/(app)/catalogue/pricing-actions";
import { loadPurchaseForm } from "@/lib/data/purchases";
import { savePurchase, uploadInvoice } from "../actions";

export default async function NewPurchasePage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const session = await requirePermission("purchases.manage");
  const { project } = await searchParams;
  const form = await loadPurchaseForm(session, undefined, typeof project === "string" ? project : undefined);
  const initial = form.projects.find((p) => p.number === project)?.id;
  return <PurchaseEditor form={form} initialProject={initial} actions={{ upload: uploadInvoice, save: savePurchase, ...(can(session, "catalogue.manage") && can(session, "costs.view") && can(session, "quotes.view") ? { addToTemplate: addTemplateExtra } : {}) }} />;
}
