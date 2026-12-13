import type { ContractDetail, ContractDraft, ContractListItem } from "@/lib/data/contracts";
import type { PortalData, PortalQuoteData } from "@/lib/portal";
import { scheduleAmounts } from "@/lib/contracts";
import { SAMPLE_QUOTE } from "./sample-quotes";

/** Illustrative contract and client page for the design preview only. */
const view = SAMPLE_QUOTE.current!.clientView;
const total = view.total;
const pct = [40, 30, 20, 10];
const amounts = scheduleAmounts(total, pct);
// an ordinal name with its event, and a payment on one of the service's stages (owner, Dec 2026: «كل دفعه تربط بمرحله»)
const labels = ["الدفعة الأولى", "بعد توريد المواد", "الوجه النهائي", "عند التسليم النهائي"];
const events = ["signing", "material_supply", "stage", "handover"] as const;
export const SAMPLE_PAYMENTS = pct.map((p, i) => ({ seq: i + 1, label: labels[i], percent: p, amount: amounts[i], due_event: events[i], status: "pending" }));

export const SAMPLE_CONTRACT: ContractDetail = {
  surveyHref: "/clients/CL-2026-003/surveys/SV-2026-004",
  contract: {
    id: "k1", number: "C-2026-004", status: "sent", service: "interior", project_type: "full", start_date: "2026-12-01", duration_days: 9,
    warranty_months: 6, total, notes: null, created_at: "2026-11-22T12:00:00Z", accepted_at: null, accepted_name: null, accepted_ip: null, accepted_user_agent: null, signed: false,
  },
  // the client lives in العليا; the project is at its survey's own site (النرجس)
  client: { ...SAMPLE_QUOTE.client, district: "العليا", id_number: "1012345678" },
  quote: { number: SAMPLE_QUOTE.quote.number, version: 2, date: "2026-11-22T09:00:00Z", valid_until: "2026-11-29", view, notes: SAMPLE_QUOTE.current!.notes, title: "فيلا النرجس" },
  payments: SAMPLE_PAYMENTS,
  link: { active: true, expires_at: "2027-07-10T00:00:00Z", last_opened_at: "2026-11-22T18:00:00Z", open_count: 3, first_seen_at: "2026-11-21T09:15:00Z" },
  materialCost: 7200,
  // the same reward as the project card (SAMPLE_PROJECT.cost.reward): expected until the contract is fully paid
  reward: { id: "k1", marketer: "سعد بن فهد الدوسري", percent: 5, amount: 920, status: "expected", voucher: null, canOpenPartners: true, canOpenVoucher: true },
  canManage: true,
  canPurchase: true,
  canSeePurchases: true,
  canViewProject: true,
  canDecide: true,
  canFinance: true,
  canSeeMoney: true,
  canCosts: true,
  vatPercent: 0,
  options: null,
  receipts: [{ number: "RV-2026-007", label: "الدفعة 1 — عند توقيع العقد", amount: amounts[0], paid_on: "2026-11-23", kind: "schedule", seq: 1, due_event: "signing", name: "الأولى" }],
  invoices: [
    { number: "INV-2026-004", label: "عند توقيع العقد", amount: amounts[0], paid_on: "2026-11-19", payment: { seq: 1, count: null, label: "الأولى", due_event: "signing", kind: "schedule" } },
    { number: "INV-2026-006", label: "AD-2026-001 — بيت إنارة إضافي في المجلس", amount: 1800, paid_on: "2026-11-22" },
  ],
  openMaintenance: 0,
  addenda: [
    { id: "ad1", number: "AD-2026-001", title: "بيت إنارة إضافي في المجلس", description: "تنفيذ بيت إنارة بطول 12 م مع شادو، بنفس مواصفات العقد.", amount: 1800, vat: 0, total: 1800, extra_days: 3, status: "accepted", payment_status: "requested", accepted_at: "2026-11-22T10:00:00Z", accepted_name: "أبو محمد", approval_id: null, created_at: "2026-11-21T10:00:00Z", paid_amount: 800, late_days: 8, cost: { material: 650, other: 300 } },
    { id: "ad2", number: "AD-2026-002", title: "دهان سقف الملحق", description: "معجون وجهين ودهان وجهين لسقف الملحق الخارجي 35 م².", amount: 1400, vat: 0, total: 1400, extra_days: 2, status: "pending_approval", payment_status: "pending", accepted_at: null, accepted_name: null, approval_id: "ap9", created_at: "2026-11-22T10:00:00Z" },
  ],
};

export const SAMPLE_CONTRACT_DRAFT: ContractDraft = {
  quote: { id: "q2", number: SAMPLE_QUOTE.quote.number, service: "interior", version: 2, total, projectType: "full" },
  client: { name: SAMPLE_QUOTE.client.name },
  contract: null,
  payments: [],
  stages: [
    { name: "حماية الأرضيات والتلزيق", event: null },
    { name: "معالجة الأسطح والتشققات", event: null },
    { name: "المعجون", event: null },
    { name: "الأساس (البرايمر)", event: "primer_done" },
    { name: "الوجه الأول", event: null },
    { name: "الوجه النهائي", event: null },
    { name: "إزالة الحماية والتنظيف", event: "handover" },
  ],
  suggestedDays: 9,
  defaultWarranty: 6,
  materialCost: 7200,
};

export const SAMPLE_CONTRACTS: ContractListItem[] = [
  { id: "k1", number: "C-2026-004", client: SAMPLE_QUOTE.client.name, title: "فيلا النرجس", service: "interior", status: "sent", total, start_date: "2026-12-01", created_at: "2026-11-22T12:00:00Z" },
  { id: "k0", number: "C-2026-003", client: "شركة البناء المتقن", service: "gypsum", status: "accepted", total: 31840, start_date: "2026-11-25", created_at: "2026-11-18T12:00:00Z" },
];

export const SAMPLE_PORTAL: PortalData = {
  org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", vat_number: null, phone: "966112345678", city: "الرياض", address: "حي العليا، طريق الملك فهد", signatory_name: "صالح العتيبي", signatory_title: "المالك", bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519", logo_path: null, brand: { primary: "#B5653E", accent: "#D9CBB5" } },
  client: { name: SAMPLE_QUOTE.client.name, phone: SAMPLE_QUOTE.client.phone, city: SAMPLE_QUOTE.client.city, district: "العليا", id_number: "1012345678", site_own: true, site_city: "الرياض", site_district: "النرجس" },
  contract: { ...SAMPLE_CONTRACT.contract },
  quote: { number: SAMPLE_QUOTE.quote.number, version: 2, date: "2026-11-22T09:00:00Z", valid_until: "2026-11-29", client_view: view, notes: SAMPLE_QUOTE.current!.notes },
  payments: SAMPLE_PAYMENTS,
  expires_at: "2027-07-10T00:00:00Z",
  project: "فيلا النرجس",
};

/** The same client page offered with three options (brands) — the client picks one. */
const optionView = (factor: number, brand: string) => ({
  ...view,
  total: Math.round(view.total * factor),
  subtotal: Math.round(view.subtotal * factor),
  net: Math.round(view.net * factor),
  workTypes: view.workTypes.map((w) => ({ ...w, pricePerM2: Math.ceil(w.pricePerM2 * factor), total: Math.round(w.total * factor) })),
  included: view.included.map((i) => ({ ...i, brand: i.brand ? brand : null })),
});
export const SAMPLE_PORTAL_OPTIONS: PortalData = {
  ...SAMPLE_PORTAL,
  options: [
    { version: 2, label: "جوتن", subtotal: Math.round(total), vat: 0, total: Math.round(total), date: "2026-11-22T09:00:00Z", notes: null, client_view: optionView(1, "Jotun") },
    { version: 3, label: "الجزيرة", subtotal: Math.round(total * 0.9), vat: 0, total: Math.round(total * 0.9), date: "2026-11-22T09:10:00Z", notes: null, client_view: optionView(0.9, "Al-Jazeera") },
    { version: 4, label: "عسيب", subtotal: Math.round(total * 0.82), vat: 0, total: Math.round(total * 0.82), date: "2026-11-22T09:20:00Z", notes: null, client_view: optionView(0.82, "Asib") },
  ],
};

/**
 * The client page on the quote (one link for every stage): the offer with three options,
 * before the client answers. Variants below: after a change request, accepted (waiting for
 * the contract), declined.
 */
export const SAMPLE_QUOTE_STAGE: PortalQuoteData = {
  stage: "quote",
  project: "فيلا النرجس",
  org: SAMPLE_PORTAL.org,
  client: SAMPLE_PORTAL.client,
  quote: {
    number: "Q-2026-007", status: "issued", service: "interior", version: 2, date: "2026-11-22T09:00:00Z", valid_until: "2027-12-31",
    total: Math.round(total), client_view: view, notes: SAMPLE_QUOTE.current!.notes, warranty_months: 6,
    decision: null, decided_at: null, decided_name: null, decision_note: null, chosen_version: null,
  },
  options: SAMPLE_PORTAL_OPTIONS.options!,
  contract: null,
  expires_at: "2028-01-31T21:00:00Z",
};
export const SAMPLE_QUOTE_STAGE_CHANGES: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  options: [],
  quote: { ...SAMPLE_QUOTE_STAGE.quote, decision: "changes_requested", decided_at: "2026-11-23T10:15:00Z", decision_note: "نبي لون الصالة أفتح، ونشيل دهان السقف في المجلس." },
};
export const SAMPLE_QUOTE_STAGE_ACCEPTED: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  quote: { ...SAMPLE_QUOTE_STAGE.quote, decision: "accepted", decided_at: "2026-11-23T18:40:00Z", decided_name: SAMPLE_PORTAL.client.name, chosen_version: 3 },
};
export const SAMPLE_QUOTE_STAGE_REJECTED: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  options: [],
  quote: { ...SAMPLE_QUOTE_STAGE.quote, status: "rejected", decision: "rejected", decided_at: "2026-11-23T18:40:00Z", decision_note: "السعر أعلى من الميزانية." },
};
export const SAMPLE_QUOTE_STAGE_EXPIRED: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  options: [],
  quote: { ...SAMPLE_QUOTE_STAGE.quote, valid_until: "2026-11-01" },
};
/** a new version is being prepared: nothing of it reaches the client */
export const SAMPLE_QUOTE_STAGE_REVISING: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  options: [],
  quote: { ...SAMPLE_QUOTE_STAGE.quote, status: "draft", version: null, date: null, total: null, client_view: null, notes: null },
};
/** a contract made from the quote (verbal agreement) is being prepared */
export const SAMPLE_QUOTE_STAGE_CONTRACT_DRAFT: PortalQuoteData = {
  ...SAMPLE_QUOTE_STAGE,
  options: [],
  contract: { number: "C-2026-004", status: "draft" },
};
export const SAMPLE_CONTRACT_DRAFT_ACCEPTED: ContractDraft = {
  ...SAMPLE_CONTRACT_DRAFT,
  quoteAccepted: { at: "2026-11-23T18:40:00Z", name: SAMPLE_QUOTE.client.name, label: "الجزيرة" },
};

/** Accepted by the client: signing payment requested (9 days ago) and partly paid, material supply waiting for staff to request it. */
export const SAMPLE_CONTRACT_ACCEPTED: ContractDetail = {
  ...SAMPLE_CONTRACT,
  contract: { ...SAMPLE_CONTRACT.contract, status: "accepted", accepted_at: "2026-11-23T10:15:00Z", accepted_name: SAMPLE_CONTRACT.client.name, accepted_ip: "188.48.10.20", accepted_user_agent: "Mozilla/5.0 (iPhone)", signed: true },
  payments: SAMPLE_PAYMENTS.map((p, i) => ({
    ...p,
    id: `pay-${p.seq}`,
    status: i === 0 ? "requested" : "pending",
    paid_amount: i === 0 ? Math.round(p.amount / 2) : 0,
    requestable: p.due_event === "material_supply",
    // requested 9 days ago: the WhatsApp reminder says it's late
    late_days: i === 0 ? 9 : null,
  }) as ContractDetail["payments"][number]).concat([
    // the signed sheet's increase is a «تسوية الأمتار» payment, asked with the final handover (as the database does)
    { seq: SAMPLE_PAYMENTS.length + 1, id: "pay-settle", label: "تسوية الأمتار", percent: 0, amount: 517.5, due_event: "handover", status: "pending", paid_amount: 0, requestable: false, late_days: null, kind: "measurement" } as ContractDetail["payments"][number],
  ]),
  // quantity settlement: one sheet signed by the client (+517.50), one still with him
  measurements: {
    sheets: [
      { number: "MS-2026-001", status: "approved", diff_subtotal: 450, diff_total: 517.5, credit_amount: 0, refunded_at: null, client_decided_at: "2026-11-20T09:30:00Z" },
      // fewer m² than the contract: nothing charged, never sent to the client (approved internally)
      { number: "MS-2026-002", status: "approved", diff_subtotal: 0, diff_total: 0, credit_amount: 0, refunded_at: null, client_decided_at: null },
    ],
    net: 450,
    total: 517.5,
    owed: 0,
  },
  creditNotes: [{ number: "CN-2026-001", label: "MS-2026-000 — تسوية الأمتار", amount: 109.25, paid_on: "2026-11-24" }],
  // the client uploaded a transfer receipt for the rest of the signing payment; the AI read another date
  transferProofs: [
    {
      id: "tp1", target: "pay-1", amount: SAMPLE_PAYMENTS[0].amount - Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-29", reference: "FT26333K7Q",
      flags: ["date_differs"], status: "pending", reason: null, created_at: "2026-11-29T18:20:00Z", file_type: "image/jpeg",
      read: { amount: SAMPLE_PAYMENTS[0].amount - Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-28", reference: "FT26333K7Q", beneficiary_iban: "SA03**************167519", beneficiary_name: "مؤسسة لاست كوت" },
    },
    // an earlier receipt finance confirmed: its file stays reachable from the payment
    {
      id: "tp-c", target: "pay-1", amount: Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-20", reference: "FT26324A1B",
      flags: [], status: "confirmed", reason: null, recorded: true, created_at: "2026-11-20T09:10:00Z", decided_at: "2026-11-20T11:00:00Z", file_type: "application/pdf", read: null,
    },
    // a transfer finance recorded with the bank's proof attached (owner, Dec 2026)
    {
      id: "tp-s", target: "pay-1", amount: 1000, date: "2026-11-18", reference: "BANK-551", by_staff: true,
      flags: ["duplicate_reference"], status: "confirmed", reason: null, recorded: true, created_at: "2026-11-18T09:10:00Z", decided_at: "2026-11-18T09:10:00Z", file_type: "image/jpeg", read: null,
    },
    // an earlier one finance rejected this week: the client is told from the owner's WhatsApp
    { id: "tp0", target: "pay-1", amount: 5000, date: "2026-11-25", reference: null, flags: ["unreadable"], status: "rejected", reason: "الصورة ما تبيّن المبلغ، أرسل لقطة الإيصال كاملة", created_at: "2026-11-25T10:00:00Z", file_type: "image/jpeg", read: null },
  ],
};
