import { PurchaseView } from "@/components/purchases/purchase-views";
import { requirePermission } from "@/lib/auth/session";
import { loadPurchaseForm } from "@/lib/data/purchases";
import { loadInvoicePrices } from "@/lib/data/supplier-prices";
import { applyInvoicePrices, cancelPurchase, decidePurchase, recordPurchasePayment } from "../actions";

export default async function PurchasePage({ params }: { params: Promise<{ number: string }> }) {
  const session = await requirePermission("purchases.view");
  const { number } = await params;
  const n = decodeURIComponent(number);
  const [form, invoicePrices] = await Promise.all([loadPurchaseForm(session, n), loadInvoicePrices(session, n)]);
  return (
    <PurchaseView
      detail={form.purchase!}
      items={form.items}
      invoicePrices={invoicePrices}
      actions={{ cancel: cancelPurchase, decide: decidePurchase, pay: recordPurchasePayment, applyPrices: applyInvoicePrices }}
    />
  );
}
