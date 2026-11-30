import { PurchaseEditor } from "@/components/purchases/purchase-views";
import { SAMPLE_PURCHASE_FORM } from "../../../sample-purchases";
import { previewNoop, previewReadInvoice } from "../../../preview-actions";

/** Reading an invoice: the AI's stock item / product per line comes marked for the owner to confirm. */
export default function Page() {
  return <PurchaseEditor form={SAMPLE_PURCHASE_FORM} base="/dev/preview" actions={{ upload: previewReadInvoice, save: previewNoop }} />;
}
