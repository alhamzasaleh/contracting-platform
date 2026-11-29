import { SuppliersView } from "@/components/catalogue/suppliers-view";
import { SAMPLE_SUPPLIERS } from "../../../sample-catalogue";

export default function P() {
  return <SuppliersView suppliers={SAMPLE_SUPPLIERS.map((s, i) => ({ ...s, number: `SU-2026-00${i + 1}` }))} canManage canSeeCosts base="/dev/preview" />;
}
