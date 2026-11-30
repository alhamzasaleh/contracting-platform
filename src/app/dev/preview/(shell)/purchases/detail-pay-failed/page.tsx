import { PurchaseView } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASE_DETAIL } from "../../../sample-purchases";
import { previewNoop } from "../../../preview-actions";

/** «مدفوعة الآن» was chosen but the payment wasn't recorded: the purchase page says so above its payment card. */
export default function P() {
  const d = { ...SAMPLE_PURCHASE_DETAIL.purchase, status: "recorded" as const, approval: null, paid: null, canPay: true };
  return <PurchaseView detail={d} items={SAMPLE_PURCHASE_DETAIL.items} base="/dev/preview" payNotice="failed" actions={{ cancel: previewNoop, decide: previewNoop, pay: previewNoop }} />;
}
