import type { ProjectDetail, ProjectListItem } from "@/lib/data/projects";
import type { PortalData, PortalMeasurement, PortalStage } from "@/lib/portal";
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
  cost: { estimated: 8100, materials: 5200, actual: 9900, revenue: 18400, parts: { purchases: 5000, petty: 200, subcontractors: 4200, labour: 320, maintenance: 480, commission: 0, backcharged: 300 }, reward: { id: "k1", marketer: "سعد بن فهد الدوسري", percent: 5, amount: 920, status: "expected", voucher: null, canOpenPartners: true, canOpenVoucher: true } },
  bookTeam: "t1",
  openMaintenance: 0,
  canSchedule: true,
};

/**
 * The client page while the work runs (Dec 2026, one story — عبدالعزيز / Sara): C-2026-004 «فيلا النرجس»,
 * interior paint, signed 19 Nov, started 1 Dec; its own paint stages, amounts from its own schedule,
 * no warranty before the handover (that is SAMPLE_PORTAL_HANDED).
 */
const P = SAMPLE_PORTAL.payments;
const r2 = (n: number) => Math.round(n * 100) / 100;
const paintStage = (seq: number, name: string, status: PortalStage["status"], progress: number, x: Partial<PortalStage> = {}): PortalStage => ({
  id: `w${seq}`, seq, name, status, progress, is_final: seq === 7, report: null, sent_at: null, deemed_at: null, confirmed_at: null, confirmed_name: null, photos: [], ...x,
});
const done = (seq: number, name: string, day: string, report: string) => paintStage(seq, name, "confirmed", 100, { report, sent_at: `${day}T10:00:00Z`, confirmed_at: `${day}T16:00:00Z`, confirmed_name: "أبو محمد" });
const PAINT_STAGES: PortalStage[] = [
  done(1, "حماية الأرضيات والتلزيق", "2026-12-02", "تمت حماية الأرضيات والنوافذ والأبواب في جميع الغرف."),
  done(2, "معالجة الأسطح والتشققات", "2026-12-04", "تمت معالجة التشققات وتسوية الأسطح في الصالة والمجلس والغرف."),
  done(3, "المعجون", "2026-12-07", "تم تطبيق وجهي المعجون وصنفرته في جميع الجدران."),
  paintStage(4, "الأساس (البرايمر)", "awaiting_client", 100, { report: "اكتمل وجه الأساس على جميع الجدران والأسقف.", sent_at: "2026-12-10T10:00:00Z", deemed_at: "2026-12-13T10:00:00Z", photos: [ph("#e7e1d6")] }),
  paintStage(5, "الوجه الأول", "in_progress", 40, { report: "تم دهان الوجه الأول في الصالة والمجلس، وسيستكمل الفريق باقي الغرف وفق الجدول الزمني المعتمد.", photos: [ph("#d9cbb5"), ph("#c9bfae")] }),
  paintStage(6, "الوجه النهائي", "pending", 0),
  paintStage(7, "إزالة الحماية والتنظيف", "pending", 0),
];
// walls measured 6 m² above the contract: the client sees this one sheet (only an increase reaches him)
const WALLS_SHEET: PortalMeasurement = {
  id: "mw2", number: "MS-2026-002", status: "sent", lines: [line("walls", 378.64, 384.64, 38)], notes: "قياس فعلي بعد المعجون، زادت جدران الدرج.",
  photos: [ph("#e7e1d6")], diff_subtotal: 228, diff_vat: 0, diff_total: 228, sent_at: "2026-12-08T09:00:00Z",
  client_decided_at: null, client_name: null, client_note: null, credit_amount: 0, refunded_at: null,
};
const leftOn2 = r2(P[1].amount - 2000);

export const SAMPLE_PORTAL_WORK: PortalData = {
  ...SAMPLE_PORTAL,
  contract: { ...SAMPLE_PORTAL.contract, status: "accepted", accepted_at: "2026-11-23T10:00:00Z", accepted_name: "أبو محمد" },
  warranty: null,
  invoiceDocs: [
    { id: "iv1", number: "INV-2026-001", kind: "simple", issue_date: "2026-11-23", due_date: "2026-11-23", description: "الدفعة الأولى", payment: { seq: 1, count: P.length, label: P[0].label, due_event: "signing", kind: "schedule" }, seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: P[0].amount, vat_percent: 0, vat: 0, total: P[0].amount, paid: P[0].amount, official: "p1", has_official: false },
    { id: "iva", number: "INV-2026-003", kind: "simple", issue_date: "2026-12-03", due_date: "2026-12-03", description: "AD-2026-002 · دهان باب المدخل الخارجي", payment: null, seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: 650, vat_percent: 0, vat: 0, total: 650, paid: 650, official: "AD-2026-002", has_official: false },
    { id: "iv2", number: "INV-2026-002", kind: "simple", issue_date: "2026-12-03", due_date: "2026-12-03", description: P[1].label, payment: { seq: 2, count: P.length, label: P[1].label, due_event: "material_supply", kind: "schedule" }, seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: P[1].amount, vat_percent: 0, vat: 0, total: P[1].amount, paid: 2000, official: "p2", has_official: false },
  ],
  receipts: [
    // labels as the database writes them (private.payment_label); the page names them from their parts
    { number: "RV-2026-007", label: "الدفعة 1 · عند توقيع العقد", amount: P[0].amount, paid_on: "2026-11-23", method: "transfer", reference: "FT2632400", created_at: "2026-11-23T12:00:00Z", kind: "schedule", seq: 1, due_event: "signing", name: P[0].label },
    { number: "RV-2026-008", label: "ملحق الأعمال الإضافية «دهان باب المدخل الخارجي»", amount: 650, paid_on: "2026-12-03", method: "cash", reference: null, created_at: "2026-12-03T13:00:00Z", kind: "addendum", title: "دهان باب المدخل الخارجي" },
    { number: "RV-2026-009", label: "الدفعة 2 · عند توريد المواد إلى الموقع", amount: 2000, paid_on: "2026-12-05", method: "cash", reference: null, created_at: "2026-12-05T12:00:00Z", kind: "schedule", seq: 2, due_event: "material_supply", name: P[1].label },
  ],
  execution: {
    stages: PAINT_STAGES,
    notes: [{ id: "n1", body: "نبي لون غرفة الأطفال أفتح درجة لو سمحتوا.", photos: [], status: "resolved", reply: "أكيد، تم تعديل اللون قبل الوجه الأول.", stage_id: "w3", created_at: "2026-12-06T16:00:00Z" }],
  },
  measurements: [WALLS_SHEET],
  // paid in full, then the materials payment asked for; 2,000 of it already received
  payments: P.map((p) => (p.seq === 1 ? { ...p, status: "paid" } : p.seq === 2 ? { ...p, status: "requested" } : p)),
  // the company changed its bank after the contract was sent: the contract text keeps the account it was
  // sent with, the transfer card says where to transfer today
  transferBank: { bank_name: "البنك الأهلي السعودي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA9210000001400039096906" },
  bankDue: [{ label: "الدفعة 2 · بعد توريد المواد", amount: leftOn2, kind: "schedule", target: "p2", seq: 2, due_event: "material_supply", name: P[1].label }],
  // a receipt finance couldn't find in the bank (the client sees why), and the signing one confirmed
  transferProofs: [
    { target: "p2", amount: leftOn2, date: "2026-12-06", reference: "FT2633100", status: "rejected", reason: "المبلغ ما وصل الحساب لحد الآن، تأكد من رقم الآيبان وأرسل الإيصال مرة ثانية", created_at: "2026-12-06T09:00:00Z", kind: "schedule", seq: 2, due_event: "material_supply", name: P[1].label },
    { target: "p1", amount: P[0].amount, date: "2026-11-23", reference: "FT2632400", status: "confirmed", reason: null, created_at: "2026-11-23T08:00:00Z", kind: "schedule", seq: 1, due_event: "signing", name: P[0].label },
  ],
  creditNotes: [],
  addenda: [
    { id: "ad2", number: "AD-2026-002", title: "دهان باب المدخل الخارجي", description: "صنفرة وأساس ودهان وجهين لباب المدخل الحديد.", amount: 650, vat_percent: 0, vat: 0, total: 650, extra_days: 1, status: "accepted", payment_status: "paid", accepted_at: "2026-12-03T11:00:00Z", accepted_name: "أبو محمد" },
    { id: "ad3", number: "AD-2026-003", title: "دهان سقف الملحق", description: "معجون وجهين ودهان وجهين لسقف الملحق الخارجي 35 م²، بنفس مواصفات العقد.", amount: 1400, vat_percent: 0, vat: 0, total: 1400, extra_days: 2, status: "sent", payment_status: "pending", accepted_at: null, accepted_name: null },
  ],
};

/**
 * The same project handed over (10 Dec): every stage received, the final one signed; the warranty runs 6
 * months from the handover and the client's repairs show; the walls sheet (+6 m²) was signed on 9 Dec, so its
 * settlement was asked with the final payment and paid.
 */
const SIGNED_SHEET: PortalMeasurement = { ...WALLS_SHEET, status: "approved", client_decided_at: "2026-12-09T17:00:00Z", client_name: "أبو محمد" };
export const SAMPLE_PORTAL_HANDED: PortalData = {
  ...SAMPLE_PORTAL_WORK,
  // handed over: the page stays open to the warranty's end (+ 1 day, Riyadh midnight)
  expires_at: "2027-06-10T21:00:00Z",
  execution: {
    stages: PAINT_STAGES.map((st) => ({ ...st, status: "confirmed" as const, progress: 100, report: st.seq === 5 ? "اكتمل الوجه الأول في جميع الغرف." : (st.report ?? "اكتملت المرحلة."), sent_at: st.sent_at ?? "2026-12-09T10:00:00Z", confirmed_at: st.confirmed_at ?? (st.is_final ? "2026-12-10T15:00:00Z" : "2026-12-09T16:00:00Z"), confirmed_name: "أبو محمد" })),
    notes: SAMPLE_PORTAL_WORK.execution!.notes,
  },
  warranty: {
    handover_at: "2026-12-10T15:00:00Z", warranty_end: "2027-06-10", active: true,
    requests: [
      { id: "mr1", number: "MR-2026-001", body: "شق بسيط فوق باب المجلس.", photos: [], status: "resolved", reply: "تمت المعالجة وإعادة الدهان.", created_at: "2026-12-11T09:00:00Z", resolved_at: "2026-12-11T15:00:00Z", client_confirmed_at: null },
      { id: "mr0", number: "MR-2026-003", body: "تقشر بسيط في زاوية الحمام.", photos: [], status: "closed", reply: "تمت المعاينة: رطوبة من تسريب سباكة خارج نطاق أعمالنا.", created_at: "2026-12-11T12:00:00Z", resolved_at: null, client_confirmed_at: null, closed_at: "2026-12-12T08:00:00Z", closed_by_staff: true },
      { id: "mr-1", number: "MR-2026-002", body: "خدش في دهان الصالة بعد نقل الأثاث.", photos: [], status: "rejected", reply: "الخدش من نقل الأثاث وليس عيباً في التنفيذ.", created_at: "2026-12-11T10:00:00Z", resolved_at: null, client_confirmed_at: null, closed_at: "2026-12-11T16:00:00Z", closed_by_staff: true },
    ],
  },
  measurements: [SIGNED_SHEET],
  payments: [...P.map((p) => ({ ...p, status: "paid" })), { seq: P.length + 1, label: "تسوية الأمتار", percent: 0, amount: 228, due_event: "handover", status: "paid", kind: "measurement" as const }],
  bankDue: [],
  transferProofs: [],
  addenda: SAMPLE_PORTAL_WORK.addenda!.filter((a) => a.status === "accepted"),
  // every payment invoiced and received, the settlement too
  invoiceDocs: [
    ...SAMPLE_PORTAL_WORK.invoiceDocs!.map((i) => (i.number === "INV-2026-002" ? { ...i, paid: i.total } : i)),
    ...[{ ...P[2], n: 4, kind: "schedule" as const }, { ...P[3], n: 5, kind: "schedule" as const }, { seq: P.length + 1, label: "تسوية الأمتار", amount: 228, due_event: "handover", n: 6, kind: "measurement" as const }].map((p) => ({
      id: `ih${p.n}`, number: `INV-2026-00${p.n}`, kind: "simple" as const, issue_date: "2026-12-10", due_date: "2026-12-10", description: p.label,
      payment: { seq: p.seq, count: P.length, label: p.label, due_event: p.due_event, kind: p.kind },
      seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: p.amount, vat_percent: 0, vat: 0, total: p.amount, paid: p.amount, official: `p${p.seq}`, has_official: false,
    })),
  ],
  receipts: [
    ...SAMPLE_PORTAL_WORK.receipts!,
    { number: "RV-2026-011", label: "الدفعة 2 · عند توريد المواد إلى الموقع", amount: r2(P[1].amount - 2000), paid_on: "2026-12-08", method: "transfer", reference: "FT2633420", created_at: "2026-12-08T12:00:00Z", kind: "schedule", seq: 2, due_event: "material_supply", name: P[1].label },
    { number: "RV-2026-012", label: "الدفعة 3 · عند استلام مرحلة الوجه النهائي", amount: P[2].amount, paid_on: "2026-12-09", method: "transfer", reference: "FT2633511", created_at: "2026-12-09T12:00:00Z", kind: "schedule", seq: 3, due_event: "stage", name: P[2].label },
    { number: "RV-2026-013", label: "الدفعة 4 · عند التسليم النهائي", amount: P[3].amount, paid_on: "2026-12-10", method: "transfer", reference: "FT2633640", created_at: "2026-12-10T16:00:00Z", kind: "schedule", seq: 4, due_event: "handover", name: P[3].label },
    { number: "RV-2026-014", label: "تسوية الأمتار", amount: 228, paid_on: "2026-12-10", method: "transfer", reference: "FT2633640", created_at: "2026-12-10T16:01:00Z", kind: "measurement", seq: 5, due_event: "handover", name: "تسوية الأمتار" },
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
