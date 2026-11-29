import { PurchasesList } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASES } from "../../sample-purchases";

export default async function P({ searchParams }: { searchParams: Promise<{ unpaid?: string; project?: string }> }) {
  const sp = await searchParams;
  return <PurchasesList purchases={SAMPLE_PURCHASES} canManage base="/dev/preview" filter={{ unpaid: sp.unpaid === "1", project: sp.project ?? null }} />;
}
