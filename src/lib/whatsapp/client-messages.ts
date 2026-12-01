import ar from "../../../messages/ar.json";
import { paymentDue } from "@/lib/contracts";
import { stagePeriod } from "@/lib/execution";
import type { WaTemplateName } from "@/lib/whatsapp/templates";

/**
 * A queued client message (public.client_messages: kind + params written by the database) → the
 * WhatsApp template it is sent as and its values, in Arabic (the templates are Arabic). Pure.
 * Unknown kinds return null (never a wrong message).
 */
export type ClientMessageKind =
  | "receipt" | "maintenance_done" | "maintenance_received" | "maintenance_closed" | "maintenance_rejected"
  | "payment_request" | "payment_late" | "transfer_rejected" | "stage_done" | "stage_final" | "measurement" | "addendum"
  | "survey_booked" | "request_declined" | "partner_paid" | "sub_paid";

const c = ar.contract as Record<string, string>;
const s = (v: unknown) => (v == null ? "" : String(v));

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

/** «يوم الأحد 6 ديسمبر الساعة 10:00 ص» for a visit day + time (Riyadh), the time only when set. */
export function waVisit(date: unknown, time: unknown): string {
  const day = s(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "—";
  const t = s(time).slice(0, 5);
  const d = new Date(`${day}T${/^\d{2}:\d{2}$/.test(t) ? t : "12:00"}:00+03:00`);
  return /^\d{2}:\d{2}$/.test(t) ? `يوم ${dateFmt.format(d)} الساعة ${timeFmt.format(d)}` : `يوم ${dateFmt.format(d)}`;
}

/** The payment as the contract names it: «الثانية — عند استلام مرحلة …», a settlement, or an additional work. */
export function waPaymentLine(p: Record<string, unknown>): string {
  if (p.addendum) return `ملحق الأعمال الإضافية ${s(p.addendum)}${p.title ? ` — ${s(p.title)}` : ""}`;
  if (p.pay_kind === "measurement") return (ar.measure as Record<string, string>).settlementLabel;
  const d = paymentDue({ label: s(p.label), due_event: s(p.due_event) || null }, (e) => c[`event_${e}`] ?? e);
  const due = d.event ? c[`due_${d.event}`] : d.text;
  return d.name && due ? `${d.name} — ${due}` : due ?? s(p.label);
}

export function clientTemplate(kind: string, p: Record<string, unknown>): { name: WaTemplateName; values: string[] } | null {
  const name = s(p.name) || "عميلنا";
  switch (kind as ClientMessageKind) {
    case "receipt":
      return { name: "lc_receipt", values: [name, waMoney(p.amount), s(p.label), s(p.contract), s(p.number)] };
    case "maintenance_done":
      return { name: "lc_maintenance_done", values: [name, s(p.number)] };
    case "maintenance_received":
      return { name: "lc_maintenance_received", values: [name, s(p.number)] };
    case "maintenance_closed":
      return { name: "lc_maintenance_closed", values: [name, s(p.number)] };
    case "maintenance_rejected":
      return { name: "lc_maintenance_rejected", values: [name, s(p.number)] };
    case "payment_request":
      return { name: "lc_payment_request", values: [name, waPaymentLine(p), s(p.contract), waMoney(p.amount)] };
    case "payment_late":
      return { name: "lc_payment_late", values: [name, waPaymentLine(p), s(p.contract), waMoney(p.amount), s(p.days)] };
    case "transfer_rejected":
      return { name: "lc_transfer_rejected", values: [name, waMoney(p.amount), s(p.contract), s(p.reason) || "ما وصلنا المبلغ"] };
    case "stage_done":
      return { name: "lc_stage_done", values: [name, s(p.stage), s(p.contract), c[`period_${stagePeriod(s(p.accepted_at) || null)}`], waMoment(p.deemed_at)] };
    case "stage_final":
      return { name: "lc_stage_final", values: [name, s(p.stage), s(p.contract)] };
    case "measurement":
      return { name: "lc_measurement", values: [name, s(p.number), s(p.contract)] };
    case "addendum":
      return { name: "lc_addendum", values: [name, s(p.number), s(p.title), waMoney(p.amount)] };
    case "survey_booked":
      return { name: "lc_survey_booked", values: [name, waVisit(p.date, p.time)] };
    case "request_declined":
      return { name: "lc_request_declined", values: [name] };
    case "partner_paid":
      return { name: "lc_partner_paid", values: [name, waMoney(p.amount), s(p.contract), s(p.voucher)] };
    case "sub_paid":
      return { name: "lc_sub_paid", values: [name, waMoney(p.amount), s(p.project), s(p.voucher)] };
    default:
      return null;
  }
}
