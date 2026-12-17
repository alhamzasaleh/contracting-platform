import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { ProjectsTabs } from "@/components/projects/project-views";
import { MaintenanceView } from "@/components/projects/maintenance-view";
import type { MaintenancePageData } from "@/lib/data/maintenance";
import { previewExtendSubLink, previewNoop } from "../../preview-actions";

const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
const ph = (c: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="${c}"/></svg>`)}`;
const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

const GYPSUM = { number: "SC-2026-008", name: "مقاول الجبس القديم", scope: "أسقف جبس المجلس" };
const PAINT = { number: "SC-2026-009", name: "ورشة اللمسة للدهانات", scope: "دهانات داخلية للمجلس" };
type Fwd = NonNullable<MaintenancePageData["requests"][number]["forwards"]>[number];
const fwd = (id: string, body: string, status: Fwd["status"], o: Partial<Fwd> & { sub?: typeof PAINT } = {}): Fwd => {
  const { sub = PAINT, ...rest } = o;
  return {
    id, sub_id: sub === PAINT ? "s9" : "s8", sub_name: sub.name, sub_number: sub.number, body, status, visit_on: null, decline_reason: null, answered_at: null, done_at: null, done_photos: [],
    withdraw_reason: null, withdrawn_at: null, created_at: ago(1), ...rest,
  };
};

const DATA: MaintenancePageData = {
  canManage: true,
  canSeeCost: true,
  subLinks: true,
  members: [{ id: "u1", name: "صالح العتيبي" }, { id: "u2", name: "محمد القحطاني · مشرف" }],
  names: { u1: "صالح العتيبي", u2: "محمد القحطاني · مشرف" },
  backcharge: { record: true, decide: true, owner: true, invoices: true },
  // one story (Sara, 4هـ-1), the same as the subcontractors' preview: C-2026-002 «أبو فهد · مجلس الملقا», handed over in
  // October — gypsum ceilings by «مقاول الجبس القديم» (stopped, no mobile, no live link: the request can't go to him),
  // interior paint by «ورشة اللمسة للدهانات»; each request goes to whoever did that work. C-2026-001 «أم خالد» has none.
  requests: [
    { id: "m1", number: "MR-2026-016", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "ظهر شق بسيط في سقف المجلس جهة الشباك.", photos: [ph("#d9cbb5"), ph("#b5653e")], photo_paths: ["o/c/client/1.jpg", "o/c/client/2.jpg"], source: "client", status: "open", assigned_to: null, covered: true, cost: 0, reply: null, internal_note: null, created_at: ago(0.2), resolved_at: null, client_confirmed_at: null, subs: [GYPSUM, PAINT],
      warrantyActive: true, forwardTo: [{ id: "s8", name: GYPSUM.name, number: GYPSUM.number, scope: GYPSUM.scope, reachable: false, link_live: false, link_extendable: true, can_extend: true }, { id: "s9", name: PAINT.name, number: PAINT.number, scope: PAINT.scope, reachable: true, link_live: true }], forwards: [] },
    { id: "m2", number: "MR-2026-015", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "تقشر في دهان جدار المجلس فوق الشباك.", photos: [], source: "client", status: "in_progress", assigned_to: "u2", covered: true, cost: 0, reply: "حوّلناه لمقاول الدهان", internal_note: null, created_at: ago(2), resolved_at: null, client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT],
      forwardTo: [{ id: "s8", name: GYPSUM.name, number: GYPSUM.number, scope: GYPSUM.scope, reachable: false, link_live: false, link_extendable: true, can_extend: true }, { id: "s9", name: PAINT.name, number: PAINT.number, scope: PAINT.scope, reachable: true, link_live: true }],
      forwards: [fwd("f1", "تقشر في دهان جدار المجلس فوق الشباك.", "sent", { created_at: ago(1.8) })] },
    { id: "m3", number: "MR-2026-013", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "بقع في دهان جدار المجلس جهة الباب.", photos: [], source: "client", status: "in_progress", assigned_to: "u2", covered: true, cost: 0, reply: null, internal_note: null, created_at: ago(4), resolved_at: null, client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT],
      forwardTo: [{ id: "s8", name: GYPSUM.name, number: GYPSUM.number, scope: GYPSUM.scope, reachable: false, link_live: false, link_extendable: true, can_extend: true }, { id: "s9", name: PAINT.name, number: PAINT.number, scope: PAINT.scope, reachable: true, link_live: true }],
      forwards: [fwd("f2", "بقع في دهان جدار المجلس جهة الباب.", "accepted", { created_at: ago(3.8), answered_at: ago(3.5), visit_on: inDays(2) })] },
    // Abdulaziz's example: he declined on the 13th, our team fixed it for 480.00, the accountant recorded the deduction
    { id: "m6", number: "MR-2026-014", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "تشقق في دهان جدار المجلس الشمالي، حوالي 2 متر.", photos: [ph("#8a7f72")], photo_paths: ["o/c/client/3.jpg"], source: "client", status: "resolved", assigned_to: "u2", covered: true, cost: 480, reply: "تم الإصلاح بفريقنا", internal_note: "يومين عامل × 180 + مواد 120", created_at: ago(5), resolved_at: ago(1), client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT],
      forwardTo: [{ id: "s8", name: GYPSUM.name, number: GYPSUM.number, scope: GYPSUM.scope, reachable: false, link_live: false, link_extendable: true, can_extend: true }, { id: "s9", name: PAINT.name, number: PAINT.number, scope: PAINT.scope, reachable: true, link_live: true }],
      forwards: [fwd("f3", "تشقق في دهان جدار المجلس الشمالي، حوالي 2 متر.", "declined", { created_at: ago(4.5), answered_at: ago(3), decline_reason: "مسافر هالأسبوع" })],
      backcharges: [{ id: "b1", sub_id: "s9", sub_name: PAINT.name, amount: 480, note: "يومين عامل × 180 + مواد 120", status: "pending", auto: false, created_at: ago(1), decided_at: null, cancelled_at: null, cancel_reason: null }] },
    // repaired by our team after he declined, nothing taken off him yet: the accountant's «خصم تكلفة الإصلاح» (Sara, 4هـ-2)
    { id: "m10", number: "MR-2026-012", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "تموّج في دهان جدار المجلس خلف التلفزيون.", photos: [], source: "client", status: "resolved", assigned_to: "u2", covered: true, cost: 250, reply: "تم الإصلاح بفريقنا", internal_note: "يوم عامل 180 + مواد 70", created_at: ago(7), resolved_at: ago(2), client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT],
      forwards: [fwd("f7", "تموّج في دهان جدار المجلس خلف التلفزيون.", "declined", { created_at: ago(6.5), answered_at: ago(6), decline_reason: "ما عندي عمالة متاحة" })],
      backcharges: [] },
    { id: "m7", number: "MR-2026-011", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "فقاعات في دهان سقف المجلس.", photos: [], source: "client", status: "closed", assigned_to: "u2", covered: true, cost: 300, reply: "تم الإصلاح", internal_note: null, created_at: ago(15), resolved_at: ago(11), client_confirmed_at: ago(10), closed_at: ago(10), warrantyActive: true, subs: [GYPSUM, PAINT],
      forwards: [fwd("f4", "فقاعات في دهان سقف المجلس.", "declined", { created_at: ago(14.5), answered_at: ago(14), decline_reason: "عندي مشروع ثاني هالأسبوع" })],
      backcharges: [{ id: "b2", sub_id: "s9", sub_name: PAINT.name, amount: 300, note: null, status: "approved", auto: true, created_at: "2026-12-07T08:00:00Z", decided_at: "2026-12-07T08:00:00Z", cancelled_at: null, cancel_reason: null }] },
    { id: "m8", number: "MR-2026-009", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "بقعة رطوبة تحت شباك المجلس.", photos: [], source: "client", status: "resolved", assigned_to: "u2", covered: true, cost: 0, reply: "انتهى المقاول من الإصلاح", internal_note: null, created_at: ago(9), resolved_at: ago(6), client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT],
      forwards: [fwd("f5", "بقعة رطوبة تحت شباك المجلس.", "done", { created_at: ago(8.5), answered_at: ago(8), visit_on: inDays(-7), done_at: ago(6), done_photos: [ph("#6f6459")] })] },
    // taken off him and given back: the crack came from the wall itself, not his paint
    { id: "m11", number: "MR-2026-010", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "تشقق في دهان جدار مدخل المجلس.", photos: [], source: "client", status: "closed", assigned_to: "u2", covered: true, cost: 60, reply: "تم الإصلاح", internal_note: null, created_at: ago(24), resolved_at: ago(22), client_confirmed_at: ago(21), closed_at: ago(21), warrantyActive: true, subs: [GYPSUM, PAINT],
      forwards: [fwd("f8", "تشقق في دهان جدار مدخل المجلس.", "declined", { created_at: ago(23.5), answered_at: ago(23), decline_reason: "مشغول بمشروع ثاني" })],
      backcharges: [{ id: "b3", sub_id: "s9", sub_name: PAINT.name, amount: 60, note: null, status: "cancelled", auto: true, created_at: "2026-11-20T08:00:00Z", decided_at: "2026-11-20T08:00:00Z", cancelled_at: "2026-11-24T10:00:00Z", cancel_reason: "الشق من الجدار نفسه، مو من الدهان" }] },
    { id: "m9", number: "MR-2026-008", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "باب الصيانة في الممر ما يقفل.", photos: [], source: "staff", status: "closed", assigned_to: "u2", covered: true, cost: 60, reply: "تم تعديل باب الصيانة", internal_note: null, created_at: ago(20), resolved_at: ago(18), client_confirmed_at: ago(17), closed_at: ago(17), subs: [GYPSUM, PAINT],
      forwards: [fwd("f6", "باب الصيانة في الممر ما يقفل.", "withdrawn", { sub: GYPSUM, created_at: ago(19.8), withdraw_reason: "صلّحناه بفريقنا بنفس اليوم", withdrawn_at: ago(19) })] },
    { id: "m4", number: "MR-2026-005", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "صوت طقطقة في السقف المعلّق.", photos: [], source: "client", status: "closed", assigned_to: "u2", covered: true, cost: 0, reply: "تمت المعاينة: تمدد حراري طبيعي، لا يحتاج إصلاح", internal_note: null, created_at: ago(30), resolved_at: null, client_confirmed_at: null, closed_at: ago(29), closed_by: "u2" },
    { id: "m5", number: "MR-2026-004", contract: "C-2026-001", client: "أم خالد", client_phone: "966552223344", body: "خدش في دهان الصالة بعد نقل الأثاث.", photos: [], source: "client", status: "rejected", assigned_to: "u1", covered: false, cost: 0, reply: "الخدش من نقل الأثاث وليس عيباً في التنفيذ، ونقدر نصلحه بتكلفة بسيطة.", internal_note: null, created_at: ago(8), resolved_at: null, client_confirmed_at: null, closed_at: ago(7), closed_by: "u1" },
  ],
  warranties: [
    { number: "C-2026-002", client: "أبو فهد", handover_at: "2026-10-08T09:00:00Z", warranty_end: "2027-04-08", active: true },
    { number: "C-2026-001", client: "أم خالد", handover_at: ago(90), warranty_end: inDays(90), active: true },
  ],
};

const TAXED: Record<string, { amount: number; net: number; vat: number; invoice: string; credit_note?: string }> = {
  b1: { amount: 552, net: 480, vat: 72, invoice: "" },
  b2: { amount: 345, net: 300, vat: 45, invoice: "INV-2026-008" },
  b3: { amount: 69, net: 60, vat: 9, invoice: "INV-2026-007", credit_note: "CN-2026-002" },
};
function withTax(d: MaintenancePageData, tax: "taxed" | "no_address", held = false): MaintenancePageData {
  return {
    ...d,
    requests: d.requests.map((x) => ({
      ...x,
      // his state today on every card, as the loader gives it (Sara: the waiting one said nothing)
      backchargeTax: Object.fromEntries([...new Set(["s9", ...(x.backcharges ?? []).map((b) => b.sub_id)])].map((id) => [id, { tax, rate: 15 }])),
      backcharges: tax === "taxed" ? x.backcharges?.map((b) => (TAXED[b.id] ? { ...b, ...TAXED[b.id], invoice: TAXED[b.id].invoice || null, offset_invoiced: held && b.id === "b2" } : b)) : x.backcharges,
    })),
  };
}

// ?extra=1 (piece 4ز): requests NOT covered by the warranty, the client pays — priced as additional works, then a work order
// to a subcontractor once the client accepted. One per state: to price · priced, to send · sent, waiting for the client ·
// accepted with an order waiting for the subcontractor · his order accepted (profit line).
const XW_BASE = { contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", photos: [], source: "client" as const, assigned_to: "u2", covered: false, cost: 0, reply: null, internal_note: null, resolved_at: null, client_confirmed_at: null, warrantyActive: true, subs: [GYPSUM, PAINT] };
const xwAd = (id: string, number: string, status: string, o: { amount: number; cost?: number }) => ({ id, number, title: "دهان غرفة السائق", description: "دهان جدران وسقف غرفة السائق، لونين.", status, amount: o.amount, total: Math.round(o.amount * 115) / 100, cost: o.cost ?? null });
const xwOrder = (id: string, status: "offered" | "accepted", o: { amount: number; answered?: number }) => ({
  id, sub_name: PAINT.name, sub_number: PAINT.number, scope: "دهان جدران وسقف غرفة السائق، لونين.", amount: o.amount, includes_vat: false, net: o.amount, vat: 0, total: o.amount, cost: o.amount,
  status, answered_at: o.answered != null ? ago(o.answered) : null, decline_reason: null, withdraw_reason: null, created_at: ago(1),
});
const EXTRA_REQUESTS: MaintenancePageData["requests"] = [
  { ...XW_BASE, id: "x1", number: "MR-2026-020", body: "نبي رف جبس في المطبخ فوق المغسلة.", status: "open", created_at: ago(0.5), extra: { addendum: null, orders: [] } },
  { ...XW_BASE, id: "x2", number: "MR-2026-019", body: "تركيب كرانيش جبس في المدخل.", status: "open", created_at: ago(2), extra: { addendum: { ...xwAd("a2", "AD-2026-016", "approved", { amount: 1400, cost: 900 }), title: "كرانيش جبس المدخل", description: "تركيب كرانيش جبس 12 متر طولي في المدخل." }, orders: [] } },
  { ...XW_BASE, id: "x3", number: "MR-2026-018", body: "دهان سور الحوش من الداخل.", status: "open", created_at: ago(3), extra: { addendum: { ...xwAd("a3", "AD-2026-015", "sent", { amount: 2200, cost: 1500 }), title: "دهان سور الحوش", description: "دهان السور من الداخل، 60 م²." }, orders: [] } },
  { ...XW_BASE, id: "x4", number: "MR-2026-017", body: "نبي دهان غرفة السائق بلونين.", status: "in_progress", created_at: ago(4), extra: { addendum: xwAd("a4", "AD-2026-014", "accepted", { amount: 1800, cost: 1100 }), orders: [xwOrder("o4", "offered", { amount: 1100 })] } },
  { ...XW_BASE, id: "x5", number: "MR-2026-007", body: "دهان المستودع.", status: "in_progress", created_at: ago(6), extra: { addendum: { ...xwAd("a5", "AD-2026-013", "accepted", { amount: 1200, cost: 700 }), title: "دهان المستودع", description: "دهان جدران المستودع، لون واحد." }, orders: [{ ...xwOrder("o5", "accepted", { amount: 700, answered: 2 }), scope: "دهان جدران المستودع، لون واحد." }] } },
  // his order withdrawn (the client moved the date), a new order is to be sent (margin 30.0 % at 1,400.00); his page says it
  { ...XW_BASE, id: "x6", number: "MR-2026-006", body: "نبي دهان مجلس النساء بلون جديد.", status: "open", created_at: ago(12), extra: {
    addendum: { ...xwAd("a6", "AD-2026-012", "accepted", { amount: 2000, cost: 1300 }), title: "دهان مجلس النساء", description: "دهان جدران مجلس النساء بلون جديد، وجهين." },
    orders: [{ ...xwOrder("o6", "offered", { amount: 1300 }), status: "withdrawn" as const, withdraw_reason: "تغيّر الموعد عند العميل", scope: "دهان جدران مجلس النساء بلون جديد، وجهين." }] } },
];
const EXTRA_RIGHTS: NonNullable<MaintenancePageData["extraWork"]> = {
  price: true, order: true, seeCost: true, minMargin: 20, vatRate: 15, companyRegistered: true,
  // «ورشة اللمسة» isn't VAT-registered (as on his own page's preview); the gypsum one is, with no live link
  subs: [{ id: "s9", number: PAINT.number, name: PAINT.name, registered: false, link_live: true }, { id: "s10", number: "SC-2026-010", name: "شركة الأمان للمقاولات", registered: true, link_live: true }, { id: "s8", number: GYPSUM.number, name: GYPSUM.name, registered: true, link_live: false }],
};

export default async function PreviewMaintenance({ searchParams }: { searchParams: Promise<{ r?: string; contract?: string; tax?: string; extra?: string }> }) {
  const t = await getTranslations("maintenance");
  const { r, contract, tax, extra } = await searchParams;
  // ?tax=taxed: «ورشة اللمسة» VAT-registered with his address (4هـ-3) — deductions carry our VAT and invoices (the
  // subcontractors' `?tax=1` preview has the same figures); ?tax=no_address: registered, his address missing (the waiting
  // deduction can't be approved — said on it); ?tax=held: his tax invoice on the approved one's offset (cancel said, not offered)
  const data: MaintenancePageData = tax === "taxed" || tax === "no_address" ? withTax(DATA, tax) : tax === "held" ? withTax(DATA, "taxed", true) : extra ? { ...DATA, requests: [...EXTRA_REQUESTS, ...DATA.requests], extraWork: EXTRA_RIGHTS } : DATA;
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProjectsTabs base="/dev/preview" subs />
      <MaintenanceView data={data} focus={r ?? null} contract={typeof contract === "string" && /^C-\d{4}-\d{3,6}$/.test(contract) ? contract : null} base="/dev/preview" actions={{ update: previewNoop, create: previewNoop, forward: previewNoop, withdraw: previewNoop, extendLink: previewExtendSubLink, recordBackcharge: previewNoop, decideBackcharge: previewNoop, cancelBackcharge: previewNoop, priceExtra: previewNoop, sendExtra: previewNoop, offerOrder: previewNoop, withdrawOrder: previewNoop }} />
    </div>
  );
}
