import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_ITEMS_EDITOR_MANUAL } from "../../../sample-items";

/** The items editor with the owner's own price on the installation line. */
export default function P() {
  return <ItemsEditorView {...SAMPLE_ITEMS_EDITOR_MANUAL} base="/dev/preview" />;
}
