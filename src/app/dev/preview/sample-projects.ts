import type { ProjectDetail, ProjectListItem } from "@/lib/data/projects";
import type { PortalData, PortalMeasurement } from "@/lib/portal";
import type { Measurement } from "@/lib/measurements";
import type { CreditNoteDoc } from "@/lib/credit-notes";
import { deliveryDate } from "@/lib/contracts";
import { SAMPLE_PORTAL } from "./sample-contracts";

// Sample photos are tiny inline SVGs (no network, no database).
const ph = (c: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="${c}"/></svg>`)}`;

export const SAMPLE_PROJECTS: ProjectListItem[] = [
  { id: "k0", number: "C-2026-003", client: "شركة البناء المتقن", title: "مجلس السهلي", service: "gypsum", start_date: "2026-11-21", duration_days: 14, progress: 52, stage: "تركيب الألواح", stageStatus: "in_progress", lastVisit: "2026-11-22T07:30:00Z", newNotes: 1, done: false, site: { lat: 24.8031, lng: 46.6105 }, clientNumber: "CL-2026-001", late: false },
  { id: "k3", number: "C-2026-006", client: "أبو خالد الشهري", service: "interior", start_date: "2026-11-02", duration_days: 12, progress: 70, stage: "الدهان النهائي", stageStatus: "in_progress", lastVisit: "2026-11-20T07:00:00Z", newNotes: 0, done: false, site: { lat: 24.7745, lng: 46.7383 }, clientNumber: "CL-2026-004", late: true },
  { id: "k4", number: "C-2026-007", client: "مؤسسة الريان", service: "gypsum", start_date: "2026-11-24", duration_days: 20, progress: 5, stage: "تجهيز الموقع", stageStatus: "in_progress", lastVisit: null, newNotes: 0, done: false, site: null, clientNumber: "CL-2026-005", late: false },
  { id: "k2", number: "C-2026-005", client: "فيلا الياسمين", service: "exterior", start_date: "2026-11-01", duration_days: 10, progress: 100, stage: null, stageStatus: null, lastVisit: "2026-11-12T08:10:00Z", newNotes: 0, done: true },
];

const stage = (seq: number, name: string, status: ProjectDetail["stages"][number]["status"], progress: number, extra: Partial<ProjectDetail["stages"][number]> = {}) => ({
  id: `s${seq}`, seq, name, status, progress, is_final: false, payment_event: null, report: null, report_ai: false, sent_at: null, deemed_at: null,
  confirmed_at: null, confirmed_name: null, signed: false, updates: [], ...extra,
});

// measurement sheets (quantity settlement): ceilings signed (+6 m²), partitions with the client (+2 m²) —
// fewer m² than the contract are never charged back, so a sheet reaches the client only with an increase
const line = (work_type: string, agreed: number, measured: number, price: number) => ({
  work_type, agreed_area: agreed, measured_area: measured, price_per_m2: price, diff_area: Math.round((measured - agreed) * 100) / 100, diff_amount: Math.round((measured - agreed) * price * 100) / 100,
});
export const SAMPLE_MEASUREMENTS: Measurement[] = [
  {
    id: "ms1", number: "MS-2026-001", status: "approved", lines: [line("ceilings", 180, 186, 75)], notes: "قياس فعلي بعد تقفيل الألواح، زادت مساحة سقف المجلس.",
    photos: [{ path: "m1", url: ph("#d9cbb5") }], diff_subtotal: 450, diff_vat: 67.5, diff_total: 517.5, sent_at: "2026-11-24T10:00:00Z",
    client_decided_at: "2026-11-24T18:00:00Z", client_name: "م. خالد", client_note: null, credit_amount: 0, refunded_at: null,
  },
  {
    id: "ms2", number: "MS-2026-002", status: "sent", lines: [line("partitions", 40, 42, 95)], notes: null,
    photos: [], diff_subtotal: 190, diff_vat: 28.5, diff_total: 218.5, sent_at: "2026-11-25T09:00:00Z",
    client_decided_at: null, client_name: null, client_note: null, credit_amount: 0, refunded_at: null,
  },
];

export const SAMPLE_PROJECT: ProjectDetail = {
  contract: { id: "k0", number: "C-2026-003", service: "gypsum", start_date: "2026-11-21", duration_days: 14, warranty_months: 6, accepted_at: "2026-11-19T10:00:00Z", title: "مجلس السهلي" },
  client: { name: "شركة البناء المتقن", phone: "966551234567", city: "الرياض", district: "الملقا", number: "CL-2026-001", location_url: "https://www.google.com/maps/place/x/@24.8031,46.6105,17z" },
  site: { lat: 24.8031, lng: 46.6105 },
  siteOwn: false,
  siteSource: "survey",
  place: { city: "الرياض", district: "النرجس" },
  canSetSite: true,
  canManage: true,
  canPurchase: true,
  canViewContract: true,
  // the client uploaded a transfer receipt; finance confirms it on the contract
  transferWaiting: 1,
  canOpenCosts: true,
  canSeePurchases: true,
  surveyHref: "/clients/CL-2026-003/surveys/SV-2026-004",
  aiEnabled: true,
  stages: [
    stage(1, "تجهيز الموقع وتحديد المناسيب", "confirmed", 100, { confirmed_at: "2026-11-21T15:00:00Z", confirmed_name: "م. خالد", report: "تم تجهيز الموقع وتحديد المناسيب في جميع الغرف." }),
    stage(2, "تركيب الهيكل المعدني", "awaiting_client", 100, { report: "اكتمل تركيب الهيكل المعدني للأسقف في الدور الأرضي والأول وفق المخطط.", sent_at: "2026-11-22T12:00:00Z", deemed_at: "2026-11-25T12:00:00Z" }),
    // a progress report sent on a stage still under way (owner, Dec 2026): shown on the client's page, no handover
    stage(3, "تركيب الألواح", "in_progress", 60, {
      payment_event: "board_closing",
      report: "تم تقفيل ألواح الصالة والمجلس، وبلغت نسبة إنجاز المرحلة 60%. وسيستكمل الفريق تقفيل الغرف العلوية وفق الجدول الزمني المعتمد.",
      report_sent_at: "2026-11-22T13:05:00Z",
      updates: [{ id: "u1", progress: 60, note: "تم تقفيل ألواح الصالة والمجلس، والغرف العلوية بكرة.", photos: [{ path: "a", url: ph("#c9bfae") }, { path: "b", url: ph("#9aa79f") }], created_at: "2026-11-22T13:00:00Z", visible: true }],
    }),
    stage(4, "معالجة الفواصل والمعجون", "pending", 0),
    stage(5, "التنظيف والتسليم", "pending", 0, { is_final: true, payment_event: "handover" }),
  ],
  visits: [
    { id: "v1", checked_in_at: "2026-11-22T07:30:00Z", latitude: 24.8032, longitude: 46.6107, accuracy_m: 9, note: null, by: "صالح العتيبي" },
    { id: "v2", checked_in_at: "2026-11-21T07:10:00Z", latitude: null, longitude: null, accuracy_m: null, note: null, by: "محمد القحطاني · مشرف" },
    // an older visit recorded before check-in had to be on site: far from it (red on the map)
    { id: "v3", checked_in_at: "2026-11-20T09:00:00Z", latitude: 24.8095, longitude: 46.6131, accuracy_m: 18, note: null, by: "محمد القحطاني · مشرف" },
  ],
  notes: [{ id: "n1", body: "نبي فتحة التكييف في المجلس أكبر شوي لو سمحتوا.", photos: [{ path: "c", url: ph("#b8b1a3") }], status: "new", reply: null, stage_id: "s3", created_at: "2026-11-22T16:00:00Z" }],
  payments: [
    { seq: 1, label: "عند توقيع العقد", amount: 12000, due_event: "signing", status: "paid" },
    { seq: 2, label: "بعد تقفيل الألواح", amount: 9000, due_event: "board_closing", status: "pending" },
    { seq: 3, label: "عند التسليم النهائي", amount: 9000, due_event: "handover", status: "pending" },
    { seq: 4, label: "تسوية الأمتار", amount: 517.5, due_event: "handover", status: "pending", kind: "measurement", adjust: 0 },
  ],
  measure: {
    basis: { method: "unit", discountPercent: 0, vatPercent: 15, workTypes: [{ workType: "ceilings", area: 180, pricePerM2: 75 }, { workType: "partitions", area: 40, pricePerM2: 95 }] },
    // the partitions sheet came back with the client's comment (edit and send again)
    sheets: SAMPLE_MEASUREMENTS.map((m) => (m.status === "sent" ? { ...m, status: "objected" as const, client_decided_at: "2026-11-25T17:00:00Z", client_name: "م. خالد", client_note: "القواطع 41 م² مو 42، راجعوا الجدار عند الدرج." } : m)),
    owed: 0,
  },
  canRefund: true,
  subcontractors: [{ number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", scope: "تركيب أسقف الدور الأرضي", agreed: 6000, earned: 4200, paid: 1800 }],
  addenda: [{ number: "AD-2026-001", title: "بيت إنارة إضافي في المجلس", total: 1800, payment_status: "requested", extra_days: 3 }],
  // the delivery is computed as the app computes it (Sara, Dec 2026: a typed 7 Dec against 8 Dec elsewhere)
  dates: { start: "2026-11-21", delivery: deliveryDate("2026-11-21", 14, 3), extraDays: 3, warrantyEnd: null },
  // one story: subcontractor earned 4,200 (his card), reward 5 % of the 18,400 value before VAT = 920, still
  // expected while the contract isn't fully paid (Sara, Dec 2026)
  cost: { estimated: 8100, materials: 5200, actual: 9720, revenue: 18400, parts: { purchases: 5000, petty: 200, subcontractors: 4200, labour: 320, maintenance: 0, commission: 0 }, reward: { id: "k1", marketer: "سعد بن فهد الدوسري", percent: 5, amount: 920, status: "expected", voucher: null, canOpenPartners: true, canOpenVoucher: true } },
  bookTeam: "t1",
  openMaintenance: 0,
  canSchedule: true,
};

export const SAMPLE_PORTAL_WORK: PortalData = {
  ...SAMPLE_PORTAL,
  contract: { ...SAMPLE_PORTAL.contract, status: "accepted", accepted_at: "2026-11-19T10:00:00Z", accepted_name: "أبو محمد" },
  warranty: {
    handover_at: "2026-11-20T10:00:00Z", warranty_end: "2027-05-20", active: true,
    requests: [{ id: "mr1", number: "MR-2026-001", body: "شق بسيط فوق باب المجلس.", photos: [], status: "resolved", reply: "تمت المعالجة وإعادة الدهان.", created_at: "2026-11-21T09:00:00Z", resolved_at: "2026-11-22T15:00:00Z", client_confirmed_at: null },
      { id: "mr0", number: "MR-2026-003", body: "صوت طقطقة في السقف المعلّق.", photos: [], status: "closed", reply: "تمت المعاينة: تمدد حراري طبيعي، لا يحتاج إصلاح.", created_at: "2026-11-20T12:00:00Z", resolved_at: null, client_confirmed_at: null, closed_at: "2026-11-21T08:00:00Z", closed_by_staff: true },
      { id: "mr-1", number: "MR-2026-002", body: "خدش في دهان الصالة بعد نقل الأثاث.", photos: [], status: "rejected", reply: "الخدش من نقل الأثاث وليس عيباً في التنفيذ.", created_at: "2026-11-22T12:00:00Z", resolved_at: null, client_confirmed_at: null, closed_at: "2026-11-22T16:00:00Z", closed_by_staff: true }],
  },
  invoiceDocs: [{ id: "iv1", number: "INV-2026-001", kind: "simple", issue_date: "2026-11-20", due_date: "2026-11-20", description: "عند توقيع العقد", payment: { seq: 1, count: 4, label: "الأولى", due_event: "signing", kind: "schedule" }, seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: 18400, vat_percent: 0, vat: 0, total: 18400, paid: 18400, official: "p1", has_official: false }],
  receipts: [{ number: "RV-2026-007", label: "عند توقيع العقد", amount: 18400, paid_on: "2026-11-20", method: "transfer", reference: null, created_at: "2026-11-20T09:00:00Z" }],
  execution: {
    stages: SAMPLE_PROJECT.stages.map((s) => ({
      id: s.id, seq: s.seq, name: s.name, status: s.status, progress: s.progress, is_final: s.is_final,
      report: s.status === "awaiting_client" || s.status === "confirmed" || s.report_sent_at ? s.report : null, sent_at: s.sent_at, deemed_at: s.deemed_at, confirmed_at: s.confirmed_at, confirmed_name: s.confirmed_name,
      photos: s.updates.flatMap((u) => u.photos.map((p) => p.url!)),
    })),
    notes: [{ id: "n1", body: "نبي فتحة التكييف في المجلس أكبر شوي لو سمحتوا.", photos: [], status: "resolved", reply: "أكيد، تم توسيعها اليوم.", stage_id: "s3", created_at: "2026-11-22T16:00:00Z" }],
  },
  measurements: [...SAMPLE_MEASUREMENTS, { ...SAMPLE_MEASUREMENTS[0], id: "ms0", number: "MS-2026-000", lines: [line("partitions", 40, 39, 95)], diff_subtotal: -95, diff_vat: -14.25, diff_total: -109.25, credit_amount: 109.25 }].map((m): PortalMeasurement => ({ ...m, photos: m.photos.map((p) => p.url!) })),
  // the ceilings sheet added a settlement payment, requested with the final handover
  // the materials payment is asked for; 2,000 of it already received (the bank card shows what is left)
  payments: [...SAMPLE_PORTAL.payments.map((p) => (p.seq === 2 ? { ...p, status: "requested" } : p)), { seq: SAMPLE_PORTAL.payments.length + 1, label: "تسوية الأمتار", percent: 0, amount: 517.5, due_event: "handover", status: "pending", kind: "measurement", adjust: 0 }],
  // the company changed its bank after the contract was sent: the contract text keeps the account it was
  // sent with, the transfer card says where to transfer today
  transferBank: { bank_name: "البنك الأهلي السعودي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA9210000001400039096906" },
  bankDue: [{ label: "بعد توريد المواد", amount: 2877.49, target: "p2" }],
  // a receipt finance couldn't find in the bank (the client sees why), and the signing one confirmed
  transferProofs: [
    { target: "p2", amount: 2877.49, date: "2026-11-27", reference: "FT2633100", status: "rejected", reason: "المبلغ ما وصل الحساب لحد الآن، تأكد من رقم الآيبان وأرسل الإيصال مرة ثانية", created_at: "2026-11-27T09:00:00Z" },
    { target: "p1", amount: 18400, date: "2026-11-20", reference: "FT2632400", status: "confirmed", reason: null, created_at: "2026-11-20T08:00:00Z" },
  ],
  creditNotes: [{ ...{ number: "CN-2026-001", kind: "simple" as const, issue_date: "2026-11-24", description: "MS-2026-000 — تسوية الأمتار", seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: 109.25, vat_percent: 0, vat: 0, total: 109.25, invoice: "INV-2026-001", contract: "C-2026-004" } }],
  addenda: [
    { id: "ad3", number: "AD-2026-003", title: "دهان سقف الملحق", description: "معجون وجهين ودهان وجهين لسقف الملحق الخارجي 35 م²، بنفس مواصفات العقد.", amount: 1400, vat_percent: 0, vat: 0, total: 1400, extra_days: 2, status: "sent", payment_status: "pending", accepted_at: null, accepted_name: null },
  ],
};

// fully paid, then fewer m² measured: 517.50 owed back to the client (credit note on the last invoice)
const CREDIT_SHEET: Measurement = {
  id: "ms3", number: "MS-2026-003", status: "approved", lines: [line("ceilings", 180, 174, 75)], notes: null, photos: [],
  diff_subtotal: -450, diff_vat: -67.5, diff_total: -517.5, sent_at: "2026-11-24T10:00:00Z",
  client_decided_at: "2026-11-24T18:00:00Z", client_name: "م. خالد", client_note: null, credit_amount: 517.5, refunded_at: null,
};
export const SAMPLE_PROJECT_CREDIT: ProjectDetail = {
  ...SAMPLE_PROJECT,
  payments: SAMPLE_PROJECT.payments.filter((p) => p.kind !== "measurement").map((p) => ({ ...p, status: "paid" })),
  measure: { ...SAMPLE_PROJECT.measure!, sheets: [CREDIT_SHEET], owed: 517.5 },
};

export const SAMPLE_CREDIT_NOTE: CreditNoteDoc = {
  number: "CN-2026-001", kind: "tax", issue_date: "2026-11-24", description: "MS-2026-003 — تسوية الأمتار",
  seller: { name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت للمقاولات", cr_number: "1010123456", vat_number: "310123456700003", city: "الرياض" },
  buyer: { name: "شركة البناء المتقن", city: "الرياض", district: "الملقا" },
  subtotal: 450, vat_percent: 15, vat: 67.5, total: 517.5, invoice: "INV-2026-009", contract: "C-2026-003", project: "مجلس السهلي",
};
