import { SAMPLE_SUPPLIER_COMPARISON } from "./sample-supplier-prices";
import { SAMPLE_LOGO } from "./sample-logo";
import { linesToCatalogue } from "@/lib/catalogue/product-lines";
import type { QuoteDetail, QuoteListItem } from "@/lib/data/quotes";
import { defaultSelection, priceSelection, type PricingContext } from "@/lib/pricing";
import { buildSnapshot } from "@/lib/quotes";
import { surveyQuantities } from "@/lib/survey";
import { SAMPLE_SURVEY } from "./sample-clients";
import { SAMPLE_CORNICE, SAMPLE_ENGINE_DATA, SAMPLE_LINES } from "./sample-engine";

/** Illustrative quote built with the real pricing core from the sample survey. */
export const SAMPLE_PRICING_CTX: PricingContext = {
  // + a cornice by the piece (owner, Dec 2026) so the gypsum previews price it
  catalogue: { ...SAMPLE_ENGINE_DATA, products: [...linesToCatalogue(SAMPLE_LINES), SAMPLE_CORNICE] },
  external: [{ id: "00000000-0000-4000-8000-000000000001", name: "مقاول أبو فهد", service: "interior", basis: "external_per_unit", rate: 9 }],
  crew: [],
  vatPercent: 0,
};
export const SAMPLE_QUANTITIES = surveyQuantities("interior", "rooms", SAMPLE_SURVEY.rooms, SAMPLE_SURVEY.survey.totals);
const sel = defaultSelection("interior", SAMPLE_PRICING_CTX.catalogue);
const outcome = priceSelection(sel, SAMPLE_QUANTITIES, SAMPLE_PRICING_CTX);
const snap = buildSnapshot(sel, SAMPLE_QUANTITIES, outcome, { discountPercent: 5, method: "unit", estimated: false, vatPercent: 0, catalogue: SAMPLE_PRICING_CTX.catalogue });

export const SAMPLE_QUOTE: QuoteDetail = {
  quote: { id: "q2", number: "Q-2026-008", service: "interior", status: "pending_approval", version: 2, valid_until: null, created_at: "2026-11-21T11:00:00Z", title: "فيلا النرجس" },
  client: { number: "CL-2026-003", name: "أبو محمد العتيبي", phone: "966551234567", city: "الرياض", site_own: true, site_city: "الرياض", site_district: "النرجس" },
  survey: { number: "SV-2026-004" },
  current: { version: 2, clientView: snap.clientView, notes: "يبدأ العمل بعد اعتماد الألوان من العميل.", estimated: false, created_at: "2026-11-22T09:00:00Z", quantities: SAMPLE_QUANTITIES },
  versions: [
    { version: 2, total: snap.clientView.total, created_at: "2026-11-22T09:00:00Z", brands: ["Jotun"] },
    { version: 1, total: snap.clientView.total + 900, created_at: "2026-11-21T11:00:00Z", brands: ["الجزيرة"] },
  ],
  options: null,
  internal: { cost: snap.cost, costWithContingency: snap.costWithContingency, marginPercent: snap.marginPercent, lines: snap.lines, purchaseList: snap.purchaseList, reward: { name: "سعد بن فهد الدوسري", percent: 5, amount: 1420 }, suppliers: SAMPLE_SUPPLIER_COMPARISON, supplierLinks: true },
  approvals: [{ id: "a1", kind: "quote_discount", status: "pending", details: { version: 2, discount: snap.clientView.discount, discountPercent: 5 }, decided_at: null, decision_note: null }],
  canManage: true,
  canDecide: true,
  contract: null,
};

export const SAMPLE_QUOTES: QuoteListItem[] = [
  { id: "q2", number: "Q-2026-008", client: "أبو محمد العتيبي", title: "فيلا النرجس", clientNumber: "CL-2026-003", service: "interior", status: "pending_approval", version: 2, total: snap.clientView.total, created_at: "2026-11-21T11:00:00Z" },
  { id: "q1", number: "Q-2026-007", client: "أبو محمد العتيبي", clientNumber: "CL-2026-003", service: "gypsum", status: "issued", version: 2, total: 31840, created_at: "2026-11-21T10:00:00Z" },
];

export const SAMPLE_ORG = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", vat_number: null, phone: "0551234567", city: "الرياض", address: "حي العليا، طريق الملك فهد", signatory_name: "صالح العتيبي", signatory_title: "المالك", bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519", logoUrl: SAMPLE_LOGO };
