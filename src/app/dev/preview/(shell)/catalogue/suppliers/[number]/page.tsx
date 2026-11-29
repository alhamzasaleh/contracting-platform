import { SupplierDetailView } from "@/components/catalogue/supplier-detail-view";
import { previewNoop } from "../../../../preview-actions";
import { SAMPLE_SUPPLIER_PAGE, SAMPLE_SUPPLIER_QUOTE } from "../../../../sample-supplier-prices";

/** A supplier page: what he sells, his prices, history, preferred. */
export default function P() {
  return <SupplierDetailView data={SAMPLE_SUPPLIER_PAGE} actions={{ addPrice: previewNoop, setPreferred: previewNoop, applyQuote: previewNoop, deleteAlias: previewNoop }} quoteSample={SAMPLE_SUPPLIER_QUOTE} base="/dev/preview" />;
}
