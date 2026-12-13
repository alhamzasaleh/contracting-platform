import { QuoteView } from "@/components/quotes/quote-views";
import type { QuoteDetail } from "@/lib/data/quotes";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_ORG, SAMPLE_QUOTE } from "../../../sample-quotes";

/** Priced without VAT before the company registered for VAT (owner, Dec 2026): a new version first. */
const BEFORE_VAT: QuoteDetail = {
  ...SAMPLE_QUOTE,
  quote: { ...SAMPLE_QUOTE.quote, status: "issued", valid_until: "2026-12-20" },
  approvals: [],
  clientDecision: null,
  link: { active: true, expires_at: "2027-01-19T21:00:00Z", open_count: 1, last_opened_at: "2026-12-12T18:00:00Z", first_seen_at: "2026-12-12T18:00:00Z", onContract: false },
  beforeVat: true,
};

export default function P() {
  return (
    <QuoteView
      detail={BEFORE_VAT}
      org={SAMPLE_ORG}
      warrantyMonths={6}
      base="/dev/preview"
      actions={{ issue: previewNoop, decide: previewNoop, options: previewNoop, send: previewNoop, revokeLink: previewNoop, share: previewShare, revokeShare: previewNoop }}
    />
  );
}
