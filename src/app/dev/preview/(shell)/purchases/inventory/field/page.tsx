import { InventoryView } from "@/components/purchases/purchase-views";
import { SAMPLE_INVENTORY } from "../../../../sample-purchases";

/** The field supervisor's stock page (Saleh, Dec 2026): quantities only, no value or cost. */
export default function P() {
  return <InventoryView data={{ ...SAMPLE_INVENTORY, showValue: false, canManage: true, balances: SAMPLE_INVENTORY.balances.map((b) => ({ ...b, value: 0 })) }} />;
}
