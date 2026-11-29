import { PurchasesList } from "@/components/purchases/purchase-views";
import { can, requirePermission } from "@/lib/auth/session";
import { loadPurchases } from "@/lib/data/purchases";

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ unpaid?: string; project?: string }> }) {
  const session = await requirePermission("purchases.view");
  const [purchases, sp] = await Promise.all([loadPurchases(session), searchParams]);
  const project = sp.project && /^C-\d{4}-\d{3,}$/.test(sp.project) ? sp.project : null;
  return <PurchasesList purchases={purchases} canManage={can(session, "purchases.manage")} filter={{ unpaid: sp.unpaid === "1", project }} />;
}
