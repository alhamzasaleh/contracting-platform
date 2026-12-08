import { PurchaseEditor } from "@/components/purchases/purchase-views";
import { previewNoop, previewReadInvoice } from "../../../preview-actions";
import { SAMPLE_PURCHASE_DRAFT_FORM } from "../../../sample-purchases";

/**
 * Editing a purchase draft of a project with a bill of quantities: recognised line, «خارج جدول الكميات»
 * + link + «أضفها لقالب الخدمة», drafts warning.
 */
export default function P() {
  return <PurchaseEditor form={SAMPLE_PURCHASE_DRAFT_FORM} base="/dev/preview" actions={{ upload: previewReadInvoice, save: previewNoop, addToTemplate: previewNoop }} />;
}
