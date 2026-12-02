import { SuppliersView } from "@/components/catalogue/suppliers-view";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_SUPPLIERS } from "../../../sample-catalogue";
import { SAMPLE_NEW_SUPPLIER_QUOTE, SAMPLE_QUOTE_PACKS } from "../../../sample-supplier-prices";

export default function P() {
  return (
    <SuppliersView
      suppliers={SAMPLE_SUPPLIERS.map((s, i) => ({ ...s, number: `SU-2026-00${i + 1}` }))}
      canManage
      canSeeCosts
      base="/dev/preview"
      quote={{ packs: SAMPLE_QUOTE_PACKS, apply: previewNoop, sample: SAMPLE_NEW_SUPPLIER_QUOTE }}
    />
  );
}
