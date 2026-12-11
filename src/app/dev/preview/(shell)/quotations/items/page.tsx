import { QuoteView } from "@/components/quotes/quote-views";
import { SAMPLE_ORG } from "../../../sample-quotes";
import { SAMPLE_ITEMS_QUOTE } from "../../../sample-items";

/** An items quote (cameras): every item with its quantity and price, terms, no contract. */
export default function P() {
  return <QuoteView detail={SAMPLE_ITEMS_QUOTE} org={SAMPLE_ORG} warrantyMonths={12} base="/dev/preview" />;
}
