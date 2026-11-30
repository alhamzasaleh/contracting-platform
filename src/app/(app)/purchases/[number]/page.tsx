import { PurchaseView } from "@/components/purchases/purchase-views";
import { requirePermission } from "@/lib/auth/session";
import { loadPurchaseForm } from "@/lib/data/purchases";
import { loadInvoicePrices } from "@/lib/data/supplier-prices";
import { applyInvoicePrices, cancelPurchase, decidePurchase, recordPurchasePayment } from "../actions";

export default async function PurchasePage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ pay?: string }> }) {
  const session = await requirePermission("purchases.view");
  const { number } = await params;
  const { pay } = await searchParams;
  const n = decodeURIComponent(number);
  const [form, invoicePrices] = await Promise.all([loadPurchaseForm(session, n), loadInvoicePrices(session, n)]);
  return (
    <PurchaseView
      detail={form.purchase!}
      items={form.items}
      invoicePrices={invoicePrices}
      payNotice={pay === "pending" || pay === "failed" ? pay : null}
      actions={{ cancel: cancelPurchase, decide: decidePurchase, pay: recordPurchasePayment, applyPrices: applyInvoicePrices }}
    />
  );
}
