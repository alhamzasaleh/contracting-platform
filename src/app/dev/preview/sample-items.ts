/**
 * A service priced by items, from a real subcontractor's quote (cameras: NVR, 6 cameras, disk,
 * cabinet, installation) — what the owner gets from him, and what the client gets from us.
 */
import type { QuoteDetail } from "@/lib/data/quotes";
import type { ItemsEditorData, OrderLink } from "@/lib/data/items";
import { itemsClientView, priceItems, manualBelowMin, type ItemsSelection } from "@/lib/items";
import type { CatalogueItem } from "@/lib/items/read";
import type { PortalData, PortalQuoteData } from "@/lib/portal";
import type { ClientView } from "@/lib/quotes";
import { SAMPLE_PORTAL, SAMPLE_QUOTE_STAGE } from "./sample-contracts";
import { SAMPLE_QUOTE } from "./sample-quotes";

export const SAMPLE_ITEMS_SERVICE = { id: "00000000-0000-4000-8000-0000000000a1", code: "cctv-k3x1", name: "كاميرات وأنظمة أمنية", nameEn: "CCTV & security", days: 3, warrantyMonths: 12, subcontractor: { id: "sub1", name: "مؤسسة عدسة رؤيا الأمنية", vat: true } };

export const SAMPLE_SERVICE_ITEMS: CatalogueItem[] = [
  { id: "i1", name: "جهاز تسجيل 8 قنوات", model: "DS-7608NXI-K1", brand: "Hikvision", unit: "pcs", cost: 650, active: true, costFrom: "مؤسسة عدسة رؤيا الأمنية", costOn: "2026-12-09" },
  { id: "i2", name: "كاميرا 8 ميجا ملونة ليلاً", model: "DS-2CD2087G2-LU", brand: "Hikvision", unit: "pcs", cost: 575, active: true },
  { id: "i3", name: "هارديسك 2 تيرا للمراقبة", model: "WD20PURZ", brand: "Western Digital", unit: "pcs", cost: 450, active: true },
  { id: "i4", name: "كبينة جدارية 9U", model: null, brand: null, unit: "pcs", cost: 550, active: true },
  { id: "i5", name: "تركيب وبرمجة وتشغيل", model: null, brand: null, unit: "lump", cost: 450, active: true },
  // saved from a quote that added VAT below his prices (his VAT number not on file)
  { id: "i6", name: "كاميرا 4 ميجا خارجية", model: "DS-2CD1043G2", brand: "Hikvision", unit: "pcs", cost: 300, subVat: true, active: true },
];

const qty: Record<string, number> = { i2: 6 };
export const SAMPLE_ITEMS_SELECTION: ItemsSelection = {
  kind: "items", serviceId: SAMPLE_ITEMS_SERVICE.id,
  lines: SAMPLE_SERVICE_ITEMS.filter((i) => i.id !== "i6").map((i) => ({ itemId: i.id, name: i.name, model: i.model, brand: i.brand, unit: i.unit, qty: qty[i.id] ?? 1, cost: i.cost })),
  marginPercent: 28, contingencyPercent: 0, roundingStep: 1, showModels: true,
  order: { days: 3, warrantyMonths: 12, payments: [{ label: "دفعة مقدمة", percent: 60, event: "signing" }, { label: "الدفعة الأخيرة", percent: 40, event: "handover" }] },
};
const outcome = priceItems(SAMPLE_ITEMS_SELECTION, { discountPercent: 0, vatPercent: 0 });
export const SAMPLE_ITEMS_VIEW = itemsClientView(SAMPLE_ITEMS_SELECTION, outcome, { name: SAMPLE_ITEMS_SERVICE.name, nameEn: SAMPLE_ITEMS_SERVICE.nameEn });
const view = SAMPLE_ITEMS_VIEW as unknown as ClientView;

export const SAMPLE_ITEMS_EDITOR: ItemsEditorData = {
  quote: null,
  survey: { id: "00000000-0000-4000-8000-0000000000b1", number: "SV-2026-004", title: "فيلا النرجس" },
  client: { number: SAMPLE_QUOTE.client.number, name: SAMPLE_QUOTE.client.name },
  service: SAMPLE_ITEMS_SERVICE,
  items: SAMPLE_SERVICE_ITEMS,
  initial: SAMPLE_ITEMS_SELECTION,
  discount: 0, notes: null, minMargin: 20, ownerSaves: true, vatPercent: 0, vatRates: { costVatPercent: 0, subVatPercent: 15, askLines: true, vatRate: 15 }, canRemember: true, supplyStage: true, installWarranty: 12,
  partners: [], partnerId: null,
  // his VAT number isn't on file: the lines his quote charged VAT on are marked (askLines)
  subs: [
    { id: "sub1", name: "مؤسسة عدسة رؤيا الأمنية", vat: false, onService: true },
    { id: "sub2", name: "شركة الأمان للأنظمة", vat: true, onService: true },
    { id: "sub3", name: "مؤسسة الإتقان للجبس", vat: false, onService: false },
  ],
  stages: [
    { name: "توريد الأجهزة", payment_event: "material_supply" },
    { name: "التمديد والتركيب", payment_event: null },
    { name: "البرمجة والتشغيل", payment_event: null },
    { name: "التسليم", payment_event: "handover" },
  ],
  sub: { id: "sub1", terms: null, stopped: false },
  companyVat: false,
};

export const SAMPLE_ITEMS_QUOTE: QuoteDetail = {
  ...SAMPLE_QUOTE,
  quote: { ...SAMPLE_QUOTE.quote, title: "كاميرات فيلا النرجس", id: "q9", number: "Q-2026-011", service: "items", status: "issued", version: 1, valid_until: "2027-12-31" },
  current: { version: 1, clientView: view, notes: null, estimated: false, created_at: "2026-12-09T09:00:00Z", quantities: SAMPLE_QUOTE.current!.quantities },
  versions: [{ version: 1, total: outcome.total, created_at: "2026-12-09T09:00:00Z", brands: [] }],
  internal: {
    cost: outcome.cost, costWithContingency: outcome.costWithContingency, marginPercent: outcome.marginPercent,
    lines: outcome.lines.map((l) => ({ name: l.name, model: l.model, brand: l.brand, unit: l.unit, qty: l.qty, unitCost: l.unitCost, costTotal: l.costTotal, price: l.price, total: l.total })) as never,
    purchaseList: [], reward: null, suppliers: null, supplierLinks: false,
  },
  approvals: [],
  // his quote's terms: half in advance, 40 % on supplying the devices, the rest at handover
  itemsSub: { name: "مؤسسة عدسة رؤيا الأمنية", terms: [{ percent: 50, event: "signing" }, { percent: 40, event: "stage", stage: "توريد الأجهزة" }, { percent: 10, event: "stage", stage: "التسليم" }] },
};

/** The owner typed his own price for the installation (480 instead of 625): its margin is under the
 * minimum, so the version waits for his approval, which names the line (owner, Dec 2026). */
const MANUAL_SELECTION: ItemsSelection = {
  ...SAMPLE_ITEMS_SELECTION,
  lines: SAMPLE_ITEMS_SELECTION.lines.map((l) => (l.itemId === "i5" ? { ...l, price: 480 } : l)),
};
const manualOutcome = priceItems(MANUAL_SELECTION, { discountPercent: 0, vatPercent: 0 });
export const SAMPLE_ITEMS_EDITOR_MANUAL: ItemsEditorData = { ...SAMPLE_ITEMS_EDITOR, initial: MANUAL_SELECTION };
export const SAMPLE_ITEMS_QUOTE_MANUAL: QuoteDetail = {
  ...SAMPLE_ITEMS_QUOTE,
  quote: { ...SAMPLE_ITEMS_QUOTE.quote, status: "pending_approval" },
  current: { ...SAMPLE_ITEMS_QUOTE.current!, clientView: itemsClientView(MANUAL_SELECTION, manualOutcome, { name: SAMPLE_ITEMS_SERVICE.name, nameEn: SAMPLE_ITEMS_SERVICE.nameEn }) as unknown as ClientView },
  versions: [{ version: 1, total: manualOutcome.total, created_at: "2026-12-09T09:00:00Z", brands: [] }],
  internal: {
    ...SAMPLE_ITEMS_QUOTE.internal!,
    cost: manualOutcome.cost, costWithContingency: manualOutcome.costWithContingency, marginPercent: manualOutcome.marginPercent,
    lines: manualOutcome.lines.map((l) => ({ name: l.name, model: l.model, brand: l.brand, unit: l.unit, qty: l.qty, unitCost: l.unitCost, costTotal: l.costTotal, price: l.price, total: l.total, manual: l.manual, computed: l.computed })) as never,
  },
  approvals: [{
    id: "a-manual", kind: "quote_margin", status: "pending", decided_at: null, decision_note: null,
    details: { version: 1, margin: manualOutcome.marginPercent, minMargin: 20, lines: manualBelowMin(manualOutcome, 20) },
  }],
};

export const SAMPLE_ITEMS_QUOTE_STAGE: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  project: "كاميرات فيلا النرجس",
  options: [],
  quote: { ...SAMPLE_QUOTE_STAGE.quote, number: "Q-2026-011", service: "items", version: 1, total: outcome.total, client_view: view, notes: null, warranty_months: 12 },
};

/** after the client accepted: the order (no contract) with its stages and payments */
export const SAMPLE_ITEMS_ORDER: PortalData = {
  ...SAMPLE_PORTAL,
  project: "كاميرات فيلا النرجس",
  contract: { ...SAMPLE_PORTAL.contract, number: "C-2026-012", service: "items", status: "accepted", total: outcome.total, start_date: "2026-12-10", duration_days: 3, warranty_months: 12, accepted_at: "2026-12-09T18:40:00Z", accepted_name: SAMPLE_PORTAL.client.name },
  quote: { ...SAMPLE_PORTAL.quote, number: "Q-2026-011", version: 1, client_view: view, notes: null },
  payments: [
    { seq: 1, label: "دفعة مقدمة", percent: 60, amount: Math.round(outcome.total * 60) / 100, due_event: "signing", status: "requested" },
    { seq: 2, label: "الدفعة الأخيرة", percent: 40, amount: Math.round((outcome.total - Math.round(outcome.total * 60) / 100) * 100) / 100, due_event: "handover", status: "pending" },
  ],
};

/** linking him: the agreed version's cost, the order's stages (the client received the supply) */
export const SAMPLE_ORDER_LINK: OrderLink = {
  quoteId: "q-items", quoteNumber: "Q-2026-011",
  subs: SAMPLE_ITEMS_EDITOR.subs, stages: SAMPLE_ITEMS_EDITOR.stages,
  payments: SAMPLE_ITEMS_SELECTION.order.payments.map((p) => ({ percent: p.percent, event: p.event })),
  cost: outcome.cost, vatPercent: 15, markedCost: 0,
  clientAdvance: SAMPLE_ITEMS_SELECTION.order.payments[0]?.event === "signing" ? Math.round(outcome.total * SAMPLE_ITEMS_SELECTION.order.payments[0].percent) / 100 : null,
  received: [],
  accepted: true, current: null,
};

/** The offer out and not answered: its subcontractor is changed here, internally (owner, Dec 2026). */
export const SAMPLE_OFFER_LINK: OrderLink = {
  ...SAMPLE_ORDER_LINK,
  accepted: false,
  current: { id: "sub1", terms: SAMPLE_ITEMS_QUOTE.itemsSub!.terms },
};

/** Accepted before its subcontractor was linked (Q-2026-005): the quote page offers linking him now. */
export const SAMPLE_ITEMS_ORDER_NO_SUB: QuoteDetail = {
  ...SAMPLE_ITEMS_QUOTE,
  quote: { ...SAMPLE_ITEMS_QUOTE.quote, status: "accepted" },
  contract: { number: "C-2026-012", status: "accepted", warranty_months: 12, accepted_at: "2026-12-09T18:40:00Z" },
  itemsSub: {
    name: null, terms: null, canPick: true,
    link: SAMPLE_ORDER_LINK,
  },
};

/**
 * «توريد فقط» (Saleh, 17 Dec 2026): 4 cartons of Cat6 cable supplied by the subcontractor, no
 * installation — one delivery the client confirms; 30 % on acceptance, 70 % on delivery; no
 * warranty. Abdulaziz's example (a): his 450 a carton → 625, 2,500 + 375 VAT = 2,875.
 */
/** a network service of its own (Sara, Dec 2026: Cat6 under «كاميرات» misled the review) */
export const SAMPLE_NETWORK_SERVICE = { ...SAMPLE_ITEMS_SERVICE, id: "00000000-0000-4000-8000-0000000000a2", code: "net-p2q7", name: "شبكات", nameEn: "Networks", subcontractor: { id: "sub2", name: "شركة الأمان للأنظمة", vat: true } };
const NETWORK_ITEMS: CatalogueItem[] = [
  { id: "n1", name: "كيبل شبكة Cat6 (كرتون 305 م)", model: null, brand: null, unit: "pcs", cost: 520, active: true, costFrom: "شركة الأمان للأنظمة", costOn: "2026-12-10" },
  { id: "n2", name: "سويتش 16 منفذ", model: "TL-SG1016D", brand: "TP-Link", unit: "pcs", cost: 310, active: true },
  { id: "n3", name: "تمديد وتركيب نقاط الشبكة", model: null, brand: null, unit: "lump", cost: 1200, active: true },
];

export const SAMPLE_SUPPLY_SELECTION: ItemsSelection = {
  kind: "items", serviceId: SAMPLE_NETWORK_SERVICE.id,
  lines: [{ itemId: null, name: "كيبل شبكة Cat6 (كرتون 305 م)", model: null, brand: null, unit: "pcs", qty: 4, cost: 450 }],
  marginPercent: 28, contingencyPercent: 0, roundingStep: 1, showModels: false,
  order: { mode: "supply", days: 3, warrantyMonths: 0, payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" }] },
};
const supplyOutcome = priceItems(SAMPLE_SUPPLY_SELECTION, { discountPercent: 0, vatPercent: 15 });
export const SAMPLE_SUPPLY_VIEW = itemsClientView(SAMPLE_SUPPLY_SELECTION, supplyOutcome, { name: SAMPLE_NETWORK_SERVICE.name, nameEn: SAMPLE_NETWORK_SERVICE.nameEn });
const supplyView = SAMPLE_SUPPLY_VIEW as unknown as ClientView;

export const SAMPLE_SUPPLY_EDITOR: ItemsEditorData = {
  ...SAMPLE_ITEMS_EDITOR,
  service: SAMPLE_NETWORK_SERVICE, items: NETWORK_ITEMS, installWarranty: 12,
  survey: { ...SAMPLE_ITEMS_EDITOR.survey, title: "شبكة فيلا الملقا" },
  initial: SAMPLE_SUPPLY_SELECTION, vatPercent: 15, companyVat: true,
  vatRates: { costVatPercent: 0, subVatPercent: 0, askLines: false, vatRate: 15 },
  subs: [{ id: "sub2", name: "شركة الأمان للأنظمة", vat: true, onService: true }],
  sub: { id: "sub2", terms: null, stopped: false },
};

export const SAMPLE_SUPPLY_QUOTE: QuoteDetail = {
  ...SAMPLE_ITEMS_QUOTE,
  quote: { ...SAMPLE_ITEMS_QUOTE.quote, title: "شبكة فيلا الملقا", number: "Q-2026-012", created_at: "2026-12-17T09:00:00Z" },
  current: { ...SAMPLE_ITEMS_QUOTE.current!, clientView: supplyView, created_at: "2026-12-17T09:00:00Z" },
  versions: [{ version: 1, total: supplyOutcome.total, created_at: "2026-12-17T09:00:00Z", brands: [] }],
  internal: {
    ...SAMPLE_ITEMS_QUOTE.internal!,
    cost: supplyOutcome.cost, costWithContingency: supplyOutcome.costWithContingency, marginPercent: supplyOutcome.marginPercent,
    lines: supplyOutcome.lines.map((l) => ({ name: l.name, model: l.model, brand: l.brand, unit: l.unit, qty: l.qty, unitCost: l.unitCost, costTotal: l.costTotal, price: l.price, total: l.total })) as never,
  },
  itemsSub: { name: "شركة الأمان للأنظمة", terms: null },
};

export const SAMPLE_SUPPLY_QUOTE_STAGE: PortalQuoteData = {
  ...SAMPLE_ITEMS_QUOTE_STAGE,
  project: "شبكة فيلا الملقا",
  quote: { ...SAMPLE_ITEMS_QUOTE_STAGE.quote, number: "Q-2026-012", date: "2026-12-17", valid_until: "2026-12-24", total: supplyOutcome.total, client_view: supplyView, warranty_months: 0 },
};
