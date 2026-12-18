import type { PettyCashData, SubcontractorsData } from "@/lib/data/subcontractors";
import { portalAgreementValue, portalVatWords } from "@/lib/subcontractors/portal";
import { SAMPLE_AGREEMENT_VERSIONS } from "./sample-sub-agreement";

/** the cameras subcontractor's schedule: 5,550 including his VAT, paid 50 / 40 / 10 % on the order's stages */
const STAGE_DUES = [
  { seq: 1, percent: 50, amount: 2775, event: "signing" as const, stage: null, due_at: "2026-12-11T09:00:00Z" },
  { seq: 2, percent: 40, amount: 2220, event: "stage" as const, stage: "توريد الأجهزة", due_at: null },
  { seq: 3, percent: 10, amount: 555, event: "stage" as const, stage: "التسليم", due_at: null },
];

const projects = [
  { id: "k0", number: "C-2026-003", client: "شركة البناء المتقن · برج الأعمال" },
  { id: "k1", number: "C-2026-002", client: "أبو فهد · مجلس الملقا" },
  { id: "k2", number: "C-2026-005", client: "فيلا الياسمين" },
  { id: "k3", number: "C-2026-012", client: "أبو محمد العتيبي · كاميرات فيلا النرجس" },
];

export const SAMPLE_SUBS: SubcontractorsData = {
  canManage: true,
  canPay: true,
  // the bank balance typed on the home page is of 25 Nov: a payment dated before it isn't counted in it
  balanceDays: { bank: "2026-11-25", box: null },
  buyer: { legal: "مؤسسة لاست كوت", vat: "311111111111113" },
  canCancel: true,
  vatRate: 15,
  canSeeVouchers: true,
  links: [{ subcontractor_id: "s1", created_at: "2026-11-20T10:00:00Z", expires_at: "2027-02-18T21:00:00Z" }, { subcontractor_id: "s3", created_at: "2026-12-11T09:00:00Z", expires_at: "2027-03-11T21:00:00Z" }, { subcontractor_id: "s9", created_at: "2026-12-07T09:00:00Z", expires_at: "2027-03-07T21:00:00Z" }],
  projects,
  subs: [
    { id: "s1", number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", phone: "966551112222", services: ["gypsum"], iban: null, vat_number: null, notes: null, is_active: true },
    { id: "s2", number: "SC-2026-002", name: "ورشة الألوان", phone: "966553334444", services: ["exterior"], iban: null, vat_number: "300456789100003", vat_since: "2026-12-01", notes: null, is_active: true },
    { id: "s3", number: "SC-2026-003", name: "مؤسسة عدسة رؤيا الأمنية", phone: "966554445555", services: [], iban: "SA4420000001234567891234", vat_number: "310123456700003", vat_since: "2026-01-01", notes: null, is_active: true },
  ],
  agreements: [
    {
      id: "g1", subcontractor_id: "s1", contract_id: "k0", scope: "تركيب أسقف الدور الأرضي", basis: "per_m2", rate: 15, quantity_m2: 400, schedule: "weekly", status: "active", auto_progress: false,
      // sent for his signature; he wrote a remark instead (piece 5ب, the same story on his page and the print)
      number: "SA-2026-001", supplies: "us", starts_on: "2026-11-20", ends_on: "2026-12-20", created_at: "2026-11-19T08:00:00Z", versions: SAMPLE_AGREEMENT_VERSIONS.g1, changed: [],
      // the project is handed to its client on 18 Dec: his end on the 20th is warned when sent (Munira ق2)
      delivery: "2026-12-18",
      // his warranty follows the project's (piece 4c): running project, not handed over yet (as on his page)
      warranty: { months: 6, handover_on: null, ends_on: null },
      work: [
        { id: "w1", work_date: "2026-11-21", quantity_m2: 120, percent: null, amount: 1800, note: null, auto: false },
        { id: "w2", work_date: "2026-11-22", quantity_m2: 160, percent: null, amount: 2400, note: "الصالة والممر، تقفيل الألواح", auto: false },
      ],
      // he confirmed it from his page (piece 5أ)
      payments: [{ id: "p1", number: "SP-2026-001", paid_on: "2026-11-22", amount: 1800, method: "transfer", reference: "FT-88124", proof: true,
        ack: { status: "received", received_at: "2026-12-17T18:14:00Z", reported_at: null, note: null, user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" } }],
      // the same transfer entered twice by mistake: the owner cancelled the second (counted nowhere)
      // he had confirmed it before it was cancelled (piece 5أ: «كان أكّد استلامه»)
      voids: [{ id: "v1", number: "SP-2026-003", paid_on: "2026-11-22", amount: 1800, method: "transfer", reason: "مكرر، نفس حوالة SP-2026-001", cancelled_at: "2026-11-23", received_at: "2026-11-22T18:00:00Z" }],
    },
    { id: "g2", subcontractor_id: "s2", contract_id: "k2", scope: "دهان الواجهات بالرش", basis: "lump", rate: 9000, quantity_m2: null, schedule: "progress", status: "active", auto_progress: true, review: "AD-2026-001",
      // a draft never sent: the price's VAT basis is still open, so it can't go for signature (piece 5ب)
      number: "SA-2026-002", supplies: "sub", starts_on: "2026-12-01", ends_on: "2026-12-31", created_at: "2026-12-14T08:00:00Z", versions: SAMPLE_AGREEMENT_VERSIONS.g2, changed: [],
      // registered in December, after this work: his work before it carries no VAT; the price's basis waits for the owner
      vat: { rate: 15, inclusive: true, since: "2026-12-01" }, vat_review: true, work: [{ id: "w3", work_date: "2026-11-10", quantity_m2: null, percent: 50, amount: 4500, note: "تلقائي من تقدم المشروع: 50%", auto: true }], payments: [] },
    // an items order (cameras): his quote's terms 50 / 40 / 10 on the order's stages, at the quote's cost 5,550 (his VAT within it)
    { id: "g3", subcontractor_id: "s3", contract_id: "k3", scope: "كاميرات وأنظمة أمنية", basis: "lump", rate: 5550, quantity_m2: null, schedule: "stages", status: "active", auto_progress: false,
      // signed on his page on 11 Dec; staff moved its end date after that (piece 5ب: «عُدّلت بعد توقيعه»)
      number: "SA-2026-003", supplies: "sub", starts_on: "2026-12-11", ends_on: "2026-12-31", created_at: "2026-12-11T08:00:00Z", versions: SAMPLE_AGREEMENT_VERSIONS.g3, changed: [{ field: "ends_on", from: "2026-12-25", to: "2026-12-31" }],
      vat: { rate: 15, inclusive: true, since: "2026-01-01" },
      // his payment of 2,775 including his VAT: 2,413.04 + 361.96
      work: [{ id: "w4", work_date: "2026-12-11", quantity_m2: null, percent: 50, amount: 2775, net: 2413.04, vat: 361.96, note: "الدفعة 1 · عند الموافقة على العرض", auto: true }],
      // entered after the piece was published, no answer yet: «بانتظار تأكيده» (Sara, 5أ)
      payments: [{ id: "p2", number: "SP-2026-002", paid_on: "2026-12-12", amount: 2775, method: "transfer", reference: "FT-90311", proof: true, vat: 361.96, invoice_number: "F-4471", invoice_vat: 361.96, invoice_review: true, invoice_vat_now: 320.87, created_at: "2026-12-17T09:00:00Z" }],
      dues: STAGE_DUES },
  ],
};

/**
 * The list's preview (Sara, Dec 2026): more than six subcontractors, one stage payment fell due,
 * one paid ahead, one stopped still owed money, one stopped and settled, one with no agreement yet;
 * read on 15 Dec, so the weekly / by-progress ones with no payment for a while read «late».
 */
export const SAMPLE_SUB_LIST: SubcontractorsData = {
  ...SAMPLE_SUBS,
  today: "2026-12-15",
  allProjects: true,
  // the owner's view: a waiting deduction is his to decide (Sara: «بانتظار موافقتك»)
  decideBackcharges: true,
  projectLinks: { contracts: true, projects: true },
  subs: [
    ...SAMPLE_SUBS.subs,
    { id: "s4", number: "SC-2026-004", name: "مؤسسة البناء السريع", phone: "966556667777", services: ["gypsum"], iban: "SA4710000009876543210987", vat_number: null, notes: null, is_active: false },
    { id: "s5", number: "SC-2026-005", name: "ورشة الدقة للدهانات", phone: "966557778888", services: ["interior"], iban: null, vat_number: "300765432100003", vat_since: "2026-12-11", notes: null, is_active: true },
    { id: "s6", number: "SC-2026-006", name: "مؤسسة الزخرفة الحديثة", phone: "966558889999", services: ["interior"], iban: null, vat_number: null, notes: null, is_active: true },
    { id: "s7", number: "SC-2026-007", name: "شركة الأمان للأنظمة", phone: "966559990000", services: [], iban: null, vat_number: "310987654300003", vat_since: "2026-01-01", notes: null, is_active: true },
    { id: "s8", number: "SC-2026-008", name: "مقاول الجبس القديم", phone: null, services: ["gypsum"], iban: null, vat_number: null, notes: null, is_active: false },
    // the maintenance preview's painter on Abu Fahd's project (piece 4هـ-2)
    { id: "s9", number: "SC-2026-009", name: "ورشة اللمسة للدهانات", phone: "966550001199", services: ["interior"], iban: null, vat_number: null, notes: null, is_active: true },
    // paid in full, then a repair he declined cost more than was left: he owes us back (Sara, 4هـ-2: «لنا عنده»)
    { id: "s10", number: "SC-2026-010", name: "مؤسسة الواجهة للدهانات", phone: "966550001288", services: ["exterior"], iban: null, vat_number: null, notes: null, is_active: true },
    // piece 5ج-2 (Abdulaziz's example A): his agreement closed with an advance carrying VAT; he gave it back, his credit note is expected
    { id: "s14", number: "SC-2026-014", name: "مؤسسة الجبس الحديث", phone: "966550001414", services: ["gypsum"], iban: null, vat_number: "300000000000003", vat_since: "2026-10-01", notes: null, is_active: true },
  ],
  agreements: [
    ...SAMPLE_SUBS.agreements,
    { id: "g4", subcontractor_id: "s4", contract_id: "k0", scope: "تركيب قواطع الدور الأول", basis: "lump", rate: 3000, quantity_m2: null, schedule: "weekly", status: "closed", auto_progress: false,
      warranty: { months: 6, handover_on: null, ends_on: null },
      work: [{ id: "w5", work_date: "2026-11-28", quantity_m2: null, percent: 40, amount: 1200, note: null, auto: false }], payments: [] },
    { id: "g5", subcontractor_id: "s5", contract_id: "k2", scope: "دهان داخلي للمجلس", basis: "per_m2", rate: 10, quantity_m2: 300, schedule: "weekly", status: "active", auto_progress: false,
      // registered on 11 Dec, after this work; per m² before VAT, fixed by his voucher of 12 Dec
      vat: { rate: 15, inclusive: false, since: "2026-12-11" },
      work: [{ id: "w6", work_date: "2026-12-10", quantity_m2: 200, percent: null, amount: 2000, note: null, auto: false }],
      // 2,000 of work before his registration + 1,000 paid ahead after it: 130.43 VAT, his invoice not in yet
      // he says this cash didn't reach him in full (piece 5أ)
      payments: [{ id: "p3", number: "SP-2026-004", paid_on: "2026-12-12", amount: 3000, method: "cash", reference: null, vat: 130.43, invoice_number: null,
        ack: { status: "reported", received_at: null, reported_at: "2026-12-13T07:40:00Z", note: "المبلغ ناقص 500", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36" } }] },
    { id: "g7", subcontractor_id: "s7", contract_id: "k3", scope: "إنتركم وبوابة", basis: "lump", rate: 4000, quantity_m2: null, schedule: "stages", status: "active", auto_progress: false,
      vat: { rate: 15, inclusive: true, since: "2026-01-01" },
      // the advance fell due on Sunday 13 Dec: paid on Thursday 17 (piece 4d)
      work: [{ id: "w7", work_date: "2026-12-13", quantity_m2: null, percent: 30, amount: 1200, note: "الدفعة 1 · عند الموافقة على العرض", auto: true }], payments: [],
      dues: [
        { seq: 1, percent: 30, amount: 1200, event: "signing" as const, stage: null, due_at: "2026-12-13T09:00:00Z" },
        { seq: 2, percent: 70, amount: 2800, event: "stage" as const, stage: "التسليم", due_at: null },
      ] },
    // Abu Fahd's interior paint (the maintenance preview's story): he declined two warranty repairs; MR-2026-011 was
    // taken off him (300.00, the owner's own), MR-2026-014 (480.00) waits for the owner (piece 4هـ-2)
    { id: "g9", subcontractor_id: "s9", contract_id: "k1", scope: "دهانات داخلية للمجلس", basis: "per_m2", rate: 15, quantity_m2: 300, schedule: "weekly", status: "closed", auto_progress: false,
      warranty: { months: 6, handover_on: "2026-10-08", ends_on: "2027-04-08" },
      work: [{ id: "w9", work_date: "2026-09-28", quantity_m2: 300, percent: null, amount: 4500, note: null, auto: false }],
      payments: [{ id: "p5", number: "SP-2026-008", paid_on: "2026-10-02", amount: 3500, method: "transfer", reference: "FT-70002" }],
      backcharges: [
        { id: "bc1", amount: 300, status: "approved", note: null, request: "MR-2026-011", on: "2026-12-07", cancelled_on: null, cancel_reason: null, auto: true },
        { id: "bc2", amount: 480, status: "pending", note: "يومين عامل × 180 + مواد 120", request: "MR-2026-014", on: null, created_on: "2026-12-15", cancelled_on: null, cancel_reason: null, auto: false },
        // taken off and given back (MR-2026-010: the crack came from the wall itself, not his paint)
        { id: "bc3", amount: 60, status: "cancelled", note: null, request: "MR-2026-010", on: "2026-11-20", cancelled_on: "2026-11-24", cancel_reason: "الشق من الجدار نفسه، مو من الدهان", auto: true },
      ] },
    { id: "g10", subcontractor_id: "s10", contract_id: "k1", scope: "دهان خارجي لسور المجلس", basis: "lump", rate: 1200, quantity_m2: null, schedule: "weekly", status: "closed", auto_progress: false,
      warranty: { months: 6, handover_on: "2026-10-08", ends_on: "2027-04-08" },
      work: [{ id: "w10", work_date: "2026-09-30", quantity_m2: null, percent: 100, amount: 1200, note: null, auto: false }],
      payments: [{ id: "p10", number: "SP-2026-009", paid_on: "2026-10-05", amount: 1200, method: "transfer", reference: "FT-70031" }],
      backcharges: [{ id: "bc10", amount: 180, status: "approved", note: "يوم عامل 120 + مواد 60", request: null, on: "2026-12-03", cancelled_on: null, cancel_reason: null, auto: true }],
      // piece 5ج-1: the repair was taken off after he was paid in full, so he owed us 180.00; he gave back 100.00 (80.00 left)
      receipts: [
        { id: "r10", number: "SR-2026-001", received_on: "2026-12-10", amount: 100, method: "cash", reference: null, about: "repair", status: "live", cancel_reason: null, cancelled_on: null, proof: false, created_at: "2026-12-10T09:20:00Z" },
        // entered twice by mistake, cancelled the next day
        { id: "r11", number: "SR-2026-002", received_on: "2026-12-10", amount: 100, method: "cash", reference: null, about: "repair", status: "cancelled", cancel_reason: "سُجّل مرتين", cancelled_on: "2026-12-11", proof: false, created_at: "2026-12-10T09:25:00Z" },
      ] },
    // 400 m² × 15 before VAT; a measurement sheet cut it to 380 m² after his voucher of 6,900.00 (F-1207, VAT 900.00):
    // 5,700 + 855 = 6,555 earned, closed, he gave back 345.00 → his credit note for 45.00 is expected (300 + 45)
    { id: "g14", subcontractor_id: "s14", contract_id: "k1", scope: "أسقف جبس للمجلس", basis: "per_m2", rate: 15, quantity_m2: 380, schedule: "weekly", status: "closed", auto_progress: false,
      vat: { rate: 15, inclusive: false, since: "2026-10-01" },
      work: [{ id: "w14", work_date: "2026-11-24", quantity_m2: 380, percent: null, amount: 6555, net: 5700, vat: 855, note: null, auto: false }],
      payments: [{ id: "p14", number: "SP-2026-012", paid_on: "2026-12-02", amount: 6900, method: "transfer", reference: "FT-88120", vat: 900, invoice_number: "F-1207", invoice_vat: 900, invoice_date: "2026-12-02", invoice_file: true, created_at: "2026-12-02T08:00:00Z" }],
      receipts: [{ id: "r14", number: "SR-2026-003", received_on: "2026-12-14", amount: 345, method: "transfer", reference: "FT-91240", about: "refund", status: "live", cancel_reason: null, cancelled_on: null, proof: true, created_at: "2026-12-14T10:00:00Z" }],
      credit_due: { vat: 45, net: 300, payment_id: "p14", invoice_number: "F-1207", invoice_date: "2026-12-02" },
      // recorded with a wrong number and removed the same day: the expected note stands
      credit_notes: [{ id: "cn1", payment_id: "p14", number: "CN-0041", date: "2026-12-15", net: 300, vat: 45, file: true, invoice_number: "F-1207", removed: true, removed_on: "2026-12-15", removed_reason: "رقم الإشعار غلط", closedQuarter: null }] },
    // a finished project handed over in October: his warranty runs; the repair on C-2026-002 names him (maintenance preview)
    { id: "g8", subcontractor_id: "s8", contract_id: "k1", scope: "أسقف جبس المجلس", basis: "lump", rate: 2500, quantity_m2: null, schedule: "weekly", status: "closed", auto_progress: false,
      warranty: { months: 6, handover_on: "2026-10-08", ends_on: "2027-04-08" },
      work: [{ id: "w8", work_date: "2026-10-01", quantity_m2: null, percent: 100, amount: 2500, note: null, auto: false }],
      payments: [{ id: "p4", number: "SP-2026-007", paid_on: "2026-10-05", amount: 2500, method: "transfer", reference: "FT-70001" }] },
  ],
};

export const SAMPLE_PETTY: PettyCashData = {
  // the box now = the home page's (1,850)
  boxNow: 1850,
  balances: null,
  // a top-up the owner cancelled (cash sheet piece 3): struck on Saad's card with its reason
  voids: [{ id: "v1", account_id: "a2", kind: "topup", entry_date: "2026-11-22", amount: 300, number: "CU-2026-003", reason: "انسجّلت مرتين", cancelled_at: "2026-11-23T08:00:00Z" }],
  written: { bank: "2026-11-15", box: "2026-11-15" },
  canCancel: true,
  userId: "u1",
  canFinance: true,
  canManage: true,
  aiEnabled: true,
  projects,
  members: [{ id: "u1", name: "صالح العتيبي" }, { id: "u2", name: "أحمد سالم · مشرف" }, { id: "u3", name: "سعد الحربي · فني" }],
  accounts: [
    { id: "a1", name: "عهدة المشرف أحمد", holder_id: "u2", holder: "أحمد سالم · مشرف", is_active: true },
    { id: "a2", name: "عهدة سعد", holder_id: "u3", holder: "سعد الحربي · فني", is_active: true },
  ],
  entries: [
    // Saad: 500 from the box, 700 spent → we owe him 200 (the home page's line)
    { id: "e5", account_id: "a2", kind: "expense", entry_date: "2026-11-23", amount: 700, contract_id: "k0", description: "دهان ومستلزمات عاجلة", supplier_name: "محل العمران", has_receipt: true, ai_extracted: false, cash_side: null, number: null, balance_before: null },
    { id: "e4", account_id: "a2", kind: "topup", entry_date: "2026-11-23", amount: 500, contract_id: null, description: "تعبئة", supplier_name: null, has_receipt: false, ai_extracted: false, cash_side: "cash", number: "CU-2026-002", balance_before: 0 },
    { id: "e3", account_id: "a1", kind: "expense", entry_date: "2026-11-22", amount: 85, contract_id: "k0", description: "شريط لاصق ونايلون حماية", supplier_name: "محل العمران", has_receipt: true, ai_extracted: true, cash_side: null, number: null, balance_before: null },
    { id: "e2", account_id: "a1", kind: "expense", entry_date: "2026-11-21", amount: 240, contract_id: "k0", description: "نقل ألواح بالونيت", supplier_name: null, has_receipt: true, ai_extracted: false, cash_side: null, number: null, balance_before: null },
    { id: "e1", account_id: "a1", kind: "topup", entry_date: "2026-11-20", amount: 1000, contract_id: null, description: "تعبئة أسبوعية", supplier_name: null, has_receipt: false, ai_extracted: false, cash_side: "bank", number: "CU-2026-001", balance_before: 0 },
  ],
};

// --- the subcontractor's account (statement, voucher, his own page) ---------------------
import type { SubReceiptDoc, SubStatementDoc, SubVoucherDoc } from "@/lib/data/subcontractors";
import type { SubPortalAgreement, SubPortalData } from "@/lib/sub-portal";
import { subStatement } from "@/lib/subcontractors/statement";

const subAgreements = [{ id: "g1", contract: "C-2026-003", client: "شركة البناء المتقن · برج الأعمال", scope: "تركيب أسقف الدور الأرضي" }];
const subWork = SAMPLE_SUBS.agreements[0].work.map((w) => ({ ...w, agreement_id: "g1" }));
const subPays = SAMPLE_SUBS.agreements[0].payments.map(({ ack, ...p }) => ({ ...p, agreement_id: "g1", received_at: ack?.status === "received" ? ack.received_at : null }));
// the cancelled SP-2026-003: a line that moves nothing, like the real statement and page
const subVoids = (SAMPLE_SUBS.agreements[0].voids ?? []).map(({ number, paid_on, cancelled_at }) => ({ agreement_id: "g1", number, paid_on, cancelled_at }));

export const SAMPLE_SUB_STATEMENT: SubStatementDoc = {
  sub: { number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", phone: "966551112222", iban: "SA0380000000608010167519", vat_number: null },
  statement: subStatement(subAgreements, subWork, subPays, subVoids),
  agreements: [{ contract: "C-2026-003", client: "شركة البناء المتقن · برج الأعمال", scope: "تركيب أسقف الدور الأرضي", agreed: 6000, earned: 4200, paid: 1800 }],
  today: "2026-11-25",
};

export const SAMPLE_SUB_VOUCHER: SubVoucherDoc = {
  // his account on C-2026-003 when it was paid: the work recorded up to that day, nothing paid before
  voucher: { number: "SP-2026-001", paid_on: "2026-11-22", amount: 1800, method: "transfer", reference: "FT-88124", note: null,
    earned_then: subWork.filter((w) => w.work_date <= "2026-11-22").reduce((s, w) => s + w.amount, 0), paid_before: 0,
    // he confirmed it from his page (piece 5أ): printed in his box above his signature line
    received_at: "2026-12-17T18:14:00Z" },
  sub: { number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", iban: "SA0380000000608010167519" },
  agreement: { contract: "C-2026-003", client: "شركة البناء المتقن · برج الأعمال", scope: "تركيب أسقف الدور الأرضي" },
};

// a voucher of a VAT-registered subcontractor: his VAT within it and his tax invoice number (piece 2b)
export const SAMPLE_SUB_VOUCHER_VAT: SubVoucherDoc = {
  voucher: { number: "SP-2026-002", paid_on: "2026-12-12", amount: 2775, method: "transfer", reference: "FT-90311", note: null,
    earned_then: 2775, paid_before: 0, vat: 361.96, taxable: 2775, rate: 15, invoice_number: "F-4471", earned_vat: true },
  sub: { number: "SC-2026-003", name: "مؤسسة عدسة رؤيا الأمنية", iban: "SA4420000001234567891234", vat_number: "310123456700003" },
  agreement: { contract: "C-2026-012", client: "أبو محمد العتيبي · كاميرات فيلا النرجس", scope: "كاميرات وأنظمة أمنية", schedule: "stages" },
};

// part of it taxable (Sara, round 2): 2,000 of work before his registration + 1,000 paid ahead after it
export const SAMPLE_SUB_VOUCHER_PART: SubVoucherDoc = {
  voucher: { number: "SP-2026-004", paid_on: "2026-12-12", amount: 3000, method: "cash", reference: null, note: null,
    earned_then: 2000, paid_before: 0, vat: 130.43, taxable: 1000, rate: 15, invoice_number: null, earned_vat: false },
  sub: { number: "SC-2026-005", name: "ورشة الدقة للدهانات", iban: null, vat_number: "300765432100003" },
  agreement: { contract: "C-2026-005", client: "أبو خالد · فيلا الياسمين", scope: "دهان داخلي للمجلس" },
};

// the heaviest voucher to print (Sara, round 3): part taxable, a transfer, his invoice, his IBAN, a two-line note
export const SAMPLE_SUB_VOUCHER_HEAVY: SubVoucherDoc = {
  // its own subcontractor and project (Sara, round 4): registered half way, so 5,000 of the work carries no VAT
  voucher: { number: "SP-2026-008", paid_on: "2026-12-14", amount: 12500, method: "transfer", reference: "FT-99120-4471-RJHI",
    note: "دفعة عن أعمال الأسقف والجدران في الدور الأرضي والدور الأول، تشمل تركيب الإضاءة المخفية والمعالجات حول فتحات التكييف حسب المتفق عليه",
    earned_then: 14000, paid_before: 1500, vat: 978.26, taxable: 7500, rate: 15, invoice_number: "INV/2026/00418-B", invoice_date: "2026-12-11", earned_vat: true },
  sub: { number: "SC-2026-009", name: "مؤسسة الإتقان المتكاملة للتجارة والمقاولات العامة", iban: "SA4710000009876543210987", vat_number: "311234567800003" },
  agreement: { contract: "C-2026-014", client: "أبو سلطان القحطاني · فيلا الملقا", scope: "أسقف جبس وإضاءة مخفية للدورين" },
};

/** his page's agreement with its value and words worked out by the page's own rules (piece 2d) */
const PAGE_TODAY = "2026-12-16";
const onPage = <G extends Omit<SubPortalAgreement, "agreed" | "words">>(g: G, sub: SubPortalData["subcontractor"], rate = 15): G & Pick<SubPortalAgreement, "agreed" | "words"> =>
  ({ ...g, agreed: portalAgreementValue(g, sub, rate, PAGE_TODAY), words: portalVatWords(g, sub, PAGE_TODAY) });
const UNREGISTERED = { number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", vat_number: null, vat_since: null, vat_since_estimated: false };
const BUYER = { name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", vat_number: "311111111111113", cr_number: "7012345678", address: "حي النرجس، طريق الملك فهد", city: "الرياض" };

export const SAMPLE_SUB_PAGE: SubPortalData = {
  org: { name: "مؤسسة لاست كوت", legal_name: null, phone: "966500000000", brand: { primary: "#B5653E" } },
  subcontractor: UNREGISTERED,
  vat_rate: 15,
  buyer: BUYER,
  expires_at: "2027-02-18T21:00:00Z",
  today: PAGE_TODAY,
  agreements: [onPage({
    id: "g1", contract: "C-2026-003", client: "شركة البناء المتقن · برج الأعمال", city: "الرياض", district: "النرجس", scope: "تركيب أسقف الدور الأرضي", basis: "per_m2", rate: 15, quantity_m2: 400,
    schedule: "weekly", status: "active", created_at: "2026-11-20T10:00:00Z", price_includes_vat: false, vat_review: false,
    // his agreement waits for his signature (piece 5ب): no warranty line until he signs it
    number: "SA-2026-001", sign: { status: "sent", version: 1, sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, remarked: true }, changed: [], warranty: null,
    work: subWork.map(({ work_date, quantity_m2, percent, amount }) => ({ work_date, quantity_m2, percent, amount, net: amount, vat: 0, note: null })),
    payments: subPays.map(({ number, paid_on, amount, method, proof }) => ({ number, paid_on, amount, method, proof: !!proof, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false })),
    voids: (SAMPLE_SUBS.agreements[0].voids ?? []).map(({ number, paid_on, amount, cancelled_at }) => ({ number, paid_on, amount, cancelled_at })),
  }, UNREGISTERED)],
  statement: subStatement(subAgreements, subWork.map((w) => ({ ...w, note: null })), subPays, subVoids),
};

/** his page when his agreement is paid by the order's stages (an items order) */
const CAMERAS = { number: "SC-2026-003", name: "مؤسسة عدسة رؤيا الأمنية", vat_number: "310123456700003", vat_since: "2026-01-01", vat_since_estimated: false };
export const SAMPLE_SUB_PAGE_STAGES: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  subcontractor: CAMERAS,
  agreements: [onPage({
    id: "g3", contract: "C-2026-012", client: "أبو محمد العتيبي · كاميرات فيلا النرجس", city: "الرياض", district: "النرجس", scope: "كاميرات وأنظمة أمنية", basis: "lump", rate: 5550, quantity_m2: null,
    schedule: "stages", status: "active", created_at: "2026-12-11T09:00:00Z", price_includes_vat: true, vat_review: false,
    // signed (piece 5ب): his warranty line comes back, with the months he signed
    number: "SA-2026-003", sign: { status: "signed", version: 1, sent_at: "2026-12-11T10:00:00Z", signed_at: "2026-12-11T18:30:00Z", signed_name: "فهد العتيبي", remarked: false }, changed: [{ field: "ends_on", from: "2026-12-25", to: "2026-12-31" }], warranty: { months: 12, handover_on: null, ends_on: null },
    work: [{ work_date: "2026-12-11", quantity_m2: null, percent: 50, amount: 2775, net: 2413.04, vat: 361.96, note: null }],
    payments: [{ number: "SP-2026-002", paid_on: "2026-12-12", amount: 2775, method: "transfer", proof: true, vat: 361.96, taxable: 2775, invoice_number: "F-4471", invoice_date: "2026-12-12", estimated: false }],
    dues: STAGE_DUES,
  }, CAMERAS)],
  // the statement from the agreement's own lines (with their VAT), as his page builds it
  statement: subStatement(
    [{ id: "g3", contract: "C-2026-012", client: "أبو محمد العتيبي · كاميرات فيلا النرجس", scope: "كاميرات وأنظمة أمنية", stages: true }],
    [{ work_date: "2026-12-11", quantity_m2: null, percent: 50, amount: 2775, vat: 361.96, note: null, agreement_id: "g3", due: { seq: 1, event: "signing", stage: null } }],
    [{ number: "SP-2026-002", paid_on: "2026-12-12", amount: 2775, method: "transfer", vat: 361.96, estimated: false, agreement_id: "g3" }],
  ),
};

/** a VAT-registered subcontractor's page (piece 2d, Abdulaziz's example A): 400 m² × 15 before VAT */
const PLASTER = { number: "SC-2026-014", name: "مؤسسة الجبس الحديث", vat_number: "300000000000003", vat_since: "2026-10-01", vat_since_estimated: false };
const vatWork = [
  { work_date: "2026-11-26", quantity_m2: 150, percent: null, amount: 2587.5, net: 2250, vat: 337.5, note: null },
  { work_date: "2026-12-01", quantity_m2: 100, percent: null, amount: 1725, net: 1500, vat: 225, note: null },
  { work_date: "2026-12-06", quantity_m2: 150, percent: null, amount: 2587.5, net: 2250, vat: 337.5, note: null },
];
const vatPays = [
  { number: "SP-2026-010", paid_on: "2026-12-02", amount: 3000, method: "transfer", proof: false, vat: 391.3, taxable: 3000, invoice_number: "INV-7781", invoice_date: "2026-12-02", estimated: false },
  { number: "SP-2026-011", paid_on: "2026-12-11", amount: 3900, method: "transfer", proof: false, vat: 508.7, taxable: 3900, invoice_number: null, invoice_date: null, estimated: true },
];
export const SAMPLE_SUB_PAGE_VAT: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  subcontractor: PLASTER,
  agreements: [onPage({
    id: "g7", contract: "C-2026-008", client: "أبو سلطان القحطاني · فيلا الملقا", city: "الرياض", district: "الملقا", scope: "أسقف جبس للدورين", basis: "per_m2", rate: 15, quantity_m2: 400,
    schedule: "weekly", status: "active", created_at: "2026-11-24T09:00:00Z", price_includes_vat: false, vat_review: false,
    work: vatWork, payments: vatPays,
  }, PLASTER)],
  statement: subStatement(
    [{ id: "g7", contract: "C-2026-008", client: "أبو سلطان القحطاني · فيلا الملقا", scope: "أسقف جبس للدورين" }],
    vatWork.map((w) => ({ ...w, agreement_id: "g7" })),
    vatPays.map((p) => ({ ...p, agreement_id: "g7" })),
  ),
};

/** registered after part of his work (example B): 200 m² before his registration, then 3,000 paid in cash */
const PAINTER = { number: "SC-2026-005", name: "ورشة الدقة للدهانات", vat_number: "300765432100003", vat_since: "2026-12-11", vat_since_estimated: false };
const regWork = [{ work_date: "2026-12-10", quantity_m2: 200, percent: null, amount: 2000, net: 2000, vat: 0, note: null }];
const regPays = [{ number: "SP-2026-004", paid_on: "2026-12-12", amount: 3000, method: "cash", proof: false, vat: 130.43, taxable: 1000, invoice_number: null, invoice_date: null, estimated: true }];
export const SAMPLE_SUB_PAGE_BEFORE_REG: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  subcontractor: PAINTER,
  agreements: [onPage({
    id: "g5", contract: "C-2026-005", client: "أبو خالد · فيلا الياسمين", city: "الرياض", district: "الياسمين", scope: "دهان داخلي للمجلس", basis: "per_m2", rate: 10, quantity_m2: 300,
    schedule: "weekly", status: "active", created_at: "2026-12-01T09:00:00Z", price_includes_vat: false, vat_review: false,
    work: regWork, payments: regPays,
  }, PAINTER)],
  statement: subStatement(
    [{ id: "g5", contract: "C-2026-005", client: "أبو خالد · فيلا الياسمين", scope: "دهان داخلي للمجلس" }],
    regWork.map((w) => ({ ...w, agreement_id: "g5" })),
    regPays.map((p) => ({ ...p, agreement_id: "g5" })),
  ),
};

/** the staff statement of the VAT-registered subcontractor (example A): the same rows as his page */
export const SAMPLE_SUB_STATEMENT_VAT: SubStatementDoc = {
  sub: { number: PLASTER.number, name: PLASTER.name, phone: "966552223333", iban: null, vat_number: PLASTER.vat_number },
  statement: SAMPLE_SUB_PAGE_VAT.statement,
  agreements: SAMPLE_SUB_PAGE_VAT.agreements.map((g) => ({
    contract: g.contract, client: g.client, scope: g.scope, agreed: g.agreed, vat: g.words.value,
    earned: g.work.reduce((a, w) => a + w.amount, 0), paid: g.payments.reduce((a, p) => a + p.amount, 0),
  })),
  today: "2026-12-16",
};

/** the statement of the one registered after part of his work (example B) */
export const SAMPLE_SUB_STATEMENT_BEFORE_REG: SubStatementDoc = {
  sub: { number: PAINTER.number, name: PAINTER.name, phone: "966557778888", iban: null, vat_number: PAINTER.vat_number },
  statement: SAMPLE_SUB_PAGE_BEFORE_REG.statement,
  agreements: SAMPLE_SUB_PAGE_BEFORE_REG.agreements.map((g) => ({
    contract: g.contract, client: g.client, scope: g.scope, agreed: g.agreed, vat: g.words.value,
    earned: g.work.reduce((a, w) => a + w.amount, 0), paid: g.payments.reduce((a, p) => a + p.amount, 0),
  })),
  today: "2026-12-16",
};

/** The list / his page without a WhatsApp phone (piece 4a, Sara): `?phone=none` = SC-2026-005 has none and SC-2026-007 an old landline. */
export function subsWithPhones(phone: string | undefined): typeof SAMPLE_SUB_LIST {
  if (phone !== "none") return SAMPLE_SUB_LIST;
  return { ...SAMPLE_SUB_LIST, subs: SAMPLE_SUB_LIST.subs.map((s) => (s.number === "SC-2026-005" ? { ...s, phone: null } : s.number === "SC-2026-007" ? { ...s, phone: "0114567890" } : s)) };
}

/**
 * `?link=soon|lastday|expired` on a subcontractor's preview page (Sara, round 2 of piece 4): his page link
 * ending in five days, ending tonight (Riyadh), or ended — relative to now, as the card reads the clock.
 * The link is extended by every work or payment recorded for him, so his movements are moved back to 90
 * days before that end (Sara, round 3): the preview never contradicts the rule.
 */
type Movable = { subcontractor_id: string; work?: { work_date: string }[]; payments?: { paid_on: string }[]; voids?: { paid_on: string; cancelled_at: string }[] };
export function withLinkState<T extends { subs: { id: string }[]; agreements: Movable[]; links?: { subcontractor_id: string; created_at: string; expires_at: string }[] }>(data: T, state: string | undefined, subId: string): T {
  if (state !== "soon" && state !== "lastday" && state !== "expired") return data;
  const DAY = 86_400_000;
  const now = Date.now();
  // Riyadh midnight after today = 21:00 UTC of the Riyadh date (no DST)
  const riyadh = new Date(now + 3 * 3600_000);
  riyadh.setUTCHours(0, 0, 0, 0);
  const end = riyadh.getTime() + 21 * 3600_000;
  const exp = state === "lastday" ? end : state === "soon" ? end + 5 * DAY : end - 10 * DAY;
  const lastMove = new Date(exp - 91 * DAY + 3 * 3600_000).toISOString().slice(0, 10);
  const own = data.agreements.filter((g) => g.subcontractor_id === subId);
  const days = own.flatMap((g) => [...(g.work ?? []).map((w) => w.work_date), ...(g.payments ?? []).map((p) => p.paid_on), ...(g.voids ?? []).map((v) => v.cancelled_at.slice(0, 10))]);
  const latest = days.sort().at(-1);
  const shift = latest ? Math.round((Date.parse(latest) - Date.parse(lastMove)) / DAY) : 0;
  const back = (d: string) => new Date(Date.parse(d.slice(0, 10)) - shift * DAY).toISOString().slice(0, 10);
  const agreements = data.agreements.map((g) =>
    g.subcontractor_id !== subId || shift <= 0
      ? g
      : {
          ...g,
          ...(g.work ? { work: g.work.map((w) => ({ ...w, work_date: back(w.work_date) })) } : {}),
          ...(g.payments ? { payments: g.payments.map((p) => ({ ...p, paid_on: back(p.paid_on) })) } : {}),
          ...(g.voids ? { voids: g.voids.map((v) => ({ ...v, paid_on: back(v.paid_on), cancelled_at: back(v.cancelled_at) })) } : {}),
        },
  );
  return { ...data, agreements, links: [{ subcontractor_id: subId, created_at: new Date(exp - 91 * DAY).toISOString(), expires_at: new Date(exp).toISOString() }] };
}

/**
 * `?pay=mixed` (Sara, 4d): work of Sunday 13 Dec for him (3,000, paid Thursday 17) beside what is late;
 * `?pay=today`: the same read on that Thursday — «يُصرف اليوم».
 */
export function withPayState<T extends { today?: string; agreements: { subcontractor_id: string; status?: string; work?: { id: string; work_date: string; quantity_m2: number | null; percent: number | null; amount: number; note: string | null; auto: boolean }[] }[] }>(data: T, state: string | undefined, subId: string): T {
  if (state !== "mixed" && state !== "today") return data;
  let added = false;
  const agreements = data.agreements.map((g) => {
    if (added || g.subcontractor_id !== subId || !g.work) return g;
    added = true;
    return { ...g, work: [...g.work, { id: "w-pay", work_date: "2026-12-13", quantity_m2: 200, percent: null, amount: 3000, note: null, auto: false }] };
  });
  return { ...data, agreements, ...(state === "today" ? { today: "2026-12-17" } : {}) };
}

/** his page with warranty requests sent to him (piece 4هـ-1) */
const mph = (c: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="${c}"/></svg>`)}`;
// one story with the maintenance and subcontractors' previews (Sara, 4هـ-2): «ورشة اللمسة للدهانات» (SC-2026-009) painted
// Abu Fahd's majlis (C-2026-002), handed over on 8 Oct — every request is on that work. He declined MR-2026-011 and
// our team fixed it for 300.00, taken off him; one taken off by mistake (60.00) was given back.
const PAINT_SUB = { number: "SC-2026-009", name: "ورشة اللمسة للدهانات", vat_number: null, vat_since: null, vat_since_estimated: false };
const MAJLIS = onPage({
  id: "g9", contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", city: "الرياض", district: "الملقا", scope: "دهانات داخلية للمجلس", basis: "per_m2" as const, rate: 15, quantity_m2: 300,
  schedule: "weekly" as const, status: "closed" as const, created_at: "2026-09-20T10:00:00Z", price_includes_vat: false, vat_review: false,
  work: [{ work_date: "2026-09-28", quantity_m2: 300, percent: null, amount: 4500, net: 4500, vat: 0, note: null }],
  payments: [{ number: "SP-2026-008", paid_on: "2026-10-02", amount: 3500, method: "transfer", proof: false, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false }],
  voids: [],
  backcharges: [
    { id: "bc3", amount: 60, status: "cancelled" as const, on: "2026-11-20", cancelled_on: "2026-11-24", about: "تشقق في دهان جدار مدخل المجلس.", forward_id: "f8" },
    { id: "bc1", amount: 300, status: "approved" as const, on: "2026-12-07", cancelled_on: null, about: "فقاعات في دهان سقف المجلس.", forward_id: "f4" },
  ],
}, PAINT_SUB);
export const SAMPLE_SUB_PAGE_MAINTENANCE: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  subcontractor: PAINT_SUB,
  agreements: [MAJLIS],
  statement: subStatement(
    [{ id: MAJLIS.id, contract: MAJLIS.contract, client: MAJLIS.client, scope: MAJLIS.scope, stages: false }],
    MAJLIS.work.map((w) => ({ ...w, agreement_id: MAJLIS.id })),
    MAJLIS.payments.map((x) => ({ ...x, agreement_id: MAJLIS.id })),
    [],
    MAJLIS.backcharges!.map((b) => ({ ...b, agreement_id: MAJLIS.id })),
  ),
  maintenance: [
    // the same requests as the maintenance preview (MR-2026-015, 013, 009, 014, 012, 011, 010), in his words
    { id: "f1", body: "تقشر في دهان جدار المجلس فوق الشباك.", photos: [mph("#d9cbb5"), mph("#b5653e")], status: "sent", visit_on: null, reason: null, done_on: null, sent_on: "2026-12-15", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f2", body: "بقع في دهان جدار المجلس جهة الباب.", photos: [], status: "accepted", visit_on: "2026-12-19", reason: null, done_on: null, sent_on: "2026-12-12", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f5", body: "بقعة رطوبة تحت شباك المجلس.", photos: [mph("#6f6459")], status: "done", visit_on: "2026-12-08", reason: null, done_on: "2026-12-10", sent_on: "2026-12-07", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f3", body: "تشقق في دهان جدار المجلس الشمالي، حوالي 2 متر.", photos: [], status: "declined", visit_on: null, reason: "مسافر هالأسبوع", done_on: null, sent_on: "2026-12-11", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f7", body: "تموّج في دهان جدار المجلس خلف التلفزيون.", photos: [], status: "declined", visit_on: null, reason: "ما عندي عمالة متاحة", done_on: null, sent_on: "2026-12-09", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f4", body: "فقاعات في دهان سقف المجلس.", photos: [], status: "declined", visit_on: null, reason: "عندي مشروع ثاني هالأسبوع", done_on: null, sent_on: "2026-12-01", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "f8", body: "تشقق في دهان جدار مدخل المجلس.", photos: [], status: "declined", visit_on: null, reason: "مشغول بمشروع ثاني", done_on: null, sent_on: "2026-11-15", client: MAJLIS.client, city: "الرياض", district: "الملقا" },
  ],
};

/**
 * his page with a payday ahead and money late from before (piece 4و, Sara): Abu Fahd's example — 2,400 of
 * the 7th (late since the 10th), 1,800 of the 13th and 1,200 of the 16th, nothing paid.
 */
export const samplePayPage = (today = "2026-12-16"): SubPortalData => {
  const g = SAMPLE_SUB_PAGE.agreements[0];
  const work = [
    { work_date: "2026-12-07", recorded: "2026-12-07", quantity_m2: 200, percent: null, amount: 2400, net: 2400, vat: 0, note: null },
    { work_date: "2026-12-13", recorded: "2026-12-13", quantity_m2: 150, percent: null, amount: 1800, net: 1800, vat: 0, note: null },
    { work_date: "2026-12-16", recorded: "2026-12-16", quantity_m2: 100, percent: null, amount: 1200, net: 1200, vat: 0, note: null },
  ];
  const agreements = [{ ...g, work, payments: [], voids: [] }];
  return {
    ...SAMPLE_SUB_PAGE, today, payday: 4, agreements,
    statement: subStatement(subAgreements.slice(0, 1), work.map((w) => ({ ...w, agreement_id: g.id })), [], []),
  };
};

/** SC-2026-009 «ورشة اللمسة للدهانات»: his card's own story (g9 on C-2026-002) — a repair cost taken off him
 *  (piece 4هـ-2) and one given back; the waiting one isn't on a statement */
const PAINT_G9 = SAMPLE_SUB_LIST.agreements.find((g) => g.id === "g9")!;
export const SAMPLE_SUB_STATEMENT_BACKCHARGE: SubStatementDoc = {
  sub: { number: "SC-2026-009", name: "ورشة اللمسة للدهانات", phone: "966550001199", iban: null, vat_number: null },
  statement: subStatement(
    [{ id: PAINT_G9.id, contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: PAINT_G9.scope, stages: false }],
    PAINT_G9.work.map((w) => ({ ...w, agreement_id: PAINT_G9.id })),
    PAINT_G9.payments.map((x) => ({ ...x, agreement_id: PAINT_G9.id })),
    [],
    (PAINT_G9.backcharges ?? []).filter((b) => b.status !== "pending" && b.on).map((b) => ({ agreement_id: PAINT_G9.id, on: b.on!, amount: b.amount, status: b.status as "approved" | "cancelled", cancelled_on: b.cancelled_on, about: MAJLIS.backcharges!.find((x) => x.id === b.id)?.about ?? null })),
  ),
  agreements: [{ contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: PAINT_G9.scope, agreed: 4500, earned: 4500, paid: 3500, taken: 300 }],
  today: "2026-12-16",
};

/** his page with his answers on his vouchers (piece 5أ): an older voucher (a quiet link), one confirmed, one reported short, the newest waiting */
const RECEIPT_PAYS = [
  { number: "SP-2026-001", paid_on: "2026-11-22", at: "2026-11-22T09:00:00Z", amount: 1800, method: "transfer", proof: true, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false, ack: null },
  { number: "SP-2026-009", paid_on: "2026-12-17", at: "2026-12-17T08:00:00Z", amount: 200, method: "transfer", proof: true, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false,
    ack: { status: "received" as const, received_at: "2026-12-17T18:14:00Z", reported_at: null, note: null } },
  { number: "SP-2026-010", paid_on: "2026-12-18", at: "2026-12-18T09:30:00Z", amount: 1200, method: "cash", proof: false, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false,
    ack: { status: "reported" as const, received_at: null, reported_at: "2026-12-18T15:05:00Z", note: "المبلغ ناقص 200" } },
  { number: "SP-2026-011", paid_on: "2026-12-19", at: "2026-12-19T08:10:00Z", amount: 1000, method: "transfer", proof: true, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false, ack: null },
];
export const SAMPLE_SUB_PAGE_RECEIPTS: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  today: "2026-12-20",
  agreements: [{ ...SAMPLE_SUB_PAGE.agreements[0], payments: RECEIPT_PAYS, voids: [] }],
  statement: subStatement(subAgreements, subWork.map((w) => ({ ...w, note: null })), RECEIPT_PAYS.map((x) => ({ ...x, agreement_id: "g1", received_at: x.ack?.status === "received" ? x.ack.received_at : null })), []),
};

/** his page after he gave back part of a repair taken off him (piece 5ج-1): «مؤسسة الواجهة للدهانات», SC-2026-010 */
const FACADE_SUB = { number: "SC-2026-010", name: "مؤسسة الواجهة للدهانات", vat_number: null, vat_since: null, vat_since_estimated: false };
const FENCE = onPage({
  id: "g10", contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", city: "الرياض", district: "الملقا", scope: "دهان خارجي لسور المجلس", basis: "lump" as const, rate: 1200, quantity_m2: null,
  schedule: "weekly" as const, status: "closed" as const, created_at: "2026-09-25T10:00:00Z", price_includes_vat: false, vat_review: false,
  work: [{ work_date: "2026-09-30", quantity_m2: null, percent: 100, amount: 1200, net: 1200, vat: 0, note: null }],
  payments: [{ number: "SP-2026-009", paid_on: "2026-10-05", amount: 1200, method: "transfer", proof: false, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false }],
  voids: [],
  backcharges: [{ id: "bc10", amount: 180, status: "approved" as const, on: "2026-12-03", cancelled_on: null, about: "تقشر في دهان السور جهة الباب.", forward_id: null }],
  receipts: [
    { number: "SR-2026-001", received_on: "2026-12-10", amount: 100, method: "cash" as const, about: "repair" as const, status: "live" as const, cancelled_on: null, at: "2026-12-10T09:20:00Z" },
    { number: "SR-2026-002", received_on: "2026-12-10", amount: 100, method: "cash" as const, about: "repair" as const, status: "cancelled" as const, cancelled_on: "2026-12-11", at: "2026-12-10T09:25:00Z" },
  ],
}, FACADE_SUB);
export const SAMPLE_SUB_PAGE_REFUND: SubPortalData = {
  ...SAMPLE_SUB_PAGE,
  org: { ...SAMPLE_SUB_PAGE.org, bank: { name: "البنك الأهلي السعودي", account_name: "مؤسسة لاست كوت", iban: "SA0310000001234567890123" } },
  subcontractor: FACADE_SUB,
  agreements: [FENCE],
  statement: subStatement(
    [{ id: FENCE.id, contract: FENCE.contract, client: FENCE.client, scope: FENCE.scope, stages: false }],
    FENCE.work.map((w) => ({ ...w, agreement_id: FENCE.id })),
    FENCE.payments.map((x) => ({ ...x, agreement_id: FENCE.id })),
    [],
    FENCE.backcharges!.map((b) => ({ ...b, agreement_id: FENCE.id })),
    FENCE.receipts!.map((r) => ({ agreement_id: FENCE.id, number: r.number, on: r.received_on, amount: r.amount, status: r.status, at: r.at, method: r.method })),
  ),
};
/** the printed receipt voucher SR-2026-001 (the same story); SR-2026-002 = that one cancelled */
export const SAMPLE_SUB_RECEIPT: SubReceiptDoc = {
  receipt: { number: "SR-2026-001", received_on: "2026-12-10", amount: 100, method: "cash", reference: null, about: "repair", earned_then: 1200, paid_before: 1200, received_before: 0, taken_then: 180, cancelled: null },
  sub: { number: "SC-2026-010", name: "مؤسسة الواجهة للدهانات", vat_number: null },
  agreement: { contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: "دهان خارجي لسور المجلس" },
};
/** SR-2026-003: SC-2026-014 gave back 345.00 of a voucher above his measured work (the receipt his credit note follows) */
export const SAMPLE_SUB_RECEIPT_REFUND: SubReceiptDoc = {
  receipt: { number: "SR-2026-003", received_on: "2026-12-14", amount: 345, method: "transfer", reference: "FT-91240", about: "refund", earned_then: 6555, paid_before: 6900, received_before: 0, taken_then: 0, cancelled: null },
  sub: { number: "SC-2026-014", name: "مؤسسة الجبس الحديث", vat_number: "300000000000003" },
  agreement: { contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: "أسقف جبس للمجلس" },
};
/** the same story's statement (staff copy, `/print/subcontractors/SC-2026-010/statement`) */
export const SAMPLE_SUB_STATEMENT_REFUND: SubStatementDoc = {
  sub: { number: FACADE_SUB.number, name: FACADE_SUB.name, phone: "966550001288", iban: null, vat_number: null },
  statement: SAMPLE_SUB_PAGE_REFUND.statement,
  agreements: [{ contract: FENCE.contract, client: FENCE.client, scope: FENCE.scope, agreed: 1200, earned: 1200, paid: 1200, back: 100, taken: 180 }],
  today: "2026-12-16",
};

/**
 * Piece 5ج-2 (Abdulaziz's example A): «مؤسسة الجبس الحديث», SC-2026-014 — 400 m² × 15 before VAT cut to 380 m²
 * after his voucher of 6,900.00 (his invoice F-1207, VAT 900.00); closed, he gave back 345.00 (SR-2026-003): his
 * credit note for 300.00 + 45.00 is expected. `recorded` = after we recorded his note CN-0042.
 */
const GYPSUM_SUB = { number: "SC-2026-014", name: "مؤسسة الجبس الحديث", vat_number: "300000000000003", vat_since: "2026-10-01", vat_since_estimated: false };
const creditAgreement = (recorded: boolean) => onPage({
  id: "g14", contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", city: "الرياض", district: "الملقا", scope: "أسقف جبس للمجلس", basis: "per_m2" as const, rate: 15, quantity_m2: 380,
  schedule: "weekly" as const, status: "closed" as const, created_at: "2026-11-20T10:00:00Z", price_includes_vat: false, vat_review: false,
  work: [{ work_date: "2026-11-24", quantity_m2: 380, percent: null, amount: 6555, net: 5700, vat: 855, note: null }],
  payments: [{ number: "SP-2026-012", paid_on: "2026-12-02", amount: 6900, method: "transfer", proof: false, vat: 900, taxable: 6900, invoice_number: "F-1207", invoice_date: "2026-12-02", estimated: false }],
  voids: [],
  receipts: [{ number: "SR-2026-003", received_on: "2026-12-14", amount: 345, method: "transfer" as const, about: "refund" as const, status: "live" as const, cancelled_on: null, at: "2026-12-14T10:00:00Z" }],
  credit_notes: recorded ? [{ number: "CN-0042", date: "2026-12-16", net: 300, vat: 45, invoice_number: "F-1207" }] : [],
  credit_expected: recorded ? null : { vat: 45, net: 300, invoice_number: "F-1207", reason: "refund" as const, refund: { number: "SR-2026-003", amount: 345 } },
}, GYPSUM_SUB);
export function sampleSubPageCredit(recorded: boolean): SubPortalData {
  const g = creditAgreement(recorded);
  return {
    ...SAMPLE_SUB_PAGE,
    subcontractor: GYPSUM_SUB,
    buyer: BUYER,
    agreements: [g],
    statement: subStatement(
      [{ id: g.id, contract: g.contract, client: g.client, scope: g.scope, stages: false }],
      g.work.map((w) => ({ ...w, agreement_id: g.id })),
      g.payments.map((x) => ({ ...x, agreement_id: g.id })),
      [],
      [],
      g.receipts!.map((r) => ({ agreement_id: g.id, number: r.number, on: r.received_on, amount: r.amount, status: r.status, at: r.at, method: r.method })),
      (g.credit_notes ?? []).map((c) => ({ agreement_id: g.id, number: c.number, on: c.date, vat: c.vat, invoice_number: c.invoice_number })),
    ),
  };
}
/** the same story's statement once his note is in (staff copy, `/print/subcontractors/SC-2026-014/statement`) */
export const SAMPLE_SUB_STATEMENT_CREDIT: SubStatementDoc = {
  sub: { number: GYPSUM_SUB.number, name: GYPSUM_SUB.name, phone: "966550001414", iban: null, vat_number: GYPSUM_SUB.vat_number },
  statement: sampleSubPageCredit(true).statement,
  agreements: [{ contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: "أسقف جبس للمجلس", agreed: 6555, earned: 6555, paid: 6900, back: 345, vat: "inc" }],
  today: "2026-12-16",
};

/** SC-2026-014 once his note CN-0042 is recorded on F-1207: nothing expected, the voucher's invoice locked under it */
export function withNoted<T extends { agreements: { id: string; credit_due?: unknown; credit_notes?: { id: string; payment_id: string | null; number: string; date: string; net: number; vat: number; file: boolean; invoice_number: string | null; removed: boolean; removed_on: string | null; removed_reason: string | null; closedQuarter?: string | null }[] }[] }>(data: T, on: boolean): T {
  if (!on) return data;
  return {
    ...data,
    agreements: data.agreements.map((g) => (g.id !== "g14" ? g : {
      ...g, credit_due: null,
      credit_notes: [{ id: "cn2", payment_id: "p14", number: "CN-0042", date: "2026-12-16", net: 300, vat: 45, file: true, invoice_number: "F-1207", removed: false, removed_on: null, removed_reason: null, closedQuarter: null }, ...(g.credit_notes ?? [])],
    })),
  };
}

/**
 * `?tax=1` (piece 4هـ-3): «ورشة اللمسة للدهانات» registered for VAT with his address on file — the 300.00 repair is
 * taken off as 345.00 (300.00 + VAT 45.00) with our tax invoice INV-2026-008, and the 60.00 one cancelled after it
 * was invoiced (69.00, INV-2026-007) carries its credit note CN-2026-002. The same figures as the maintenance preview's.
 */
export function withBackchargeTax<T extends { subs: { id: string; vat_number: string | null }[]; agreements: { id: string; work: { amount: number }[]; payments: { amount: number }[]; backcharges?: { id: string; amount: number; vat?: number; invoice?: string | null; credit_note?: string | null }[] }[] }>(data: T, on: boolean): T {
  if (!on) return data;
  const taxed: Record<string, { amount: number; vat: number; invoice: string; credit_note?: string }> = {
    bc1: { amount: 345, vat: 45, invoice: "INV-2026-008" },
    bc2: { amount: 552, vat: 72, invoice: "" },
    bc3: { amount: 69, vat: 9, invoice: "INV-2026-007", credit_note: "CN-2026-002" },
  };
  return {
    ...data,
    subs: data.subs.map((s) => (s.id === "s9" ? { ...s, vat_number: "300987654300003", vat_since: "2026-06-01", address: "طريق الملك عبدالعزيز، حي الربوة", city: "الرياض" } : s)),
    // registered since June, his price with VAT: his work and voucher carry it (Sara: the card said 0.00 beside an offset of 45.00)
    agreements: data.agreements.map((g) => (g.id === "g9" ? { ...g, price_includes_vat: true, vat: { rate: 15, inclusive: true, since: "2026-06-01" },
      work: g.work.map((w) => ({ ...w, net: 3913.04, vat: 586.96 })),
      payments: g.payments.map((x) => ({ ...x, vat: 456.52, taxable: 3500, invoice_number: "F-1187", invoice_date: "2026-10-02" })),
      backcharges: (g.backcharges ?? []).map((b) => (taxed[b.id] ? { ...b, ...taxed[b.id], invoice: taxed[b.id].invoice || null } : b)),
      // 4هـ-3 rule 6: the approved deduction settled his unpaid work here by offset — his VAT on it, his invoice awaited
      offsets: [{ id: "o1", number: "", backcharge_id: "bc1", paid_on: "2026-12-07", amount: 345, method: "offset", reference: null, vat: 45, invoice_number: null, invoice_vat: null, invoice_review: false, invoice_vat_now: null, invoice_date: null, inQoyod: false, closedQuarter: null, ack: null }] } : g)),
  };
}

/**
 * `?tax=1&story=ab` (Sara, 4هـ-3 stage B): Abdulaziz's story across two projects — the majlis (C-2026-002) paid in
 * full, so the 345.00 taken off him for its repair settles his unpaid work on Villa Al-Yasmin (C-2026-005) by
 * offset (345.00, his VAT 45.00); the voucher for the rest is 2,208.00 (his VAT 288.00), his one tax invoice F-778
 * (2,553.00, VAT 333.00) on both.
 */
export function withOffsetStory<T extends SubcontractorsData>(data: T, on: boolean): T {
  if (!on) return data;
  const g9 = data.agreements.find((g) => g.id === "g9");
  if (!g9) return data;
  const pay0 = g9.payments[0];
  const a = { ...g9, payments: g9.payments.map((x) => ({ ...x, amount: 4500, vat: 586.96, taxable: 4500 })), offsets: [] };
  const b = {
    ...g9, id: "g9b", contract_id: "k2", number: "SA-2026-019", scope: "دهانات داخلية للفيلا", rate: 23, quantity_m2: 111, status: "active" as const, warranty: null, backcharges: [], voids: [], receipts: [], credit_notes: [],
    work: [{ ...g9.work[0], id: "w9b", work_date: "2026-12-01", quantity_m2: 111, amount: 2553, net: 2220, vat: 333 }],
    payments: [{ ...pay0, id: "p9b", number: "SP-2026-020", paid_on: "2026-12-10", amount: 2208, vat: 288, taxable: 2208, reference: "FT-70120", invoice_number: "F-778", invoice_date: "2026-12-10" }],
    offsets: [{ ...pay0, id: "o2", number: "", backcharge_id: "bc1", method: "offset", reference: null, paid_on: "2026-12-07", amount: 345, vat: 45, taxable: 345, invoice_number: "F-778", invoice_date: "2026-12-10" }],
    taken_now: 345,
  };
  return { ...data, agreements: [...data.agreements.map((g) => (g.id === "g9" ? { ...a, taken_now: 0 } : g)), b] };
}

/** His page (`/dev/preview/sub-page/invoice`): the same deductions with our invoices, as he reads them (4هـ-3). */
const MAJLIS_TAXED = {
  ...MAJLIS,
  // registered since June, his price with VAT: his work and voucher carry it (Sara, 4هـ-3)
  work: MAJLIS.work.map((w) => ({ ...w, net: 3913.04, vat: 586.96 })),
  payments: MAJLIS.payments.map((x) => ({ ...x, vat: 456.52, taxable: 3500, invoice_number: "F-1187", invoice_date: "2026-10-02" })),
  backcharges: [
    { id: "bc3", amount: 69, vat: 9, invoice: "INV-2026-007", credit_note: "CN-2026-002", status: "cancelled" as const, on: "2026-11-20", cancelled_on: "2026-11-24", about: "تشقق في دهان جدار مدخل المجلس.", forward_id: "f8" },
    { id: "bc1", amount: 345, vat: 45, invoice: "INV-2026-008", credit_note: null, status: "approved" as const, on: "2026-12-07", cancelled_on: null, about: "فقاعات في دهان سقف المجلس.", forward_id: "f4" },
  ],
};
const OFFSET_O1 = { id: "o1", paid_on: "2026-12-07", amount: 345, vat: 45, taxable: 345, invoice_number: null, invoice_date: null, estimated: true, our_invoice: "INV-2026-008" };
export const SAMPLE_SUB_PAGE_INVOICE: SubPortalData = {
  ...SAMPLE_SUB_PAGE_MAINTENANCE,
  subcontractor: { ...PAINT_SUB, vat_number: "300987654300003", vat_since: "2026-06-01" },
  // the deduction settled his work by offset (4هـ-3 rule 6): his tax invoice for that work is awaited on it
  agreements: [{ ...MAJLIS_TAXED, price_includes_vat: true, work: MAJLIS_TAXED.work, payments: MAJLIS_TAXED.payments, offsets: [OFFSET_O1], taken_now: 345 }],
  statement: subStatement(
    [{ id: MAJLIS.id, contract: MAJLIS.contract, client: MAJLIS.client, scope: MAJLIS.scope, stages: false }],
    MAJLIS_TAXED.work.map((w) => ({ ...w, agreement_id: MAJLIS.id })),
    MAJLIS_TAXED.payments.map((x) => ({ ...x, agreement_id: MAJLIS.id })),
    [],
    MAJLIS_TAXED.backcharges.map((b) => ({ ...b, agreement_id: MAJLIS.id })),
    [],
    [],
    [{ agreement_id: MAJLIS.id, on: OFFSET_O1.paid_on, amount: 345, vat: 45, invoice_number: null, estimated: true }],
  ),
};

/** The same statement once he is VAT-registered (`?tax=1`, 4هـ-3): our VAT and invoice in the deduction's text. */
export const SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX: SubStatementDoc = {
  ...SAMPLE_SUB_STATEMENT_BACKCHARGE,
  sub: { ...SAMPLE_SUB_STATEMENT_BACKCHARGE.sub, vat_number: "300987654300003" },
  statement: subStatement(
    [{ id: PAINT_G9.id, contract: "C-2026-002", client: "أبو فهد · مجلس الملقا", scope: PAINT_G9.scope, stages: false }],
    MAJLIS_TAXED.work.map((w) => ({ ...w, agreement_id: PAINT_G9.id, percent: null, note: null })),
    MAJLIS_TAXED.payments.map((x) => ({ ...x, agreement_id: PAINT_G9.id })),
    [],
    MAJLIS_TAXED.backcharges.map((b) => ({ ...b, agreement_id: PAINT_G9.id })),
    [],
    [],
    // its offset (rule 9): his VAT on the work it settled under the paid column
    [{ agreement_id: PAINT_G9.id, on: "2026-12-07", amount: 345, vat: 45, invoice_number: null, estimated: true }],
  ),
  agreements: SAMPLE_SUB_STATEMENT_BACKCHARGE.agreements.map((a) => ({ ...a, paid: 3500, taken: 345 })),
};

/** his page with paid extra work offered to him from maintenance requests (piece 4ز, the maintenance preview's `?extra=1`):
 *  the driver's room waiting for his answer, the warehouse accepted, the women's majlis withdrawn by us — his price only */
const WAREHOUSE = onPage({
  ...MAJLIS, id: "g9o5", scope: "دهان جدران المستودع، لون واحد.", basis: "lump" as const, rate: 700, quantity_m2: null, status: "active" as const,
  created_at: "2026-12-15T09:00:00Z", work: [], payments: [], voids: [], backcharges: [],
}, PAINT_SUB);
export const SAMPLE_SUB_PAGE_ORDERS: SubPortalData = {
  ...SAMPLE_SUB_PAGE_MAINTENANCE,
  maintenance: [],
  // the accepted order is an agreement of his now (lump 700, nothing done yet)
  agreements: [WAREHOUSE, ...SAMPLE_SUB_PAGE_MAINTENANCE.agreements],
  orders: [
    { id: "o4", scope: "دهان جدران وسقف غرفة السائق، لونين.", status: "offered", total: 1100, vat: 0, net: 1100, sent_on: "2026-12-16", answered_on: null, reason: null, client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    { id: "o5", scope: "دهان جدران المستودع، لون واحد.", status: "accepted", total: 700, vat: 0, net: 700, sent_on: "2026-12-12", answered_on: "2026-12-15", reason: null, client: MAJLIS.client, city: "الرياض", district: "الملقا" },
    // withdrawn by us (MR-2026-006 on the maintenance preview): said on his page, no answer needed
    { id: "o6", scope: "دهان جدران مجلس النساء بلون جديد، وجهين.", status: "withdrawn", total: 1300, vat: 0, net: 1300, sent_on: "2026-12-12", answered_on: "2026-12-14", reason: null, client: MAJLIS.client, city: "الرياض", district: "الملقا" },
  ],
};
