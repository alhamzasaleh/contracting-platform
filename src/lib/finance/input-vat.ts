/**
 * Purchase VAT («ضريبة المشتريات», owner, Dec 2026): the tax on supplier invoices the company expects to
 * get back once VAT-registered — per project, and per quarter (the VAT return of a small business).
 * A quarter is closed with «حصّلتها» (`input_vat_periods`, the amount that came back); its recovered tax
 * lowers the cost of the projects whose purchases carried it as cost (`purchases.vat_in_cost`, set when
 * the purchase was recorded without a company VAT number). Kept simple on purpose (owner): an invoice
 * counts when it shows the supplier's VAT number; one without is said apart (it can't be claimed).
 * Pure. What each project's cost gets back is computed by the database (`public.project_vat_recovered`,
 * `private.contract_vat_recovered`: material moved out of a project takes its share with it).
 */
export type VatPurchase = {
  id: string;
  number: string;
  contract_id: string | null;
  supplier_vat: string | null;
  invoice_date: string | null;
  recorded_at: string;
  vat: number;
  vat_in_cost: boolean | null;
};
export type VatPeriod = { id: string; period: string; expected: number; expected_subs?: number; /** the company's VAT registration day when it was closed (its subcontractors' vouchers counted from it) */ vat_since?: string | null; recovered: number; recovered_on: string; closed_at: string; note: string | null };

/**
 * A subcontractor's voucher (piece 2c-1): its `vat` follows his tax invoice once its number is written;
 * it counts only with his invoice, dated on or after the company's VAT registration (the same rule as the
 * database's `private.sub_voucher_vat_quarter`). `invoice_set_at` = when his invoice was last written.
 */
export type VatVoucher = {
  id: string;
  number: string;
  contract_id: string | null;
  sub: { number: string; name: string };
  invoice_number: string | null;
  invoice_date: string | null;
  paid_on: string;
  invoice_set_at: string | null;
  vat: number;
  invoice_review: boolean;
};

/** his invoice's date, else the voucher's day */
export const voucherTaxDay = (v: Pick<VatVoucher, "invoice_date" | "paid_on">) => v.invoice_date ?? v.paid_on;

/** the closed quarter that covers a voucher: his invoice with VAT, written before the closing, dated on or after
 * the registration day saved with it (the same rule the closing counted by — Munira) */
function voucherCoveredBy(v: VatVoucher, c: VatPeriod | undefined): VatPeriod | null {
  if (!c || !v.invoice_number || !(Number(v.vat) > 0) || !v.invoice_set_at || !c.vat_since) return null;
  if (voucherTaxDay(v) < c.vat_since) return null;
  return new Date(v.invoice_set_at).getTime() <= new Date(c.closed_at).getTime() ? c : null;
}

type VoucherKind = "claimable" | "noInvoice" | "beforeReg" | null;
function voucherKind(v: VatVoucher, vatSince: string | null): VoucherKind {
  if (!(Number(v.vat) > 0)) return null;
  const day = voucherTaxDay(v);
  if (!vatSince || day < vatSince) return "beforeReg";
  return v.invoice_number ? "claimable" : "noInvoice";
}


const r2 = (x: number) => Math.round(x * 100) / 100;
const riyadhDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(iso));

/** the tax point: the supplier invoice's date, else the Riyadh day it was recorded */
export const taxDay = (p: Pick<VatPurchase, "invoice_date" | "recorded_at">) => p.invoice_date ?? riyadhDay(p.recorded_at);

/** first day of the quarter (YYYY-MM-01) */
export function vatQuarter(day: string): string {
  const [y, m] = day.slice(0, 10).split("-").map(Number);
  return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
}

/** first day after the quarter */
export function quarterEnd(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const next = m + 3;
  return next > 12 ? `${y + 1}-01-01` : `${y}-${String(next).padStart(2, "0")}-01`;
}

const claimable = (p: VatPurchase) => Number(p.vat) > 0 && !!p.supplier_vat;

/** the closed quarter that covers a purchase (recorded before it was closed), if any */
function coveredBy(p: VatPurchase, closed: Map<string, VatPeriod>): VatPeriod | null {
  const q = closed.get(vatQuarter(taxDay(p)));
  return q && new Date(p.recorded_at).getTime() <= new Date(q.closed_at).getTime() ? q : null;
}

/** the share of a closed quarter's recovered tax that falls on one purchase (never more than its tax) */
const shareOf = (p: VatPurchase, q: VatPeriod) => Number(p.vat) * Math.min(1, q.expected > 0 ? Number(q.recovered) / Number(q.expected) : 0);

export type VatSummaryPeriod = {
  period: string;
  amount: number;
  /** of which subcontractors' vouchers (a closed quarter: as saved then) */
  subs: number;
  /** vouchers counted there whose invoice needs a review («راجع فاتورته»), and their subcontractors */
  review: number;
  reviewSubs: { number: string; name: string; href?: string | null }[];
  /** of which subcontractors' credit notes, as a minus (piece 5ج-2; open quarters), and whose (Sara) */
  credits: number;
  creditSubs: { number: string; name: string; href?: string | null }[];
  closed: VatPeriod | null;
  late: number;
  canClose: boolean;
};
export type VatSummary = {
  /** expected back and not yet recovered */
  open: number;
  /** recovered in the closed quarters */
  recovered: number;
  /** tax on invoices without the supplier's VAT number (not claimable) */
  noNumber: number;
  /** subcontractors' vouchers carrying VAT without his tax invoice (never counted until it comes) */
  noInvoice: { amount: number; count: number; subs: { number: string; name: string }[] };
  /** subcontractors' VAT on invoices before the company's VAT registration (not counted) */
  beforeReg: number;
  /** newest first; a closed quarter's amount = what was expected when it was closed */
  periods: VatSummaryPeriod[];
  /** per project ("" = general stock) */
  projects: Map<string, { open: number; recovered: number }>;
};

/**
 * A subcontractor's credit note (piece 5ج-2): his VAT taken off, negative, in the quarter of ITS date, from the
 * company's registration on (as `private.sub_credit_vat_quarter`); a quarter closed after it was written covers it
 * (`private.sub_credit_closed`), one closed before says it late.
 */
export type VatCredit = {
  id: string; note_number: string; note_date: string; recorded_at: string; net: number; vat: number; contract_id: string | null;
  sub: { number: string; name: string }; sub_vat: string | null; invoice_number: string | null; payment_number: string;
};
function creditCoveredBy(n: VatCredit, c: VatPeriod | undefined): VatPeriod | null {
  if (!c || !c.vat_since || n.note_date < c.vat_since) return null;
  return n.recorded_at <= c.closed_at ? c : null;
}
/** a credit note's state for the accountant's file */
export function creditVatState(n: VatCredit, periods: VatPeriod[], vatSince: string | null): "open" | "closed" | "beforeReg" {
  const c = periods.find((q) => q.period === vatQuarter(n.note_date));
  if (creditCoveredBy(n, c)) return "closed";
  const since = c && c.vat_since !== undefined ? c.vat_since : vatSince;
  return !since || n.note_date < since ? "beforeReg" : "open";
}

export function inputVatSummary(purchases: VatPurchase[], periods: VatPeriod[], today: string, vouchers: VatVoucher[] = [], vatSince: string | null = null, credits: VatCredit[] = []): VatSummary {
  const closed = new Map(periods.map((q) => [q.period, q]));
  const byPeriod = new Map<string, { amount: number; subs: number; late: number; review: number; reviewSubs: { number: string; name: string }[]; credits?: number; creditSubs?: { number: string; name: string }[] }>();
  const projects = new Map<string, { open: number; recovered: number }>();
  let open = 0;
  let noNumber = 0;
  const row = (q: string) => byPeriod.get(q) ?? { amount: 0, subs: 0, late: 0, review: 0, reviewSubs: [] };
  const project = (k: string) => projects.get(k) ?? { open: 0, recovered: 0 };
  for (const p of purchases) {
    if (!(Number(p.vat) > 0)) continue;
    const covered = coveredBy(p, closed);
    if (!claimable(p)) {
      if (!covered) noNumber += Number(p.vat);
      continue;
    }
    const key = p.contract_id ?? "";
    const pr = project(key);
    const q = vatQuarter(taxDay(p));
    const r = row(q);
    if (covered) {
      pr.recovered += shareOf(p, covered);
    } else {
      pr.open += Number(p.vat);
      open += Number(p.vat);
      if (closed.has(q)) r.late += Number(p.vat);
      else r.amount += Number(p.vat);
    }
    projects.set(key, pr);
    byPeriod.set(q, r);
  }
  const noInvoice = { amount: 0, count: 0, subs: [] as { number: string; name: string }[] };
  let beforeReg = 0;
  for (const v of vouchers) {
    const vat = Number(v.vat);
    if (!(vat > 0)) continue;
    const q = vatQuarter(voucherTaxDay(v));
    const c = closed.get(q);
    // a closed quarter covers it whatever the company's registration is now (as the database)
    const covered = voucherCoveredBy(v, c);
    // a closed quarter's registration day decides its vouchers (removing the VAT number later changes nothing)
    const kind = covered ? "claimable" : voucherKind(v, c?.vat_since !== undefined && c ? c.vat_since : vatSince);
    if (kind === "beforeReg") {
      beforeReg += vat;
      continue;
    }
    if (kind === "noInvoice") {
      noInvoice.amount += vat;
      noInvoice.count += 1;
      if (!noInvoice.subs.some((s) => s.number === v.sub.number)) noInvoice.subs.push(v.sub);
      continue;
    }
    const key = v.contract_id ?? "";
    const pr = project(key);
    const r = row(q);
    if (v.invoice_review) {
      r.review += 1;
      if (!r.reviewSubs.some((s) => s.number === v.sub.number)) r.reviewSubs.push(v.sub);
    }
    if (covered) {
      pr.recovered += vat * Math.min(1, covered.expected > 0 ? Number(covered.recovered) / Number(covered.expected) : 0);
    } else {
      pr.open += vat;
      open += vat;
      if (c) r.late += vat;
      else {
        r.amount += vat;
        r.subs += vat;
      }
    }
    projects.set(key, pr);
    byPeriod.set(q, r);
  }
  for (const n of credits) {
    const vat = Number(n.vat);
    if (!(vat > 0)) continue;
    const q = vatQuarter(n.note_date);
    const c = closed.get(q);
    const covered = creditCoveredBy(n, c);
    if (!covered && creditVatState(n, periods, vatSince) === "beforeReg") {
      beforeReg -= vat;
      continue;
    }
    const key = n.contract_id ?? "";
    const pr = project(key);
    const r = row(q);
    if (covered) {
      pr.recovered -= vat * Math.min(1, covered.expected > 0 ? Number(covered.recovered) / Number(covered.expected) : 0);
    } else {
      pr.open -= vat;
      open -= vat;
      if (c) r.late -= vat;
      else {
        r.amount -= vat;
        r.subs -= vat;
        r.credits = (r.credits ?? 0) - vat;
        if (!(r.creditSubs ?? []).some((x) => x.number === n.sub.number)) r.creditSubs = [...(r.creditSubs ?? []), n.sub];
      }
    }
    projects.set(key, pr);
    byPeriod.set(q, r);
  }
  for (const q of periods) if (!byPeriod.has(q.period)) byPeriod.set(q.period, { amount: 0, subs: 0, late: 0, review: 0, reviewSubs: [] });
  const list = [...byPeriod.entries()]
    .map(([period, x]) => {
      const c = closed.get(period) ?? null;
      return {
        period,
        amount: r2(c ? Number(c.expected) : x.amount),
        subs: r2(c ? Number(c.expected_subs ?? 0) : x.subs),
        review: x.review,
        reviewSubs: x.reviewSubs,
        credits: r2(c ? 0 : (x.credits ?? 0)),
        creditSubs: c ? [] : (x.creditSubs ?? []),
        closed: c,
        late: r2(x.late),
        canClose: !c && quarterEnd(period) <= today && x.amount > 0,
      };
    })
    .sort((a, b) => (a.period < b.period ? 1 : -1));
  for (const x of projects.values()) {
    x.open = r2(x.open);
    x.recovered = r2(x.recovered);
  }
  return {
    open: r2(open),
    recovered: r2(periods.reduce((s, q) => s + Number(q.recovered), 0)),
    noNumber: r2(noNumber),
    noInvoice: { ...noInvoice, amount: r2(noInvoice.amount) },
    beforeReg: r2(beforeReg),
    periods: list,
    projects,
  };
}

/** the CSV for the accountant (UTF-8 with BOM; text cells quoted, formulas neutralised) */
export function inputVatCsv(
  rows: { quarter: string; kind: string; number: string; day: string; supplier: string; supplierVat: string; invoice: string; subtotal: number; vat: number; project: string; state: string }[],
  head: string[],
): string {
  const esc = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const lines = [head.map(esc).join(",")];
  for (const r of rows) lines.push([esc(r.quarter), esc(r.kind), esc(r.number), esc(r.day), esc(r.supplier), esc(r.supplierVat), esc(r.invoice), r.subtotal.toFixed(2), r.vat.toFixed(2), esc(r.project), esc(r.state)].join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** refusals of close_input_vat_period → message keys */
export function inputVatError(message: string | null | undefined): "vatQuarterOpen" | "vatQuarterClosed" | "vatTooMuch" | "vatAllProjects" | "vatBadDate" | null {
  const m = message ?? "";
  if (/quarter that has ended/.test(m)) return "vatQuarterOpen";
  if (/closed already/.test(m)) return "vatQuarterClosed";
  if (/more than/.test(m)) return "vatTooMuch";
  if (/needs every project/.test(m)) return "vatAllProjects";
  if (/invalid input/.test(m)) return "vatBadDate";
  return null;
}

/** one purchase's state for the accountant's file */
export function purchaseVatState(p: VatPurchase, periods: VatPeriod[]): "open" | "closed" | "noNumber" {
  if (!claimable(p)) return "noNumber";
  return coveredBy(p, new Map(periods.map((q) => [q.period, q]))) ? "closed" : "open";
}

/** one voucher's state for the accountant's file */
export function voucherVatState(v: VatVoucher, periods: VatPeriod[], vatSince: string | null): "open" | "closed" | "noInvoice" | "beforeReg" {
  const c = periods.find((q) => q.period === vatQuarter(voucherTaxDay(v)));
  if (voucherCoveredBy(v, c)) return "closed";
  const kind = voucherKind(v, c && c.vat_since !== undefined ? c.vat_since : vatSince) ?? (v.invoice_number ? "claimable" : "noInvoice");
  return kind === "claimable" ? "open" : kind;
}
