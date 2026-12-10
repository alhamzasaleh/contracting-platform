import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_ITEMS_EDITOR } from "../../../sample-items";

/** Pricing a service by items: the subcontractor's lines (cameras) with our margin. */
export default function P() {
  return <ItemsEditorView {...SAMPLE_ITEMS_EDITOR} base="/dev/preview" />;
}
