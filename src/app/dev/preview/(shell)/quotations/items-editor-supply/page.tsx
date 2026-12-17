import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_SUPPLY_EDITOR } from "../../../sample-items";

/** A supply-only quote (Cat6 cable): no stages, paid on acceptance and on delivery. */
export default function P() {
  return <ItemsEditorView {...SAMPLE_SUPPLY_EDITOR} base="/dev/preview" />;
}
