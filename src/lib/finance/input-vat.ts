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
export type VatPeriod = { id: string; period: string; expected: number; recovered: number; recovered_on: string; closed_at: string; note: string | null };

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

export type VatSummaryPeriod = { period: string; amount: number; closed: VatPeriod | null; late: number; canClose: boolean };
export type VatSummary = {
  /** expected back and not yet recovered */
  open: number;
  /** recovered in the closed quarters */
  recovered: number;
  /** tax on invoices without the supplier's VAT number (not claimable) */
  noNumber: number;
  /** newest first; a closed quarter's amount = what was expected when it was closed */
  periods: VatSummaryPeriod[];
  /** per project ("" = general stock) */
  projects: Map<string, { open: number; recovered: number }>;
};

export function inputVatSummary(purchases: VatPurchase[], periods: VatPeriod[], today: string): VatSummary {
  const closed = new Map(periods.map((q) => [q.period, q]));
  const byPeriod = new Map<string, { amount: number; late: number }>();
  const projects = new Map<string, { open: number; recovered: number }>();
  let open = 0;
  let noNumber = 0;
  for (const p of purchases) {
    if (!(Number(p.vat) > 0)) continue;
    const covered = coveredBy(p, closed);
    if (!claimable(p)) {
      if (!covered) noNumber += Number(p.vat);
      continue;
    }
    const key = p.contract_id ?? "";
    const pr = projects.get(key) ?? { open: 0, recovered: 0 };
    const q = vatQuarter(taxDay(p));
    const row = byPeriod.get(q) ?? { amount: 0, late: 0 };
    if (covered) {
      pr.recovered += shareOf(p, covered);
    } else {
      pr.open += Number(p.vat);
      open += Number(p.vat);
      if (closed.has(q)) row.late += Number(p.vat);
      else row.amount += Number(p.vat);
    }
    projects.set(key, pr);
    byPeriod.set(q, row);
  }
  for (const q of periods) if (!byPeriod.has(q.period)) byPeriod.set(q.period, { amount: 0, late: 0 });
  const list = [...byPeriod.entries()]
    .map(([period, v]) => {
      const c = closed.get(period) ?? null;
      return { period, amount: r2(c ? Number(c.expected) : v.amount), closed: c, late: r2(v.late), canClose: !c && quarterEnd(period) <= today && v.amount > 0 };
    })
    .sort((a, b) => (a.period < b.period ? 1 : -1));
  for (const v of projects.values()) {
    v.open = r2(v.open);
    v.recovered = r2(v.recovered);
  }
  return { open: r2(open), recovered: r2(periods.reduce((s, q) => s + Number(q.recovered), 0)), noNumber: r2(noNumber), periods: list, projects };
}

/** the CSV for the accountant (UTF-8 with BOM; text cells quoted, formulas neutralised) */
export function inputVatCsv(
  rows: { quarter: string; number: string; day: string; supplier: string; supplierVat: string; invoice: string; subtotal: number; vat: number; project: string; state: string }[],
  head: string[],
): string {
  const esc = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const lines = [head.map(esc).join(",")];
  for (const r of rows) lines.push([esc(r.quarter), esc(r.number), esc(r.day), esc(r.supplier), esc(r.supplierVat), esc(r.invoice), r.subtotal.toFixed(2), r.vat.toFixed(2), esc(r.project), esc(r.state)].join(","));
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
