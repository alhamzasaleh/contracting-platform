import { PurchasesList } from "@/components/purchases/purchase-views";
import { can, requirePermission } from "@/lib/auth/session";
import { loadPurchases } from "@/lib/data/purchases";

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ unpaid?: string; project?: string }> }) {
  const session = await requirePermission("purchases.view");
  const sp = await searchParams;
  const project = sp.project && /^C-\d{4}-\d{3,}$/.test(sp.project) ? sp.project : null;
  // filtered in the database: the unpaid page holds every unpaid purchase (never cut at the newest 500)
  const purchases = await loadPurchases(session, { project, unpaid: sp.unpaid === "1" });
  return <PurchasesList purchases={purchases} canManage={can(session, "purchases.manage")} filter={{ unpaid: sp.unpaid === "1", project }} />;
}
