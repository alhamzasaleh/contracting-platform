import { PurchasesList } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASES } from "../../sample-purchases";

export default async function P({ searchParams }: { searchParams: Promise<{ unpaid?: string; project?: string; supplier?: string }> }) {
  const sp = await searchParams;
  const supplier = sp.supplier ?? null;
  return (
    <PurchasesList
      purchases={SAMPLE_PURCHASES}
      canManage
      base="/dev/preview"
      filter={{ unpaid: sp.unpaid === "1", project: sp.project ?? null, supplier, supplierLinks: true, supplierName: supplier ? (SAMPLE_PURCHASES.find((p) => p.supplierNumber === supplier)?.supplier ?? null) : null }}
    />
  );
}
