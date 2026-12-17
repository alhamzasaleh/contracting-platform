/**
 * A subcontractor's statement of account (owner, Nov 2026): every recorded work (what he earned) and every
 * payment (what he received), oldest first, with a running balance = earned − paid (positive = we owe him).
 * Pure — the same rows feed the staff statement, its print / PDF and his own page.
 */
import { agreementTotal, type Agreement } from "@/lib/subcontractors";

const r2 = (x: number) => Math.round(x * 100) / 100;

export type StatementAgreement = { id: string; contract: string; client: string; scope: string; /** paid by the order's stages: a work line is a payment falling due */ stages?: boolean };
/** the payment of his schedule a work line stands for (stages agreements) */
export type StatementDue = { seq: number; event: "signing" | "stage"; stage: string | null };
/** vat = the VAT within the line / voucher as the database stored it (piece 2d); estimated = his invoice not in yet */
export type StatementWork = { agreement_id: string; work_date: string; quantity_m2: number | null; percent: number | null; amount: number; vat?: number; note: string | null; due?: StatementDue | null };
/** at = when the voucher was entered (a deduction decided the same day before it is counted by it — its taken_then) */
export type StatementPayment = { agreement_id: string; number: string; paid_on: string; amount: number; method: string; vat?: number; estimated?: boolean; invoice_number?: string | null; at?: string | null; /** he confirmed it from his page (piece 5أ) */ received_at?: string | null };
/** a voucher the owner cancelled: listed under its number, counted nowhere (no amount, balance unchanged) */
export type StatementVoid = { agreement_id: string; number: string; paid_on: string; cancelled_at: string };
/**
 * a repair cost taken off his balance (piece 4هـ-2): approved = lowers the balance on its day like a payment
 * (never counted as paid); cancelled after approval = listed «ملغى», moves nothing
 */
export type StatementBackcharge = { agreement_id: string; on: string; amount: number; status: "approved" | "cancelled"; cancelled_on?: string | null; /** when it was decided */ at?: string | null; /** the defect, in his own request's words */ about?: string | null;
  /** piece 4هـ-3: our VAT in it (said in its text, never in his VAT column) and our invoice / the credit note that cancelled it */
  vat?: number; invoice?: string | null; credit_note?: string | null };

/**
 * money he gave back (piece 5ج-1): live = in the paid column as a minus on its day (his balance goes back toward
 * zero); cancelled = listed «ملغى», moves nothing. `at` = when it was entered (ordered with the vouchers of its day)
 */
/** his credit note (piece 5ج-2): a line that moves no money, only VAT down */
/** an offset (4هـ-3 stage B): a deduction settling his work — moves no balance (the deduction did), carries his VAT on it */
export type StatementOffset = { agreement_id: string; on: string; amount: number; vat: number; invoice_number?: string | null; estimated?: boolean; at?: string | null; backcharge_id?: string | null };

/**
 * What was taken off him on one agreement (the database's `private.sub_taken_at` today): the offsets on it — a
 * deduction settles the work they cover, whichever project it was for — and what deductions on it still hold
 * as ours with him. Over all his agreements it adds up to every approved deduction (Munira, stage B).
 */
export function agreementTaken(agreementId: string, backcharges: { agreement_id: string; amount: number; status: string; id?: string }[], offsets: StatementOffset[]) {
  const onIt = offsets.filter((o) => o.agreement_id === agreementId).reduce((a, o) => a + o.amount, 0);
  const held = backcharges
    .filter((b) => b.agreement_id === agreementId && b.status === "approved")
    .reduce((a, b) => a + Math.max(0, b.amount - offsets.filter((o) => o.backcharge_id != null && o.backcharge_id === b.id).reduce((x, o) => x + o.amount, 0)), 0);
  return r2(onIt + held);
}

export type StatementCredit = { agreement_id: string; number: string; on: string; vat: number; invoice_number?: string | null; at?: string | null };
export type StatementReceipt = { agreement_id: string; number: string; on: string; amount: number; status: "live" | "cancelled"; at?: string | null; method?: string };

/** what was taken off his balance on these agreements (approved repair deductions only) */
export const takenOf = (agreements: { backcharges?: { amount: number; status: string }[]; /** the database's rule (`agreementTaken`): offsets on it + what its deductions still hold */ taken_now?: number | null }[]) =>
  r2(agreements.reduce((a, g) => a + (g.taken_now ?? (g.backcharges ?? []).reduce((b, x) => b + (x.status === "approved" ? x.amount : 0), 0)), 0));

/** money he gave back (piece 5ج-1): live receipts only — a cancelled one moves nothing */
export const receivedOf = (agreements: { receipts?: { amount: number; status: string }[] }[]) =>
  r2(agreements.reduce((a, g) => a + (g.receipts ?? []).reduce((b, x) => b + (x.status === "live" ? x.amount : 0), 0), 0));

/**
 * What he was paid on these agreements, net of the money he gave back — the one rule for «المدفوع» everywhere
 * (the database's private.agreement_paid_net without the repair deductions, which stay apart as `taken`)
 */
export const paidOf = (agreements: { payments: { amount: number }[]; receipts?: { amount: number; status: string }[] }[]) =>
  r2(agreements.reduce((a, g) => a + g.payments.reduce((b, p) => b + p.amount, 0), 0) - receivedOf(agreements));

/** repair deductions recorded and waiting for the owner's approval: they move nothing yet (Sara: said before paying) */
export const pendingTakenOf = (agreements: { backcharges?: { amount: number; status: string }[] }[]) =>
  r2(agreements.reduce((a, g) => a + (g.backcharges ?? []).reduce((b, x) => b + (x.status === "pending" ? x.amount : 0), 0), 0));

export type StatementRow = {
  date: string;
  kind: "work" | "payment" | "void" | "backcharge" | "backcharge_void" | "receipt" | "receipt_void" | "credit" | "offset";
  contract: string;
  client: string;
  scope: string;
  /** m² or % of the job (work), the voucher number (payment) */
  quantity_m2: number | null;
  percent: number | null;
  voucher: string | null;
  note: string | null;
  /** a payment of his schedule fell due (stages agreements); `stages` without it = its share only */
  due?: StatementDue | null;
  stages?: boolean;
  earned: number;
  paid: number;
  /** money he gave back (piece 5ج-1): its own column */
  back: number;
  /** a repair cost taken off his balance (piece 4هـ-2) */
  taken: number;
  /** the defect a deduction was for (Sara) */
  about?: string | null;
  /** a repair deduction's own VAT (in its text, never his VAT column) and our documents (4هـ-3) */
  bc?: { vat: number; invoice: string | null; credit_note: string | null } | null;
  balance: number;
  /** the VAT within this line's amount, as stored — never worked out again from a total */
  vat: number;
  estimated: boolean;
  /** his tax invoice on a voucher (matching the statement with his invoices — Sara, 2d) */
  invoice: string | null;
  /** an offset: the amount of his work a deduction settled (in its text — the deduction already moved the balance) */
  settled?: number;
  /** he confirmed the voucher from his page (piece 5أ): «استُلم …» under it; nothing for a report or no answer */
  received?: string | null;
};

type Ordered = { date: string; order: number; at?: string | null; key?: string };
/**
 * Oldest first; on one day: work, then vouchers and deductions together as they happened — a deduction decided
 * before a voucher was entered is counted by it (its taken_then, `private.sub_taken_at`), one decided after is not
 * (Munira, 4هـ-2) — then cancelled ones. One fixed key so the order never depends on how rows arrived (Munira,
 * round 3): day, group, time (none = first), a deduction before a voucher at the same time, then the voucher's number.
 */
export function sameDay(x: Ordered, y: Ordered) {
  if (x.date !== y.date) return x.date < y.date ? -1 : 1;
  const group = (o: Ordered) => (o.order === 0 ? 0 : o.order === 2 ? 2 : 1);
  if (group(x) !== group(y)) return group(x) - group(y);
  const time = (o: Ordered) => (o.at ? Date.parse(o.at) : -Infinity);
  const tx = time(x);
  const ty = time(y);
  if (tx !== ty) return tx < ty ? -1 : 1;
  if (x.order !== y.order) return x.order - y.order;
  const kx = x.key ?? "";
  const ky = y.key ?? "";
  return kx === ky ? 0 : kx < ky ? -1 : 1;
}

export function subStatement(agreements: StatementAgreement[], work: StatementWork[], payments: StatementPayment[], voids: StatementVoid[] = [], backcharges: StatementBackcharge[] = [], receipts: StatementReceipt[] = [], credits: StatementCredit[] = [], offsets: StatementOffset[] = []) {
  const ag = new Map(agreements.map((a) => [a.id, a]));
  const base = (id: string) => ag.get(id) ?? { contract: "—", client: "—", scope: "", stages: false };
  const items = [
    ...work.filter((w) => ag.has(w.agreement_id)).map((w) => ({ date: w.work_date, order: 0, kind: "work" as const, a: base(w.agreement_id), w })),
    ...payments.filter((p) => ag.has(p.agreement_id)).map((p) => ({ date: p.paid_on, order: 1, at: p.at ?? null, key: p.number, kind: "payment" as const, a: base(p.agreement_id), p })),
    ...voids.filter((v) => ag.has(v.agreement_id)).map((v) => ({ date: v.paid_on, order: 2, kind: "void" as const, a: base(v.agreement_id), v })),
    ...backcharges.filter((b) => ag.has(b.agreement_id)).map((b) => ({ date: b.on, order: 0.5, at: b.at ?? null, kind: b.status === "approved" ? ("backcharge" as const) : ("backcharge_void" as const), a: base(b.agreement_id), b })),
    // a receipt goes with the vouchers of its day; a cancelled one with the cancelled vouchers
    ...receipts.filter((r) => ag.has(r.agreement_id)).map((r) => ({ date: r.on, order: r.status === "live" ? 1 : 2, at: r.at ?? null, key: r.number, kind: r.status === "live" ? ("receipt" as const) : ("receipt_void" as const), a: base(r.agreement_id), r })),
    // his credit note (piece 5ج-2): live ones only, with the vouchers of its day; its VAT in the VAT column as a minus
    ...credits.filter((c) => ag.has(c.agreement_id)).map((c) => ({ date: c.on, order: 1.5, at: c.at ?? null, key: c.number, kind: "credit" as const, a: base(c.agreement_id), c })),
    // an offset (4هـ-3 stage B, rule 9): with the vouchers of its day; his VAT on it under the paid column, no money moved
    ...offsets.filter((o) => ag.has(o.agreement_id)).map((o) => ({ date: o.on, order: 1, at: o.at ?? null, kind: "offset" as const, a: base(o.agreement_id), o })),
  ].sort(sameDay);
  let balance = 0;
  let earned = 0;
  let paid = 0;
  let taken = 0;
  let back = 0;
  let earnedVat = 0;
  let paidVat = 0;
  let estimatedVat = 0;
  let creditVat = 0;
  // his work a deduction settled and its VAT: shown with the deductions, never added to what he was paid (Sara)
  let offsetSettled = 0;
  let offsetVat = 0;
  const rows: StatementRow[] = items.map((i) => {
    const vat = i.kind === "work" ? r2(i.w.vat ?? 0) : i.kind === "payment" ? r2(i.p.vat ?? 0) : i.kind === "offset" ? r2(i.o.vat) : i.kind === "credit" ? -r2(i.c.vat) : 0;
    if (i.kind === "credit") creditVat = r2(creditVat + i.c.vat);
    const estimated = ((i.kind === "payment" && !!i.p.estimated) || (i.kind === "offset" && !!i.o.estimated)) && vat > 0;
    if (i.kind === "work") earnedVat = r2(earnedVat + vat);
    if (i.kind === "payment") paidVat = r2(paidVat + vat);
    if (i.kind === "offset") {
      offsetVat = r2(offsetVat + vat);
      offsetSettled = r2(offsetSettled + i.o.amount);
    }
    if (estimated && i.kind === "payment") estimatedVat = r2(estimatedVat + vat);
    const e = i.kind === "work" ? r2(i.w.amount) : 0;
    // money he gave back: a minus in the paid column (piece 5ج-1)
    const p = i.kind === "payment" ? r2(i.p.amount) : 0;
    // money he gave back: its own column, never a minus inside what he was paid (Sara, 5ج-1)
    const rc = i.kind === "receipt" ? r2(i.r.amount) : 0;
    const k = i.kind === "backcharge" ? r2(i.b.amount) : 0;
    earned = r2(earned + e);
    paid = r2(paid + p);
    taken = r2(taken + k);
    back = r2(back + rc);
    balance = r2(balance + e - p - k + rc);
    return {
      date: i.date, kind: i.kind, contract: i.a.contract, client: i.a.client, scope: i.a.scope,
      quantity_m2: i.kind === "work" ? i.w.quantity_m2 : null, percent: i.kind === "work" ? i.w.percent : null,
      voucher: i.kind === "payment" ? i.p.number : i.kind === "void" ? i.v.number : i.kind === "receipt" || i.kind === "receipt_void" ? i.r.number : i.kind === "credit" ? i.c.number : null, note: i.kind === "work" ? i.w.note : null,
      due: i.kind === "work" ? i.w.due ?? null : null, stages: !!i.a.stages,
      about: i.kind === "backcharge" || i.kind === "backcharge_void" ? i.b.about ?? null : null,
      earned: e, paid: p, back: i.kind === "receipt" || i.kind === "receipt_void" ? r2(i.r.amount) : 0, taken: i.kind === "backcharge_void" ? r2(i.b.amount) : k, balance, vat, estimated, invoice: i.kind === "payment" ? i.p.invoice_number ?? null : i.kind === "offset" ? i.o.invoice_number ?? null : i.kind === "credit" ? i.c.invoice_number ?? null : null,
      settled: i.kind === "offset" ? r2(i.o.amount) : undefined,
      received: i.kind === "payment" ? i.p.received_at ?? null : null,
      /** a repair deduction's own VAT and documents (4هـ-3) */
      bc: i.kind === "backcharge" || i.kind === "backcharge_void" ? { vat: r2(i.b.vat ?? 0), invoice: i.b.invoice ?? null, credit_note: i.b.credit_note ?? null } : null,
    };
  });
  return { rows, totals: { earned, paid, back, taken, balance, earnedVat, paidVat, estimatedVat, /** his credit notes' VAT (piece 5ج-2) */ creditVat, /** his work settled by offset and its VAT (4هـ-3) */ offsetSettled, offsetVat } };
}

/** One subcontractor's totals over all his projects (agreed, earned, paid, due now). */
export function subTotals(agreements: (Agreement & { work: { quantity_m2?: number | null; percent?: number | null; amount: number }[]; payments: { amount: number }[]; backcharges?: { amount: number; status: string }[]; receipts?: { amount: number; status: string }[] })[]) {
  let agreed = 0;
  let earned = 0;
  let paid = 0;
  for (const g of agreements) {
    // with his VAT when he is registered (piece 2a): recorded work as recorded, the rest at today's VAT
    agreed += agreementTotal(g, g.work.map((w) => ({ quantity_m2: w.quantity_m2 ?? null, percent: w.percent ?? null, amount: w.amount })));
    earned += g.work.reduce((a, w) => a + w.amount, 0);
  }
  // net of the money he gave back (piece 5ج-1)
  paid = paidOf(agreements);
  // an approved repair deduction lowers what we owe him, never what he was paid (piece 4هـ-2)
  const taken = takenOf(agreements);
  // shown apart (Sara, 5ج-1): «إجمالي المدفوع» = his vouchers, «المقبوض منه» = what he gave back; `paid` stays net for the math
  const received = receivedOf(agreements);
  return { agreed: r2(agreed), earned: r2(earned), paid: r2(paid), vouchers: r2(paid + received), received, taken, due: r2(earned - paid - taken), projects: agreements.length };
}

/** what the payment dialog offers on one agreement: never more than we owe him over all of them —
 *  a repair cost taken off him on another project lowers it (piece 4هـ-2, bug-hunter) */
export const payDue = (agreementDue: number, overallDue?: number) =>
  overallDue == null ? agreementDue : Math.max(0, Math.min(agreementDue, overallDue));

/**
 * What can still be paid on one agreement once his deductions waiting for approval are approved (Munira, 4هـ-2):
 * the agreement's own due less the deductions on it, never more than his whole due less every deduction waiting.
 * Below zero = he would owe us the difference.
 */
export const payableAfterPending = (agreementDue: number, overallDue: number | undefined, pendingThis: number, pendingAll: number) =>
  r2(Math.min(agreementDue - pendingThis, overallDue == null ? Infinity : overallDue - pendingAll));

export const SUB_NUMBER_RE = /^SC-\d{4}-\d{3,6}$/;
export const SUB_VOUCHER_RE = /^SP-\d{4}-\d{3,6}$/;
