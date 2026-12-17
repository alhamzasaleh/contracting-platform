import ar from "../../../messages/ar.json";
import { paymentDue } from "@/lib/contracts";
import { stagePeriod } from "@/lib/execution";
import { projectLabel } from "@/lib/project-label";
import type { WaTemplateName } from "@/lib/whatsapp/templates";

/**
 * A queued client message (public.client_messages: kind + params written by the database) → the
 * WhatsApp template it is sent as and its values, in Arabic (the templates are Arabic). Pure.
 * Unknown kinds return null (never a wrong message).
 */
export type ClientMessageKind =
  | "receipt" | "maintenance_done" | "maintenance_received" | "maintenance_closed" | "maintenance_rejected"
  | "payment_request" | "payment_late" | "transfer_rejected" | "stage_done" | "stage_update" | "stage_final" | "measurement" | "addendum"
  | "survey_booked" | "request_declined" | "partner_paid" | "sub_paid" | "sub_refund"
  | "maintenance_update" | "stage_received" | "handover_done" | "warranty_ending" | "credit_due" | "refund_paid"
  | "quote_pending" | "contract_pending" | "partner_reward_due" | "sub_agreement" | "sub_due" | "sub_warranty" | "sub_agreement_sign" | "sub_order" | "salary_paid" | "document_expiry";

const c = ar.contract as Record<string, string>;
const s = (v: unknown) => (v == null ? "" : String(v));

/**
 * A quoted text inside a template: at most `max` letters cut at a word with «…», never ending on its own full
 * stop or comma (the template closes the quote itself — Sara, 4هـ-1).
 */
export function waExcerpt(text: string, max: number): string {
  const tidy = (x: string) => x.replace(/[\s.،,؛;:!؟?…\-–]+$/u, "");
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return tidy(t);
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${tidy(at > max / 2 ? cut.slice(0, at) : cut)}…`;
}

/** «12,000.00 ر.س» (Western digits, as everywhere in the app). */
export function waMoney(v: unknown): string {
  const n = Number(v ?? 0);
  return `${(Number.isFinite(n) ? n : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

const dateFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Riyadh" });
const timeFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" });

/** «الأحد 6 ديسمبر الساعة 3:00 م» for a moment (Riyadh). */
export function waMoment(iso: unknown): string {
  const d = new Date(s(iso));
  if (Number.isNaN(d.getTime())) return "—";
  return `${dateFmt.format(d)} الساعة ${timeFmt.format(d)}`;
}

const fullDateFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const monthFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { month: "long", year: "numeric", timeZone: "UTC" });

/** «الأحد، 6 يونيو 2027» for a calendar day (YYYY-MM-DD). */
export function waDay(day: unknown): string {
  const d = s(day).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? fullDateFmt.format(new Date(`${d}T00:00:00Z`)) : "—";
}

const paydayFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** «الخميس 24 ديسمبر» for a payday (YYYY-MM-DD): no year, no comma (piece 4و). */
export function waPayday(day: unknown): string {
  const d = s(day).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "—";
  return paydayFmt.formatToParts(new Date(`${d}T00:00:00Z`)).map((x) => (x.type === "literal" ? x.value.replace("،", " ") : x.value)).join("").replace(/\s+/g, " ").trim();
}

/** A subcontractor's payday that passed while his message waited for the sending hours (Riyadh): never sent late. */
export function paydayPassed(p: { payday?: unknown }, now: Date = new Date()): boolean {
  const d = s(p.payday).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return d < today;
}

/** «نوفمبر 2026» for a payroll month (YYYY-MM or a date in it). */
export function waMonth(month: unknown): string {
  const m = s(month).slice(0, 7);
  return /^\d{4}-\d{2}$/.test(m) ? monthFmt.format(new Date(`${m}-01T00:00:00Z`)) : "—";
}

const DOCS: Record<string, string> = { id: "الإقامة", passport: "جواز السفر", insurance: "التأمين الطبي" };

/** «يوم الأحد 6 ديسمبر الساعة 10:00 ص» for a visit day + time (Riyadh), the time only when set. */
export function waVisit(date: unknown, time: unknown): string {
  const day = s(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "—";
  const t = s(time).slice(0, 5);
  const d = new Date(`${day}T${/^\d{2}:\d{2}$/.test(t) ? t : "12:00"}:00+03:00`);
  return /^\d{2}:\d{2}$/.test(t) ? `يوم ${dateFmt.format(d)} الساعة ${timeFmt.format(d)}` : `يوم ${dateFmt.format(d)}`;
}

/**
 * The project as the client knows it (owner, Dec 2026: «they don't know our numbering»): its own
 * name (the survey's «اسم المشروع», `project_title` — read when the message is sent by
 * `public.client_message_project`), else the work («دهانات داخلية»), and only as a last resort our
 * number (a failed read must still send a message).
 */
/**
 * A survey visit that is no longer ahead (Riyadh): before today, today without a time,
 * or today at a time already past. Mirrors `private.wa_survey_visit` — checked again when
 * a queued message is sent (it may have waited for the sending hours).
 */
export function visitPassed(p: { date?: unknown; time?: unknown }, now: Date = new Date()): boolean {
  if (typeof p.date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(p.date)) return true;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now).map((x) => [x.type, x.value]),
  );
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const day = p.date.slice(0, 10);
  if (day !== today) return day < today;
  if (typeof p.time !== "string" || !/^\d{2}:\d{2}/.test(p.time)) return true;
  const time = p.time.length === 5 ? `${p.time}:00` : p.time.slice(0, 8);
  return time <= `${parts.hour}:${parts.minute}:${parts.second}`;
}

export function waProject(p: Record<string, unknown>): string {
  return s(p.project_title).trim() || c[`work_${s(p.project_service)}`] || s(p.contract || p.project || p.number) || "—";
}

/** A label that starts with one of our numbers («AD-2026-001 — سقف المجلس», an addendum's receipt) without it. */
export const withoutDocNumber = (label: string) => label.replace(/^[A-Z]{1,3}-\d{4}-\d+\s*(—|-)?\s*/, "").trim() || "—";

/** For a success partner / subcontractor (several clients): «العميل · اسم المشروع». */
export function waPartnerProject(p: Record<string, unknown>): string {
  const client = s(p.project_client).trim();
  return client ? projectLabel(client, s(p.project_title) || c[`work_${s(p.project_service)}`]) : waProject(p);
}

/** The payment as the contract names it: «الثانية · عند استلام مرحلة …», a settlement, or an additional work. */
export function waPaymentLine(p: Record<string, unknown>): string {
  if (p.addendum) return p.title ? `ملحق الأعمال الإضافية «${s(p.title)}»` : "ملحق الأعمال الإضافية";
  if (p.pay_kind === "measurement") return (ar.measure as Record<string, string>).settlementLabel;
  const d = paymentDue({ label: s(p.label), due_event: s(p.due_event) || null }, (e) => c[`event_${e}`] ?? e, (stage) => c.due_stage.replace("{stage}", stage));
  // a supply-and-install contract (items) says «عند الموافقة على العرض», never «توقيع العقد» / «توريد المواد»
  const items = p.project_service === "items" || p.service === "items";
  // supply only (no installation): the last payment is due «عند الاستلام»
  const ev = items && p.project_supply === true && d.event === "handover" ? "handoverSupply" : d.event;
  const due = ev ? (items ? (ar.items as Record<string, string>)[`on_${ev}`] : undefined) ?? c[`due_${ev}`] : d.text;
  // a stage payment has no name of its own: «الدفعة n» as the contract's schedule says
  const named = d.name ?? (p.due_event === "stage" && Number(p.seq) > 0 ? c.paymentN.replace("{n}", s(p.seq)) : null);
  return named && due ? `${named} · ${due}` : due ?? s(p.label);
}

export function clientTemplate(kind: string, p: Record<string, unknown>): { name: WaTemplateName; values: string[] } | null {
  const name = s(p.name) || "عميلنا";
  switch (kind as ClientMessageKind) {
    case "receipt":
      return { name: "lcp_receipt", values: [name, waMoney(p.amount), withoutDocNumber(s(p.label)), waProject(p), s(p.number)] };
    case "maintenance_done":
      return { name: "lcp_maintenance_done", values: [name, s(p.number), waProject(p)] };
    case "maintenance_received":
      return { name: "lcp_maintenance_received", values: [name, s(p.number), waProject(p)] };
    case "maintenance_closed":
      return { name: "lcp_maintenance_closed", values: [name, s(p.number), waProject(p)] };
    case "maintenance_rejected":
      return { name: "lcp_maintenance_declined", values: [name, s(p.number), waProject(p)] };
    case "maintenance_update":
      return { name: "lcp_maintenance_update", values: [name, s(p.number), waProject(p), s(p.reply) || "—"] };
    case "payment_request":
      return { name: "lcp_payment_due", values: [name, waPaymentLine(p), waProject(p), waMoney(p.amount)] };
    case "payment_late":
      return { name: "lcp_payment_overdue", values: [name, waPaymentLine(p), waProject(p), waMoney(p.amount), s(p.days)] };
    case "transfer_rejected":
      return { name: "lcp_transfer_rejected", values: [name, waMoney(p.amount), waProject(p), s(p.reason) || "ما وصلنا المبلغ"] };
    case "stage_done":
      return { name: "lcp_stage_done", values: [name, s(p.stage), waProject(p), c[`period_${stagePeriod(s(p.accepted_at) || null)}`], waMoment(p.deemed_at)] };
    case "stage_update":
      return { name: "lcp_stage_update", values: [name, waProject(p), s(p.stage)] };
    case "stage_final":
      // «توريد فقط»: the items reached the site — confirm or remark within the period, else deemed received
      return p.supply
        ? { name: "lcp_supply_delivered", values: [name, waProject(p), c[`period_${stagePeriod(s(p.accepted_at) || null)}`], waMoment(p.deemed_at)] }
        : { name: "lcp_stage_final", values: [name, s(p.stage), waProject(p)] };
    case "measurement":
      return { name: "lcp_measurement", values: [name, waProject(p)] };
    case "addendum":
      return { name: "lcp_addendum", values: [name, s(p.title) || "—", waProject(p), waMoney(p.amount)] };
    case "survey_booked":
      return { name: "lc_survey_booked", values: [name, waVisit(p.date, p.time)] };
    case "request_declined":
      return { name: "lc_request_declined", values: [name] };
    case "partner_paid":
      return { name: "lcp_partner_paid", values: [name, waMoney(p.amount), waPartnerProject(p), s(p.voucher)] };
    // piece 4ح: «صالح حتى» when his link is live when sent, else nothing about his page; never our SP number
    case "sub_paid":
      return p.link_until
        ? { name: "lcp_sub_paid_until", values: [name, waMoney(p.amount), waPartnerProject(p), waDay(p.link_until)] }
        : { name: "lcp_sub_paid_nolink", values: [name, waMoney(p.amount), waPartnerProject(p)] };
    case "sub_refund":
      return p.link_until
        ? { name: "lcp_sub_refund_until", values: [name, waMoney(p.amount), waPartnerProject(p), waDay(p.link_until)] }
        : { name: "lcp_sub_refund_nolink", values: [name, waMoney(p.amount), waPartnerProject(p)] };
    case "stage_received":
      return { name: "lcp_stage_received", values: [name, s(p.stage), waProject(p)] };
    case "handover_done":
      // «توريد فقط»: received by his signature, or deemed received
      if (p.supply) return { name: p.deemed ? "lcp_supply_deemed" : "lcp_supply_received", values: [name, waProject(p)] };
      // no warranty (0 months): the message never names one
      return p.warranty_end ? { name: "lcp_handover_done", values: [name, waProject(p), waDay(p.warranty_end)] } : { name: "lcp_handover_final", values: [name, waProject(p)] };
    case "warranty_ending":
      return { name: "lcp_warranty_ending", values: [name, waProject(p), waDay(p.warranty_end)] };
    case "credit_due":
      return { name: "lcp_measure_settlement", values: [name, waProject(p), waMoney(p.amount)] };
    case "refund_paid":
      return { name: "lcp_refund_paid", values: [name, waMoney(p.amount), waProject(p)] };
    case "quote_pending":
      return { name: "lcp_quote_pending", values: [name, waProject(p)] };
    case "contract_pending":
      return { name: "lcp_contract_reminder", values: [name, waProject(p)] };
    case "partner_reward_due":
      return { name: "lcp_partner_reward_due", values: [name, waMoney(p.amount), waPartnerProject(p)] };
    case "sub_due":
      return {
        name: "lcp_sub_due",
        values: [name, waMoney(p.amount), waPartnerProject(p),
          p.event === "stage" && s(p.stage) ? `بعد استلام العميل مرحلة «${s(p.stage)}»` : "عن مقدّم الاتفاقية",
          `يوم ${waPayday(p.payday)}`],
      };
    case "sub_warranty":
      return p.link_until
        ? { name: "lcp_sub_warranty_until", values: [name, waPartnerProject(p), waExcerpt(s(p.body), 100), waDay(p.link_until)] }
        : { name: "lcp_sub_warranty_nolink", values: [name, waPartnerProject(p), waExcerpt(s(p.body), 100)] };
    // piece 5ب: sent only with a live link; a link gone meanwhile drops it (he can't sign without his page)
    case "sub_agreement_sign":
      return p.link_until ? { name: "lcp_sub_agreement_sign", values: [name, waPartnerProject(p), waDay(p.link_until)] } : null;
    // piece 4ز: his work order, answered only from his page — sent only with a live link
    case "sub_order":
      return p.link_until ? { name: "lcp_sub_order", values: [name, waPartnerProject(p), waMoney(p.amount), waDay(p.link_until)] } : null;
    case "sub_agreement":
      return p.link_until
        ? { name: "lcp_sub_agreement_until", values: [name, waPartnerProject(p), waDay(p.link_until)] }
        : { name: "lcp_sub_agreement_nolink", values: [name, waPartnerProject(p)] };
    case "salary_paid":
      return { name: "lc_salary_paid", values: [name, waMonth(p.month), waMoney(p.amount)] };
    case "document_expiry":
      return { name: "lc_document_expiry", values: [name, DOCS[s(p.doc)] ?? s(p.doc), waDay(p.expires)] };
    default:
      return null;
  }
}
