import { QuoteView } from "@/components/quotes/quote-views";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_ORG } from "../../../sample-quotes";
import { SAMPLE_ITEMS_QUOTE, SAMPLE_OFFER_LINK } from "../../../sample-items";

/** An items quote (cameras): every item with its quantity and price, terms, no contract. Sent and not
 * answered: «تغيير المقاول» changes his subcontractor internally (owner, Dec 2026). */
export default function P() {
  const detail = { ...SAMPLE_ITEMS_QUOTE, itemsSub: { ...SAMPLE_ITEMS_QUOTE.itemsSub!, canPick: true, link: SAMPLE_OFFER_LINK } };
  return <QuoteView detail={detail} org={SAMPLE_ORG} warrantyMonths={12} base="/dev/preview" actions={{ issue: previewNoop, decide: previewNoop, linkSub: previewNoop }} />;
}
