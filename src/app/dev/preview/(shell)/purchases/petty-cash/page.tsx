import { PettyCashView } from "@/components/purchases/sub-petty-views";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_PETTY } from "../../../sample-subs";

export default function P() {
  return <PettyCashView data={SAMPLE_PETTY} base="/dev/preview" actions={{ createAccount: previewNoop, addEntry: previewNoop, cancel: previewNoop, upload: previewNoop as never }} />;
}
