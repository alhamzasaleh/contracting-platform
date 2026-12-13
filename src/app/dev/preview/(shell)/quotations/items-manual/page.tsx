import { QuoteView } from "@/components/quotes/quote-views";
import { SAMPLE_ORG } from "../../../sample-quotes";
import { SAMPLE_ITEMS_QUOTE_MANUAL } from "../../../sample-items";

/** An items quote with the owner's own price on one line, under the minimum: the approval names it. */
export default function P() {
  return <QuoteView detail={SAMPLE_ITEMS_QUOTE_MANUAL} org={SAMPLE_ORG} warrantyMonths={12} base="/dev/preview" />;
}
