import { PurchaseView } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASE_DETAIL } from "../../../sample-purchases";
import { SAMPLE_INVOICE_PRICES } from "../../../sample-supplier-prices";
import { previewNoop } from "../../../preview-actions";

/** A recorded purchase waiting for the supplier payment (finance), offering its invoice's prices. */
export default function P() {
  const d = { ...SAMPLE_PURCHASE_DETAIL.purchase, status: "recorded" as const, approval: null };
  return (
    <PurchaseView
      detail={d}
      items={SAMPLE_PURCHASE_DETAIL.items}
      base="/dev/preview"
      invoicePrices={SAMPLE_INVOICE_PRICES}
      actions={{ cancel: previewNoop, decide: previewNoop, pay: previewNoop, applyPrices: previewNoop }}
    />
  );
}
