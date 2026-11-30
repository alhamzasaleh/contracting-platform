import { PurchaseView } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASE_DETAIL } from "../../../sample-purchases";
import { previewNoop } from "../../../preview-actions";

/** «مدفوعة الآن» above the approval limit: the page says the payment is recorded once approved. */
export default function P() {
  const d = { ...SAMPLE_PURCHASE_DETAIL.purchase, status: "pending_approval" as const, paid: null, payOnRecord: { on: "2026-11-29", from: "cash" as const } };
  return <PurchaseView detail={d} items={SAMPLE_PURCHASE_DETAIL.items} base="/dev/preview" actions={{ cancel: previewNoop, decide: previewNoop, pay: previewNoop }} />;
}
