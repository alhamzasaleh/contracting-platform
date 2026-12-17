/**
 * Notifications (§3.18)، shared types and the WhatsApp text (Arabic, the
 * owner's language). In-app text comes from messages/*.json ("notify" namespace).
 */
import type { NotificationKind } from "@/lib/supabase/database.types";
import { numberWithProject } from "./project";
import { ownerReminderDay } from "@/lib/finance/owner-account";

export const NOTIFICATION_KINDS: NotificationKind[] = [
  "approval", "approval_reminder", "client_note", "stage_confirmed", "contract_accepted", "addendum_accepted", "payment_received", "payment_late", "doc_expiry", "maintenance_request",
  "project_delay", "project_over_budget", "project_losing", "missed_visit", "agreement_review",
  "quote_accepted", "quote_changes_requested", "quote_rejected", "commission_due", "measurement_approved", "measurement_objected", "measurement_waiting", "measurement_credit", "commission_overpaid",
  "price_rise", "price_drop", "price_stale", "quote_price_rise", "quote_opened", "contract_opened", "service_request", "transfer_proof", "wa_message", "quote_needs_vat", "subcontractor_due", "subcontractor_payday", "maintenance_sub_reply", "sub_backcharge", "sub_link_expiring", "sub_payment_not_received", "sub_agreement_signed", "owner_advance", "sub_order_answer",
];

export type NotificationItem = { id: string; kind: NotificationKind; params: Record<string, unknown>; link: string | null; read: boolean; created_at: string };

const WA_KIND: Record<string, string> = { image: "صورة", document: "ملف", audio: "رسالة صوتية", video: "فيديو", sticker: "ملصق", location: "موقعه", contacts: "جهة اتصال", reaction: "تفاعلاً" };
const DOC: Record<string, string> = { id: "الإقامة/الهوية", passport: "الجواز", insurance: "التأمين الطبي" };
const UNIT_AR: Record<string, string> = { L: "لتر", kg: "كجم", m: "م", m2: "م²", bar: "عود", sheet: "لوح", piece: "قطعة", box: "علبة", roll: "لفة", bag: "كيس", pack: "عبوة" };
const packSize = (p: Record<string, unknown>) => `${p.size ?? ""} ${UNIT_AR[String(p.unit ?? "")] ?? ""}`.trim();
/** «الخميس 17 ديسمبر» for a yyyy-mm-dd day (WhatsApp / push: Arabic) */
const payDay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`)) : "");
const subsCount = (n: number) => (n === 1 ? "مقاول واحد" : n === 2 ? "مقاولين" : n <= 10 ? `${n} مقاولين` : `${n} مقاولاً`);
const money = (v: unknown) => (typeof v === "number" || typeof v === "string" ? `${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })} ر.س` : "");

/** One plain line for a WhatsApp template body parameter. */
export function whatsappText(kind: NotificationKind, p: Record<string, unknown>): string {
  // the project's name follows its number (a maintenance request: its contract) — see ./project
  const projectKey = kind === "maintenance_request" || kind === "maintenance_sub_reply" || kind === "sub_backcharge" ? "contract" : "number";
  const s = (k: string) => (p[k] == null ? "" : k === projectKey ? numberWithProject(String(p[k]), p.project) : String(p[k]));
  switch (kind) {
    case "approval":
      return `طلب موافقة جديد ${s("number")}`.trim();
    case "approval_reminder":
      return `تذكير: طلب موافقة ما زال ينتظرك ${s("number")}`.trim();
    case "client_note":
      return `ملاحظة جديدة من العميل على ${s("number")}: ${s("body")}`;
    case "stage_confirmed":
      if (p.final) return `العميل وقّع الاستلام النهائي لـ ${s("number")}`;
      // no remarks within the period: taken as received, its payment requested (owner, Nov 2026)
      return p.auto ? `اعتُبرت مرحلة «${s("stage")}» في ${s("number")} مستلمة تلقائياً، مرّت المهلة بدون ملاحظات${p.payment ? " وطُلبت دفعتها" : ""}` : `العميل أكّد استلام مرحلة «${s("stage")}» في ${s("number")}`;
    case "contract_accepted":
      return `وافق العميل على العقد ${s("number")}`;
    case "addendum_accepted":
      return `وافق العميل على الملحق ${s("number")} (${s("title")})`;
    case "payment_received":
      return `استلمنا ${money(p.amount)}، ${s("label")} (${s("number")})`;
    case "payment_late":
      return `دفعة متأخرة ${s("days")} يوم: ${s("label")} (${s("number")})، المتبقي ${money(p.amount)}`;
    case "maintenance_request":
      return `طلب صيانة جديد ${s("number")} على ${s("contract")}: ${s("body")}`;
    case "project_delay":
      return `المشروع ${s("number")} (${s("client")}) متأخر ${s("days")} يوم عن موعد التسليم`;
    case "project_over_budget":
      return `مواد المشروع ${s("number")} (${s("client")}) تجاوزت التقدير بـ ${s("percent")}%`;
    case "project_losing":
      return Number(p.profit) < 0
        ? `المشروع ${s("number")} (${s("client")}) يخسر، الربح الفعلي ${money(p.profit)}`
        : `ربح المشروع ${s("number")} (${s("client")}) أقل من نصف المتوقع، الفعلي ${money(p.profit)}`;
    case "subcontractor_due": {
      const when = p.stage ? `عند استلام العميل مرحلة ${s("stage")}` : "عند الموافقة على العرض";
      return p.days
        ? `دفعة مقاول الباطن ${s("name")} على ${s("number")} مستحقة من ${Number(p.days) <= 10 ? `${s("days")} أيام` : `${s("days")} يوماً`} وما انصرفت، ${money(p.amount)}`
        : `استحقت دفعة مقاول الباطن ${s("name")} على ${s("number")}: الدفعة ${s("seq")} ${when}، ${money(p.amount)}${p.payday ? ` · يُصرف ${payDay(p.payday)}` : ""}`;
    }
    case "maintenance_sub_reply": {
      const who = `مقاول الباطن ${s("name")}`;
      const on = `طلب الصيانة ${s("number")}${p.contract ? ` على ${s("contract")}` : ""}`;
      switch (p.action) {
        case "accepted": return `قبل ${who} ${on}${p.visit_on ? `، وزيارته يوم ${payDay(p.visit_on)}` : ""}`;
        case "declined": return `اعتذر ${who} عن ${on}${p.reason ? `: ${s("reason")}` : ""}`;
        case "done": return `أنهى ${who} ${on}، راجعه وأبلغ العميل`;
        default: return `${who} ما ردّ على ${on} من يومي عمل`;
      }
    }
    case "sub_backcharge":
      return `خصم ${money(p.amount)} من مستحق مقاول الباطن ${s("name")}: إصلاح طلب الصيانة ${s("number")}${p.contract ? ` على ${s("contract")}` : ""} بعد اعتذاره، ينتظر موافقتك`;
    case "sub_payment_not_received":
      return p.received
        ? `مقاول الباطن ${s("name")} (${String(p.number ?? "")}) أكّد استلام السند ${s("voucher")} (${money(p.amount)}) بعد ما بلّغ إنه ما وصله`
        : `مقاول الباطن ${s("name")} (${String(p.number ?? "")}) يقول السند ${s("voucher")} (${money(p.amount)}) ما وصله${p.note ? `: ${s("note")}` : ""}`;
    case "sub_agreement_signed":
      return p.remark
        ? `مقاول الباطن ${s("name")} (${String(p.number ?? "")}) عنده ملاحظة على الاتفاقية ${s("agreement")}${p.contract ? ` في ${s("contract")}` : ""}: ${s("remark")}`
        : `مقاول الباطن ${s("name")} (${String(p.number ?? "")}) وقّع الاتفاقية ${s("agreement")}${p.contract ? ` في ${s("contract")}` : ""}`;
    case "sub_order_answer":
      return p.action === "accepted"
        ? `قبل مقاول الباطن ${s("name")} أمر العمل الإضافي${p.contract ? ` في ${s("contract")}` : ""}، وانضافت له اتفاقيته`
        : `اعتذر مقاول الباطن ${s("name")} عن أمر العمل الإضافي${p.contract ? ` في ${s("contract")}` : ""}: ${s("reason")}`;
    case "owner_advance": {
      // the owner's advance to himself (piece 5د-2): its day, then how far past its back-by day
      const since = `عليك سلفة ${money(p.amount)} من ${ownerReminderDay(p.moved_on)}`;
      if (p.due_on) return Number(p.days) <= 0 ? `${since}، موعد رجوعها اليوم` : `${since}، موعد رجوعها كان ${ownerReminderDay(p.due_on)}`;
      return `${since}، مضى عليها ${Number(p.days)} يوماً`;
    }
    case "sub_link_expiring":
      return `رابط صفحة مقاول الباطن ${s("name")} ينتهي ${payDay(p.day)}، مدّده إذا يحتاجه`;
    case "subcontractor_payday":
      return `صرف مقاولي الباطن اليوم: ${subsCount(Number(p.count))}، المجموع ${money(p.amount)}${Number(p.late) > 0.005 ? `، منها متأخر ${money(p.late)}` : ""}`;
    case "agreement_review":
      if (p.stage_moved) return `مرحلة «${s("stage_moved")}» ما عادت في ${s("number")}، فانتقلت الدفعة ${s("seq")} لمقاول الباطن ${s("name")} إلى «${s("stage")}»`;
      if (p.cancelled) return `أُلغي ${s("number")}، وإجمالي المدفوع لمقاول الباطن ${s("name")} أكثر من قيمة أعماله المنفذة بـ ${money(p.overpaid)}، ويبقى الفرق رصيداً مديناً على المقاول`;
      if (p.adjusted != null) return `اعتُمد كشف القياس ${s("addendum")} على ${s("number")}، وتعدّلت كمية اتفاقيات مقاولي الباطن بالمتر على الأمتار الفعلية (${s("adjusted")})`;
      if (p.overpaid != null) return `بعد كشف القياس ${s("addendum")} على ${s("number")}، إجمالي المدفوع لمقاول الباطن ${s("name")} أكثر من قيمة أعماله المنفذة بـ ${money(p.overpaid)}`;
      if (s("addendum").startsWith("MS-")) return `اعتُمد كشف القياس ${s("addendum")} على ${s("number")}، راجع كمية اتفاقيات مقاولي الباطن بالمتر (${s("count")})`;
      return `الملحق ${s("addendum")} على ${s("number")} مقبول، راجع كمية وسعر اتفاقيات مقاولي الباطن (${s("count")})`;
    case "quote_accepted":
      return `وافق العميل ${s("name")} على عرض السعر ${s("number")}`;
    case "quote_opened":
      return `فتح العميل ${s("name")} عرض السعر ${s("number")}`;
    case "contract_opened":
      return `فتح العميل ${s("name")} العقد ${s("number")}`;
    case "quote_needs_vat":
      if (p.opened) return `فتح العميل ${s("name")} ${s("number")} ويشوف «العرض قيد التحديث»، لأنه انسعّر بدون ضريبة قبل التسجيل`;
      return `${s("number")} للعميل ${s("name")} انسعّر بدون ضريبة قبل تسجيل الشركة، افتحه وراجعه`;
    case "quote_changes_requested":
      return `العميل طلب تعديل على عرض السعر ${s("number")}: ${s("note")}`;
    case "quote_rejected":
      return `العميل اعتذر عن عرض السعر ${s("number")}${s("note") ? `: ${s("note")}` : ""}`;
    case "commission_due":
      return `مكافأة شريك النجاح ${s("marketer")} مستحقة الصرف، ${money(p.amount)} (${s("number")})`;
    case "measurement_approved":
      return `العميل وقّع كشف القياس ${s("measurement")} على ${s("number")}، الفرق ${money(p.amount)}`;
    case "measurement_objected":
      return `العميل اعترض على كشف القياس ${s("measurement")} على ${s("number")}`;
    case "commission_overpaid":
      return `انصرف لشريك النجاح ${s("marketer")} أكثر من مكافأته بعد تسوية الأمتار بـ ${money(p.amount)} (${s("number")})`;
    case "price_rise":
      return `${s("supplier")} رفع سعر ${s("material")} (${packSize(p)}) من ${money(p.from)} إلى ${money(p.to)}، ${s("percent")}%`;
    case "price_drop":
      return p.basis === "preferred"
        ? `${s("supplier")} أرخص من المورد المفضّل في ${s("material")} (${packSize(p)}): ${money(p.to)} بدل ${money(p.from)}، ${s("percent")}%`
        : `${s("supplier")} سعره أقل من المعتاد في ${s("material")} (${packSize(p)}): ${money(p.to)} والمعتاد ${money(p.from)}`;
    case "price_stale":
      return `${s("count")} من المواد أسعارها قديمة (أكثر من ${s("days")} يوم) أو انتهى عرض المورد، راجعها`;
    case "quote_price_rise":
      return `عرض السعر ${s("number")} محسوب على ${money(p.from)} لـ ${s("material")} (${packSize(p)}) والسعر الحين ${money(p.to)}، ${s("percent")}%`;
    case "service_request":
      return p.moved
        ? `${s("name")} غيّر موعد المعاينة في الطلب ${s("number")} إلى ${s("date")} ${s("time")}`
        : `طلب خدمة جديد من الموقع ${s("number")}: ${s("name")}، ${s("city")}، ${s("date")} ${s("time")}`;
    case "transfer_proof":
      return p.waiting
        ? `إيصال حوالة ${s("client")} ${money(p.amount)}، ${s("label")} (${s("number")}) ينتظر تأكيدك من ${s("waiting")} يوم`
        : `${s("client")} رفع إيصال حوالة ${money(p.amount)}، ${s("label")} (${s("number")})${p.flagged ? "، فيه ملاحظات راجعها" : ""}. تأكّد من وصولها للحساب قبل تسجيلها`;
    case "wa_message":
      return s("body") ? `رسالة واتساب جديدة من ${s("name")}: ${s("body")}` : `${s("name")} أرسل ${WA_KIND[s("kind")] ?? "رسالة"} على واتساب الشركة`;
    case "measurement_waiting":
      return `كشف القياس ${s("measurement")} على ${s("number")}، ينتظر رد العميل من ${s("days")} أيام`;
    case "measurement_credit":
      return `مبلغ مستحق للعميل ${money(p.amount)} من كشف القياس ${s("measurement")} على ${s("number")}، سجّل صرفه`;
    case "missed_visit":
      return `ما فيه زيارة موقع للمشروع ${s("number")} (${s("client")}) من ${s("days")} أيام`;
    case "doc_expiry":
      return Number(p.days) <= 0 ? `انتهت ${DOC[s("doc")] ?? ""} للموظف ${s("name")}` : `${DOC[s("doc")] ?? ""} للموظف ${s("name")} تنتهي بعد ${s("days")} يوم`;
  }
}

/** Messages to clients (receipt issued, maintenance done)، plain Arabic, no links (the client opens their own page). */
export function clientMessageText(kind: "receipt" | "maintenance_done", p: Record<string, unknown>): string {
  const s = (k: string) => (p[k] == null ? "" : String(p[k]));
  if (kind === "receipt") {
    return `مرحباً ${s("name")}، استلمنا ${money(p.amount)}، ${s("label")} (عقد ${s("contract")}). سند القبض رقم ${s("number")} متاح في صفحة مشروعك. شكراً لك.`;
  }
  return `مرحباً ${s("name")}، تم إنجاز طلب الصيانة ${s("number")}${s("reply") ? `: ${s("reply")}` : ""}. فضلاً أكّد الاستلام من صفحة مشروعك.`;
}

/** Only links inside the app, optionally with a #section (push notifications open them as given). */
export const safeLink = (link: string | null) =>
  // "/" is the public site: a link to it (old notifications, a deleted item) opens the staff home
  link && /^\/[A-Za-z0-9/_?=&%.-]*(#[A-Za-z0-9_-]+)?$/.test(link) && !link.startsWith("//") && !/^\/(?:[?#]|$)/.test(link) ? link : "/dashboard";
