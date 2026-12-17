import { InvoiceDocument } from "@/components/finance/invoice-document";
import { invoiceQr } from "@/lib/qr";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_SUB_INVOICE } from "../../../sample-invoices";

/** Our tax invoice to a subcontractor for a repair he declined (4هـ-3): settled by offset, no bank, with its QR. */
export default async function PreviewSubInvoice() {
  return <InvoiceDocument data={SAMPLE_SUB_INVOICE} logoUrl={SAMPLE_LOGO} qr={await invoiceQr(SAMPLE_SUB_INVOICE)} />;
}
