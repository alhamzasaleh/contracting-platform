import { QuoteView } from "@/components/quotes/quote-views";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_ORG } from "../../../sample-quotes";
import { SAMPLE_SUPPLY_QUOTE } from "../../../sample-items";

/** A supply-only quote (Cat6 cable) as staff see it: «توريد فقط», no installation, no warranty. */
export default function P() {
  return <QuoteView detail={SAMPLE_SUPPLY_QUOTE} org={SAMPLE_ORG} warrantyMonths={0} base="/dev/preview" actions={{ issue: previewNoop, decide: previewNoop, linkSub: previewNoop }} />;
}
