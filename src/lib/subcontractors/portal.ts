/**
 * His own page (piece 2d, Abdulaziz's sheet, Dec 2026) — pure rules shared by the page and his statement.
 */
import { paidOf, takenOf } from "@/lib/subcontractors/statement";
import { agreementTotal } from "@/lib/subcontractors";
import { DEFAULT_SUB_PAYDAY, payLines, subPayState, type WorkRaise } from "@/lib/subcontractors/payday";

type PortalSub = { vat_number: string | null; vat_since: string | null };
type PortalWork = { quantity_m2: number | null; percent: number | null; amount: number };

/** Registered for VAT on that day (= the staff rule `agreementVat`: a number and its day). */
const registeredOn = (sub: PortalSub, day: string) => !!sub.vat_number && !!sub.vat_since && sub.vat_since <= day;

/**
 * The agreement's value as the staff card shows it: recorded work as recorded + what is left at today's VAT
 * (`agreementTotal`) — never rate × quantity, which left his VAT out (6,000 for 6,900).
 */
export function portalAgreementValue(
  g: { basis: "lump" | "per_m2"; rate: number; quantity_m2: number | null; price_includes_vat: boolean; work: PortalWork[] },
  sub: PortalSub,
  rate: number,
  today: string,
): number {
  const vat = { rate, inclusive: g.price_includes_vat, since: sub.vat_number ? sub.vat_since : null };
  return agreementTotal({ basis: g.basis, rate: g.rate, quantity_m2: g.quantity_m2, vat }, g.work, today);
}

/**
 * The words beside his price (`rate`: before / including VAT) and under the value (`value`: «شامل الضريبة
 * المستحقة», or «شامل الضريبة» for a stages order). Nothing for a subcontractor not registered, and nothing
 * on a lump sum whose question (does its price include VAT?) is still open — it is the owner's to answer.
 */
export function portalVatWords(
  g: { basis: "lump" | "per_m2"; schedule: string; price_includes_vat: boolean; vat_review: boolean; work?: { work_date: string }[] },
  sub: PortalSub,
  today: string,
): { rate: "ex" | "inc" | null; value: "inc" | "mixed" | null } {
  if (!registeredOn(sub, today) || g.vat_review) return { rate: null, value: null };
  if (g.schedule === "stages") return { rate: "inc", value: "inc" };
  // «شامل الضريبة» reads as all of it; part of his work before his registration carries none (Sara, 2d)
  const mixed = (g.work ?? []).some((w) => w.work_date < sub.vat_since!);
  return { rate: g.price_includes_vat ? "inc" : "ex", value: mixed ? "mixed" : "inc" };
}

/**
 * A work line's VAT on his page: «منها ضريبة X»; work done before his registration while he is registered
 * today: «بدون ضريبة، قبل تسجيلك في الضريبة»; otherwise nothing.
 */
export function portalWorkVat(w: { work_date: string; vat: number }, sub: PortalSub, today: string): { kind: "vat"; vat: number } | { kind: "beforeReg" } | null {
  if (w.vat > 0) return { kind: "vat", vat: w.vat };
  if (registeredOn(sub, today) && sub.vat_since! > w.work_date) return { kind: "beforeReg" };
  return null;
}

/**
 * A voucher's VAT on his page, as the database fixed it: with his tax invoice — its number and date;
 * VAT on it and his invoice not in yet — «(تقديرية) · بانتظار فاتورتك الضريبية»; no VAT — nothing.
 */
export function portalVoucherVat(p: { vat: number; invoice_number: string | null; invoice_date: string | null; estimated: boolean; amount?: number; taxable?: number }):
  | { kind: "invoice"; vat: number; number: string; date: string | null; taxable: number | null }
  | { kind: "estimated"; vat: number; taxable: number | null }
  | null {
  if (!(p.vat > 0)) return null;
  // only part of it carries VAT (work before his registration): say which part, so he never invoices the whole
  const taxable = p.taxable != null && p.amount != null && p.taxable < p.amount ? p.taxable : null;
  if (p.invoice_number) return { kind: "invoice", vat: p.vat, number: p.invoice_number, date: p.invoice_date, taxable };
  return { kind: "estimated", vat: p.vat, taxable };
}

/** Registered for VAT today: his page offers the details his tax invoice to us must carry (piece 2d-4). */
export const portalRegistered = (sub: PortalSub, today: string) => registeredOn(sub, today);

/** His vouchers carrying VAT whose tax invoice we are still waiting for, oldest first (piece 2d-4). */
export function awaitedInvoices<P extends { number: string; paid_on: string; amount: number; vat: number; estimated: boolean; taxable?: number }>(
  agreements: { contract: string; /** «العميل · المشروع» — an offset names his work there (Sara) */ client?: string; payments: P[]; /** repair deductions settling his work (4هـ-3): his invoice for that work goes on them too */ offsets?: { paid_on: string; amount: number; vat: number; estimated: boolean; taxable: number; our_invoice?: string | null }[] }[],
) {
  return agreements
    .flatMap((g) => [
      ...g.payments.filter((p) => p.estimated && p.vat > 0).map((p) => ({ ...p, contract: g.contract, project: g.client ?? g.contract, offset: false as const, our_invoice: null as string | null })),
      ...(g.offsets ?? []).filter((o) => o.estimated && o.vat > 0).map((o) => ({ ...o, number: "", contract: g.contract, project: g.client ?? g.contract, offset: true as const, our_invoice: o.our_invoice ?? null })),
    ])
    .sort((a, b) => (a.paid_on === b.paid_on ? a.number.localeCompare(b.number) : a.paid_on < b.paid_on ? -1 : 1));
}

/**
 * The VAT a line shows him: while the owner hasn't said whether a lump sum's price includes VAT (`vat_review`),
 * its work lines and its vouchers without his invoice show none — their stored VAT assumes an answer not given
 * yet (bug-hunter, 2d); a voucher with his own invoice keeps his invoice's VAT. Otherwise as stored.
 */
export function portalVatShown(
  g: { vat_review: boolean },
  line: { kind: "work"; vat: number } | { kind: "payment"; vat: number; invoice_number: string | null },
): { vat: number; estimated: boolean } {
  const invoiced = line.kind === "payment" && !!line.invoice_number;
  if (g.vat_review && !invoiced) return { vat: 0, estimated: false };
  return { vat: line.vat, estimated: line.kind === "payment" && !invoiced && line.vat > 0 };
}

/**
 * What his tax invoice for a voucher carries — the printed voucher's own breakdown (Sara, 2d): the part not
 * taxable, the taxable part before VAT, the VAT and the total. «Taxable» is never a figure including VAT.
 */
export function invoiceToWrite(p: { amount: number; taxable: number; vat: number }) {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { untaxed: r2(p.amount - p.taxable), net: r2(p.taxable - p.vat), vat: p.vat, total: p.amount };
}

/** Decimals for an area: «150 م²», «122.5 م²», «123.48 م²» — never «150.0» (Sara, 2d). */
export const m2Digits = (x: number) => (Number.isInteger(x) ? 0 : Number.isInteger(Math.round(x * 1000) / 100) ? 1 : 2);

/**
 * When he is paid (piece 4و): the same rule the staff see (piece 4d) over every line of his page — each
 * work line due from the later of its date and the day it was recorded, paid on the first payday after;
 * his payments cover the oldest first.
 */
export function portalPay(data: {
  today: string; payday?: number | null;
  agreements: { work: { work_date: string; recorded?: string | null; amount: number; raises?: WorkRaise[] | null }[]; payments: { amount: number }[]; backcharges?: { amount: number; status: string }[]; receipts?: { amount: number; status: string }[] }[];
}) {
  const work = data.agreements.flatMap((g) => g.work.flatMap((w) => payLines(w)));
  // an approved repair deduction covers his oldest work like a payment (piece 4هـ-2)
  // money he gave back is taken off what he was paid (piece 5ج-1)
  const paid = paidOf(data.agreements) + takenOf(data.agreements);
  return subPayState(work, paid, data.payday ?? DEFAULT_SUB_PAYDAY, data.today);
}
