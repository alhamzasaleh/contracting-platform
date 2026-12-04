import { QuoteEditorView } from "@/components/quotes/quote-views";
import { surveyQuantities } from "@/lib/survey";
import { SAMPLE_SURVEY } from "../../../sample-clients";
import { SAMPLE_CORNICE } from "../../../sample-engine";
import { SAMPLE_PRICING_CTX } from "../../../sample-quotes";

/** Gypsum pricing (owner, Dec 2026): the majlis on two levels — a coffer with a cornice, a cornice on the walls, curtains. */
export default function P() {
  const ctx = { ...SAMPLE_PRICING_CTX, catalogue: { ...SAMPLE_PRICING_CTX.catalogue, products: [...SAMPLE_PRICING_CTX.catalogue.products, SAMPLE_CORNICE] } };
  return (
    <QuoteEditorView
      kind="gypsum"
      quantities={surveyQuantities("gypsum", "rooms", SAMPLE_SURVEY.rooms, SAMPLE_SURVEY.survey.totals)}
      gaps={[]}
      survey={{ id: "s1", number: SAMPLE_SURVEY.survey.number, title: SAMPLE_SURVEY.survey.title, mode: "rooms" }}
      client={SAMPLE_SURVEY.client}
      quote={null}
      initial={null}
      discount={0}
      method="unit"
      notes={null}
      ctx={ctx}
      templates={{}}
      canSeeCrewCost
      partners={[]}
      partnerId={null}
      base="/dev/preview"
    />
  );
}
