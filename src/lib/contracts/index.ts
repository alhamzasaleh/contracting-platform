/**
 * Contracts (Phase 4) — pure helpers: payment schedule amounts, the 75 %
 * first-payment warning, suggested duration and link expiry.
 */
import type { ServiceKind } from "@/lib/pricing";

export type DueEvent = "signing" | "material_supply" | "board_closing" | "primer_done" | "handover" | "custom" | "stage";
export type PaymentDraft = { label: string; percent: number; due_event: DueEvent };

const DUE_EVENTS: readonly string[] = ["signing", "material_supply", "board_closing", "primer_done", "handover"];
/** the editor's default payment names (contract.event_* in both languages; a test keeps them equal) — a name saved in either language that only repeats its event */
export const EVENT_NAMES: Record<string, readonly string[]> = {
  signing: ["عند توقيع العقد", "On signing"],
  material_supply: ["بعد توريد المواد", "After material supply"],
  board_closing: ["بعد تقفيل الألواح", "After board closing"],
  primer_done: ["بعد الأساس", "After primer"],
  handover: ["عند التسليم النهائي", "On final handover"],
};
/**
 * Changing a payment's «when» in the editor: a name that was only the old event's (or empty) takes
 * the new event's name, so the contract never reads «بعد تقفيل الألواح | عند التسليم النهائي»; «other»
 * empties it so the owner writes when it is due. A name the owner wrote stays.
 */
export function labelForEvent(label: string, from: string, to: string, eventName: (e: string) => string): string {
  const generic = !label.trim() || label.trim() === eventName(from).trim() || isEventName(label, from);
  if (!generic) return label;
  return to === "custom" ? "" : eventName(to);
}

/** a payment name that is only an event's default name (any language) */
export const isEventName = (label: string, e: string) => (EVENT_NAMES[e] ?? []).includes(label.trim());

/**
 * When a payment falls due, as the contract says it (owner, Nov 2026: «الأولى 40%» alone misleads
 * the client). A stage event names the stage (`event`); its own name is shown only when it adds
 * something (not when it merely repeats the event). «Other» (custom) — and older rows without an
 * event — are due as their own wording says (`text`).
 */
export function paymentDue(
  p: { label: string; due_event?: string | null },
  eventName: (e: string) => string,
  /** «عند استلام مرحلة …» for a payment linked to a stage (its label is the stage's name) */
  stageDue: (stage: string) => string = (s) => s,
): { name: string | null; event: DueEvent | null; text: string | null } {
  const label = p.label.trim();
  if (p.due_event === "stage") return { name: null, event: null, text: label ? stageDue(label) : null };
  if (p.due_event && DUE_EVENTS.includes(p.due_event)) {
    const repeats = label === eventName(p.due_event).trim() || isEventName(label, p.due_event);
    return { name: label && !repeats ? label : null, event: p.due_event as DueEvent, text: null };
  }
  return { name: null, event: null, text: label || null };
}

/**
 * An Arabic ordinal typed as a payment's name («الأولى», «الدفعة الثانية», «النهائية»): on an English page
 * it only repeats «Payment n», so it is left out there (Dec 2026); any other name the owner typed stays.
 */
export function isArabicOrdinal(name: string | null | undefined): boolean {
  // «الأولى», «الدفعة الثانية», «دفعة مقدمة», «الدفعة الأخيرة»: a name that only says which payment it is
  return /^(?:(?:ال)?دفعة\s+)?(?:ال)?(?:[أا]ولى|ثانية|ثالثة|رابعة|خامسة|سادسة|سابعة|ثامنة|تاسعة|عاشرة|نهائية|[أا]خيرة|مقد[ّ]?مة)$/.test((name ?? "").trim());
}

/** A short neutral name for lists that can't translate: a stage payment (named by its stage) gets its number. */
export function scheduleLabel(p: { seq: number; label: string; due_event?: string | null; kind?: string | null }): string {
  return p.due_event === "stage" && (p.kind ?? "schedule") === "schedule" && p.seq < 1000 ? `${p.seq}. ${p.label}` : p.label;
}

/**
 * The new contract's default schedule (owner, Dec 2026 — «التوقيع + مراحل الخدمة»): on signing, then
 * each stage of the service that used to carry a payment (boards / primer) and the last stage
 * (the final handover). A stage payment's label is the stage's name. The owner enters the percentages.
 */
export function defaultStageSchedule(stages: readonly { name: string; event: string | null }[]): PaymentDraft[] {
  const rows: PaymentDraft[] = [{ label: "signing", percent: 0, due_event: "signing" }];
  stages.forEach((s, i) => {
    if (s.event || i === stages.length - 1) rows.push({ label: s.name, percent: 0, due_event: "stage" });
  });
  return rows;
}

/**
 * Stage payments are kept in the stages' order (the database refuses another: payments are recorded in
 * order): the places held by stage payments take them sorted by stage; other payments stay put.
 */
export function orderStageRows<R extends { label: string; due_event: string }>(rows: readonly R[], stages: readonly { name: string }[]): R[] {
  const at = (r: R) => {
    const i = stages.findIndex((s) => s.name === r.label.trim());
    return i < 0 ? stages.length : i;
  };
  // the signing payment comes first (the database refuses it after another — `signing first`), then the stages in their order
  const rest = rows.filter((r) => r.due_event !== "signing");
  const sorted = rest.filter((r) => r.due_event === "stage").sort((a, b) => at(a) - at(b));
  let k = 0;
  return [...rows.filter((r) => r.due_event === "signing"), ...rest.map((r) => (r.due_event === "stage" ? sorted[k++] : r))];
}

/** Default stages (A.6 for gypsum); the owner enters the percentages. */
export function defaultStages(service: ServiceKind): { key: DueEvent }[] {
  return service === "gypsum"
    ? [{ key: "signing" }, { key: "material_supply" }, { key: "board_closing" }, { key: "handover" }]
    : [{ key: "signing" }, { key: "material_supply" }, { key: "primer_done" }, { key: "handover" }];
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Amounts from percentages; the last payment absorbs rounding so the sum equals the total. */
export function scheduleAmounts(total: number, percents: number[]): number[] {
  const amounts = percents.map((p) => r2((total * p) / 100));
  if (amounts.length) amounts[amounts.length - 1] = r2(total - amounts.slice(0, -1).reduce((a, b) => a + b, 0));
  return amounts;
}

export const percentSum = (percents: number[]) => r2(percents.reduce((a, b) => a + b, 0));

/** Cap one payment's percentage so the schedule never totals more than 100 %. */
export function capPercent(value: number, others: number[]): number {
  const room = Math.max(0, r2(100 - percentSum(others)));
  return r2(Math.min(Math.max(0, value), room));
}

/** The material cost on the payments' basis: payments carry the contract's VAT, so the net cost is grossed up by it. */
export function materialCostOnPaymentBasis(netMaterialCost: number, vatPercent: number): number {
  return r2(netMaterialCost * (1 + Math.max(0, vatPercent) / 100));
}

/** §3.7: warn (not block) when the first payment covers less than 75 % of the material cost (both on the same VAT basis). */
export function firstPaymentWarning(firstAmount: number, materialCost: number, threshold = 75): { warn: boolean; coverage: number } {
  if (materialCost <= 0) return { warn: false, coverage: 100 };
  const coverage = r2((firstAmount / materialCost) * 100);
  return { warn: coverage < threshold, coverage };
}

/** Days = total area ÷ team productivity (m²/day), at least 1. */
export function suggestedDays(area: number, productivity: number): number {
  return Math.max(1, Math.ceil(area / Math.max(1, productivity)));
}

/** A contract has a warranty only with at least one month (0 = none: never mentioned to the client). */
export const hasWarranty = (months: number | null | undefined) => (months ?? 0) > 0;

/** Days the client page stays open after the final handover when there is no warranty (= DB `private.page_end`). */
export const NO_WARRANTY_PAGE_DAYS = 90;

/**
 * The client page's last day once handed over: the warranty's end, or 90 days after the handover
 * (Riyadh day) when there is none — mirrors `private.page_end()`.
 */
export function pageEnd(warrantyEnd: string | null, handoverAt: string | null): string | null {
  if (warrantyEnd) return warrantyEnd;
  if (!handoverAt) return null;
  const day = new Date(handoverAt).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + NO_WARRANTY_PAGE_DAYS);
  return d.toISOString().slice(0, 10);
}

/** The client page stays valid until the warranty ends (+30 days grace; no warranty → 90 days), at least 90 days. */
export function linkExpiry(startDate: string, durationDays: number, warrantyMonths: number, now = new Date()): Date {
  const end = new Date(`${startDate}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + durationDays + 30 + (hasWarranty(warrantyMonths) ? 0 : NO_WARRANTY_PAGE_DAYS));
  end.setUTCMonth(end.getUTCMonth() + (hasWarranty(warrantyMonths) ? warrantyMonths : 0));
  const min = new Date(now.getTime() + 90 * 86_400_000);
  return end > min ? end : min;
}

/**
 * The last moment a client-page link is valid: it expires at Riyadh midnight after the last day
 * (warranty end + 1 day), so "valid until" shows expires_at − 1 ms — the same day as the warranty end.
 */
export function lastValidDay(expiresAt: string | Date): string {
  return new Date(new Date(expiresAt).getTime() - 1).toISOString();
}

/** Planned delivery: start + duration + accepted additional works' days (contract page, project page, alerts). */
export function deliveryDate(start: string, days: number, extraDays: number): string {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days + extraDays);
  return d.toISOString().slice(0, 10);
}

/** Expected delivery after accepted addenda (each adds its days). */
export function deliveryWithAddenda(start: string, days: number, addenda: { status: string; extra_days: number }[]) {
  const extra = addenda.filter((a) => a.status === "accepted").reduce((s, a) => s + a.extra_days, 0);
  return { date: deliveryDate(start, days, extra), extra };
}

/**
 * The client-page link on the contract page (messages → wa): before acceptance the contract
 * is ready to sign; after acceptance the client follows the project, payments and warranty. Once
 * the warranty has ended (warranty end < today, Riyadh) the page closes — no reissue.
 */
export function portalLinkState(status: string, warrantyEnd: string | null, today: string): { canIssue: boolean; message: "contractLink" | "projectLink"; warrantyEnded: boolean } {
  const warrantyEnded = !!warrantyEnd && warrantyEnd < today;
  return { canIssue: status !== "cancelled" && !warrantyEnded, message: status === "accepted" ? "projectLink" : "contractLink", warrantyEnded };
}

/**
 * Which message a refused contract save shows (create_contract / save_contract_schedule):
 * a locked contract, the 100 % rule, an unissued quote, or any other invalid schedule.
 * null = not a schedule problem (the caller's generic handling decides).
 */
export function scheduleSaveError(error: { code?: string; message?: string } | null | undefined): "contractLocked" | "paymentsSum" | "quoteNotIssued" | "quoteBeforeVat" | "needsApproval" | "scheduleInvalid" | "scheduleStage" | "scheduleSigningFirst" | null {
  if (!error) return null;
  const m = error.message ?? "";
  if (/contract is locked/.test(m)) return "contractLocked";
  if (/must total 100/.test(m)) return "paymentsSum";
  // the quote itself (create_contract, check_contract_quote)
  if (/quote not issued|needs an issued quote/.test(m)) return "quoteNotIssued";
  // priced without VAT before the company registered: a new version first (owner, Dec 2026)
  if (/priced before VAT/.test(m)) return "quoteBeforeVat";
  if (/waiting for the owner/.test(m)) return "needsApproval";
  if (/signing first/.test(m)) return "scheduleSigningFirst";
  if (/unknown stage|stages out of order/.test(m)) return "scheduleStage";
  if (error.code === "22023") return "scheduleInvalid";
  return null;
}

// --- The contract page's payments card (owner, Nov 2026) ---------------------------------

export type PaymentRowIn = {
  seq: number;
  id?: string;
  label: string;
  amount: number;
  status: string;
  paid_amount?: number;
  kind?: "schedule" | "measurement";
  requestable?: boolean;
  late_days?: number | null;
  /** what measurement sheets took off it (≤ 0) */
  adjust?: number;
  /** public.payments_waiting: the earlier payment it waits for (null = none) — the database's order */
  waits_for?: number | null;
  /** a stage payment whose stage left the project: asked for by hand */
  stage_missing?: boolean;
};

/**
 * Every payment with what was received and what's left (record_client_payment's rule: any
 * payment not yet paid, on an accepted contract), whether staff can ask for it now
 * (requestable_payments) and the totals. A settlement payment shows only once it carries an amount.
 */
export function contractPaymentRows<T extends PaymentRowIn>(payments: readonly T[], o: { accepted: boolean }) {
  const r2c = (x: number) => Math.round(x * 100) / 100;
  // a schedule payment (not a settlement, not an additional work's) is recorded only once every earlier one is paid
  // (owner, Dec 2026; the database refuses it too — `earlier payment unpaid`)
  const schedule = (p: PaymentRowIn) => (p.kind ?? "schedule") === "schedule" && !p.id?.startsWith("ad:");
  const unpaid = payments
    .filter((p) => schedule(p) && p.status !== "paid" && p.amount - (p.paid_amount ?? 0) > 0.005)
    .map((p) => p.seq);
  const rows = payments
    .filter((p) => !(p.kind === "measurement" && !(p.amount > 0)))
    .map((p) => {
      const paid = r2c(p.paid_amount ?? 0);
      const left = p.status === "paid" ? 0 : Math.max(0, r2c(p.amount - paid));
      const before = schedule(p) && left > 0 ? unpaid.filter((s) => s < p.seq) : [];
      // the database's own answer when loaded (stage payments follow the project's stages), else the schedule's order
      const waitsFor = !(schedule(p) && left > 0) ? null : p.waits_for !== undefined ? p.waits_for : before.length ? Math.min(...before) : null;
      return { ...p, paid, left, waitsFor, canRecord: o.accepted && p.status !== "paid" && left > 0 && !!p.id && waitsFor === null, canRequest: o.accepted && !!p.requestable && !!p.id };
    });
  const totals = { amount: r2c(rows.reduce((s, p) => s + p.amount, 0)), paid: r2c(rows.reduce((s, p) => s + p.paid, 0)), left: r2c(rows.reduce((s, p) => s + p.left, 0)) };
  return { rows, totals };
}

/**
 * The client page's headline (owner, Nov 2026): the value after accepted additional works and
 * signed measurement sheets (as the receipt vouchers count it) and the expected delivery after
 * the accepted works' days (deliveryDate — as the project page). The contract text keeps the
 * agreed figures.
 */
export function portalHeadline(
  c: { total: number; start_date: string; duration_days: number },
  addenda: readonly { status: string; total: number; extra_days: number }[],
  measurements: readonly { status: string; diff_total: number }[],
) {
  const r2h = (x: number) => Math.round(x * 100) / 100;
  const accepted = addenda.filter((a) => a.status === "accepted");
  const extraDays = accepted.reduce((s, a) => s + (a.extra_days || 0), 0);
  const value = r2h(c.total + accepted.reduce((s, a) => s + a.total, 0) + measurements.filter((m) => m.status === "approved").reduce((s, m) => s + m.diff_total, 0));
  return { value, original: c.total, changed: Math.abs(value - c.total) >= 0.01, delivery: deliveryDate(c.start_date, c.duration_days, extraDays), extraDays };
}

/**
 * «المال باختصار» (owner, Dec 2026): the project file's one value (as the client page's headline and the
 * receipt vouchers), what was received and what is left to collect, over the contract's payments and each
 * accepted additional work's.
 */
export function moneySummary(
  c: { total: number; start_date: string; duration_days: number },
  payments: readonly PaymentRowIn[],
  addenda: readonly { id: string; number: string; title: string; total: number; status: string; payment_status: string; paid_amount?: number; late_days?: number | null; extra_days: number }[],
  measurements: readonly { status: string; diff_total: number }[],
  accepted: boolean,
) {
  const head = portalHeadline(c, addenda, measurements);
  const { totals } = contractPaymentRows([...payments, ...addendumPaymentRows(addenda)], { accepted });
  return { value: head.value, original: head.original, changed: head.changed, received: totals.paid, left: totals.left };
}

/** Accepted additional works as payment rows (their own payment, recorded with `ad:<id>`); a legacy paid row counts in full. */
export function addendumPaymentRows(addenda: readonly { id: string; number: string; title: string; total: number; status: string; payment_status: string; paid_amount?: number; late_days?: number | null }[]): PaymentRowIn[] {
  return addenda
    .filter((a) => a.status === "accepted")
    .map((a, i) => ({
      seq: 1000 + i,
      id: `ad:${a.id}`,
      label: `${a.number} · ${a.title}`,
      amount: a.total,
      status: a.payment_status,
      paid_amount: a.payment_status === "paid" && !(a.paid_amount ?? 0) ? a.total : (a.paid_amount ?? 0),
      late_days: a.late_days ?? null,
    }));
}

/**
 * From this moment (Riyadh midnight) the unit-price clause bills the agreed quantities and adds only
 * what was measured above them (owner, Dec 2026: measured m² below the contract are never refunded).
 * A contract the client accepted before keeps the clause he signed; one not accepted yet takes the new.
 */
export const VALUE_CLAUSE_CUTOFF = "2026-12-12T00:00:00+03:00";

export function valueUnitKey(acceptedAt: string | null | undefined): "s_valueUnit" | "s_valueUnitActual" {
  return acceptedAt && Date.parse(acceptedAt) < Date.parse(VALUE_CLAUSE_CUTOFF) ? "s_valueUnitActual" : "s_valueUnit";
}
