import { QuoteView } from "@/components/quotes/quote-views";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_ORG } from "../../../sample-quotes";
import { SAMPLE_ITEMS_ORDER_NO_SUB } from "../../../sample-items";

/** An items order the client accepted before its subcontractor was linked: «اربط مقاول التوريد والتركيب». */
export default function P() {
  return <QuoteView detail={SAMPLE_ITEMS_ORDER_NO_SUB} org={SAMPLE_ORG} warrantyMonths={12} base="/dev/preview" actions={{ issue: previewNoop, decide: previewNoop, linkSub: previewNoop }} />;
}
