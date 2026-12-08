/**
 * Supplier prices, batch 2 (owner, Nov 2026): reading a pack's price history, comparing suppliers
 * for what a project buys, and turning a purchase invoice into price-update offers. Pure — the
 * pages load the rows. Prices compare WITH VAT while the company has no VAT number, before VAT
 * once it has one (the same rule as pickPrice / comparable).
 */

export type HistoryPoint = { supplierId: string | null; supplier: string | null; gross: number; net: number; since: string };

import { unitKey } from "@/lib/purchases";

const r2 = (x: number) => Math.round(x * 100) / 100;
const val = (p: { gross: number; net: number }, vatRegistered: boolean) => (vatRegistered ? p.net : p.gross);
const byDate = (a: HistoryPoint, b: HistoryPoint) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0);
const sKey = (id: string | null) => id ?? "—";
const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export type Series = { supplierId: string | null; supplier: string | null; points: { date: string; price: number }[] };

/** one line per supplier (chart), oldest first */
export function priceSeries(history: readonly HistoryPoint[], vatRegistered: boolean): Series[] {
  const map = new Map<string, Series>();
  for (const p of [...history].sort(byDate)) {
    const k = sKey(p.supplierId);
    if (!map.has(k)) map.set(k, { supplierId: p.supplierId, supplier: p.supplier, points: [] });
    map.get(k)!.points.push({ date: p.since, price: val(p, vatRegistered) });
  }
  return [...map.values()];
}

export type PriceChange = { supplierId: string | null; supplier: string | null; date: string; from: number; to: number; diff: number; percent: number };

/** every rise / drop of a supplier's price, newest first */
export function priceChanges(history: readonly HistoryPoint[], vatRegistered: boolean): PriceChange[] {
  const out: PriceChange[] = [];
  for (const s of priceSeries(history, vatRegistered)) {
    for (let i = 1; i < s.points.length; i++) {
      const a = s.points[i - 1].price;
      const b = s.points[i].price;
      if (a === b) continue;
      out.push({ supplierId: s.supplierId, supplier: s.supplier, date: s.points[i].date, from: a, to: b, diff: r2(b - a), percent: a > 0 ? r2(((b - a) / a) * 100) : 0 });
    }
  }
  return out.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
}

/** prices in force during [from, today]: each supplier's price on the first day, then every change */
function inPeriod(history: readonly HistoryPoint[], from: string, to: string): HistoryPoint[] {
  const sorted = [...history].sort(byDate);
  const out: HistoryPoint[] = [];
  const bySupplier = new Map<string, HistoryPoint[]>();
  for (const p of sorted) {
    const k = sKey(p.supplierId);
    if (!bySupplier.has(k)) bySupplier.set(k, []);
    bySupplier.get(k)!.push(p);
  }
  for (const list of bySupplier.values()) {
    const before = list.filter((p) => p.since < from);
    if (before.length) out.push(before[before.length - 1]);
    out.push(...list.filter((p) => p.since >= from && p.since <= to));
  }
  return out;
}

export type PriceStats = { min: number | null; max: number | null; avg: number | null; count: number; verdict: "high" | "fair" | "low" | null };

/** lowest / highest / average of the prices in force in the period, and how today's price sits (±3 %) */
export function priceStats(history: readonly HistoryPoint[], o: { from: string; today: string; current: number | null; vatRegistered: boolean }): PriceStats {
  const pts = inPeriod(history, o.from, o.today).map((p) => val(p, o.vatRegistered));
  if (!pts.length) return { min: null, max: null, avg: null, count: 0, verdict: null };
  const avg = r2(pts.reduce((s, x) => s + x, 0) / pts.length);
  const verdict = o.current == null ? null : o.current > avg * 1.03 ? "high" : o.current < avg * 0.97 ? "low" : "fair";
  return { min: Math.min(...pts), max: Math.max(...pts), avg, count: pts.length, verdict };
}

/** each supplier's price on a given day (the last one dated on or before it) */
function pricesOn(history: readonly HistoryPoint[], day: string, vatRegistered: boolean) {
  const out = new Map<string, { supplierId: string | null; supplier: string | null; price: number }>();
  for (const p of [...history].sort(byDate)) if (p.since <= day) out.set(sKey(p.supplierId), { supplierId: p.supplierId, supplier: p.supplier, price: val(p, vatRegistered) });
  return [...out.values()];
}

/** who was cheapest, and for how many days of the period (most days first) */
export function cheapestOverPeriod(history: readonly HistoryPoint[], o: { from: string; to: string; vatRegistered: boolean }) {
  const count = new Map<string, { supplierId: string | null; supplier: string | null; days: number }>();
  const n = days(o.from, o.to);
  for (let i = 0; i <= n; i++) {
    const day = addDays(o.from, i);
    const on = pricesOn(history, day, o.vatRegistered);
    if (!on.length) continue;
    const low = on.reduce((a, b) => (b.price < a.price ? b : a));
    const k = sKey(low.supplierId);
    const c = count.get(k) ?? { supplierId: low.supplierId, supplier: low.supplier, days: 0 };
    c.days++;
    count.set(k, c);
  }
  return [...count.values()].sort((a, b) => b.days - a.days);
}

/**
 * Months clearly cheaper / dearer than the average, from at least a year of prices — a reading of
 * what happened, never a promise. Each month's price = the prices dated in it (all years).
 */
export function seasonality(history: readonly HistoryPoint[], vatRegistered: boolean): { cheaper: number[]; dearer: number[] } | null {
  if (history.length < 6) return null;
  const sorted = [...history].sort(byDate);
  if (days(sorted[0].since, sorted[sorted.length - 1].since) < 330) return null;
  const byMonth = new Map<number, number[]>();
  for (const p of sorted) {
    const m = Number(p.since.slice(5, 7));
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m)!.push(val(p, vatRegistered));
  }
  if (byMonth.size < 6) return null;
  const all = sorted.map((p) => val(p, vatRegistered));
  const avg = all.reduce((s, x) => s + x, 0) / all.length;
  const cheaper: number[] = [];
  const dearer: number[] = [];
  for (const [m, list] of [...byMonth].sort((a, b) => a[0] - b[0])) {
    const a = list.reduce((s, x) => s + x, 0) / list.length;
    if (a <= avg * 0.97) cheaper.push(m);
    else if (a >= avg * 1.03) dearer.push(m);
  }
  return { cheaper, dearer };
}

// --- A purchase invoice → price-update offers -------------------------------------------

export type InvoiceLineIn = { id: string; productId: string | null; description: string; unitPrice: number; unit?: string };

/**
 * What one unit of an invoice line is, against a catalogue pack (Arabic / English synonyms through
 * the purchases' unit groups): "pack" = a pack (عبوة، سطل، كيس، كرتون، صندوق، لفة، عود…) — its
 * price is a pack price; "piece" = a piece (حبة، لوح، pcs) — a pack price only for a pack of
 * one piece; null = a measure (litre, kg, m, m²) — never a pack price.
 */
export function lineUnitKind(u: string | undefined): "pack" | "piece" | null {
  if (u == null || !u.trim()) return "pack";
  const k = unitKey(u);
  if (["pack", "bar", "box", "roll", "bag"].includes(k)) return "pack";
  if (["pcs", "sheet"].includes(k)) return "piece";
  return null;
}
/** the packs a line's price can be the price of */
/** bars and boards: one pack = one bar / one sheet, whatever its size (3 m, 2.88 m²); other lines keep their pack's count */
const PIECE_LINES = new Set(["bar", "sheet"]);
export function packsForUnit<T extends { size: number; unit?: string | null }>(u: string | undefined, packs: readonly T[]): T[] {
  const kind = lineUnitKind(u);
  return kind === "pack" ? [...packs] : kind === "piece" ? packs.filter((k) => k.size === 1 || (!!k.unit && PIECE_LINES.has(k.unit))) : [];
}
export type PriceOffer = {
  lineId: string;
  productId: string;
  /** the pack it updates: the product's only pack, or the one whose size the line names; null = the owner picks */
  packId: string | null;
  choices: string[];
  /** the line's price as written on the invoice */
  price: number;
  /** written with VAT (an invoice without VAT) or before VAT (an invoice with VAT, lines before VAT) */
  vatIncluded: boolean;
  /** this supplier's current price for that pack (same basis as `price`), null = none yet */
  old: number | null;
  diff: number | null;
  changed: boolean;
  /**
   * same price, but taking it still changes what is on file (review, Dec 2026): the price on file is
   * older than the limit («old»), a supplier quote past its validity («expired»), or filed at another
   * VAT rate than the invoice's («vat» — its price with VAT would change). null = nothing to take.
   */
  renew: "old" | "expired" | "vat" | null;
};

const num = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

/** one rule for «this text names that pack size» (invoice matching and the invoice prices card): within 2 % (18.9 ≈ 18.93) */
export const sameSize = (read: number, size: number) => size > 0 && Math.abs(read - size) <= size * 0.02;

/** the pack whose size the line's text names (18 لتر, 4L, 20 كجم…) — only when exactly one matches */
function packFromText(text: string, packs: readonly { id: string; size: number }[]): string | null {
  const nums = [...num(text).matchAll(/(\d+(?:[.,]\d+)?)/g)].map((m) => Number(m[1].replace(",", ".")));
  const hits = packs.filter((k) => nums.some((n) => sameSize(n, k.size)));
  return hits.length === 1 ? hits[0].id : null;
}

const riyadhDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(d);
/** the date an invoice's prices take: the invoice date, never in the future, else the day it was recorded */
export function invoicePriceDate(invoiceDate: string | null, recordedAt: string | null, now = new Date()): string {
  const today = riyadhDay(now);
  const recorded = recordedAt ? riyadhDay(new Date(recordedAt)) : today;
  return invoiceDate && invoiceDate <= today ? invoiceDate : recorded;
}

export function invoicePriceOffers(
  lines: readonly InvoiceLineIn[],
  o: {
    supplierId: string;
    /** the invoice carries VAT → its line prices are before VAT */
    vatOnInvoice: boolean;
    packs: Record<string, readonly { id: string; size: number }[]>;
    current: readonly { packId: string; supplierId: string | null; gross: number; net: number; vatPercent?: number | null; since?: string | null; validUntil?: string | null }[];
    /** the invoice's own VAT rate (vat ÷ subtotal × 100) — the rate a price taken from it is filed at */
    invoiceVatPercent?: number;
    /** the day its prices take (invoicePriceDate) — a price on file dated after it is never «old» against it */
    date?: string;
    today?: string;
    /** pricing_settings.price_stale_days */
    staleDays?: number;
  },
): PriceOffer[] {
  const today = o.today ?? riyadhDay(new Date());
  const date = o.date ?? today;
  const rate = o.vatOnInvoice ? (o.invoiceVatPercent ?? null) : 0;
  const out: PriceOffer[] = [];
  for (const l of lines) {
    if (!l.productId || !(l.unitPrice > 0)) continue;
    const packs = packsForUnit(l.unit, o.packs[l.productId] ?? []);
    if (!packs.length) continue;
    const packId = packs.length === 1 ? packs[0].id : packFromText(l.description, packs);
    const cur = packId ? o.current.find((c) => c.packId === packId && c.supplierId === o.supplierId) : undefined;
    const old = cur ? (o.vatOnInvoice ? cur.net : cur.gross) : null;
    const price = r2(l.unitPrice);
    const diff = old == null ? null : r2(price - old);
    const changed = old == null || Math.abs(diff!) >= 0.01;
    let renew: PriceOffer["renew"] = null;
    if (!changed && cur) {
      if (rate != null && cur.vatPercent != null && Math.abs(cur.vatPercent - rate) >= 0.01) renew = "vat";
      else if (cur.validUntil && cur.validUntil < today && date > (cur.since ?? "")) renew = "expired";
      else if (o.staleDays != null && cur.since && cur.since < addDays(today, -o.staleDays) && date > cur.since) renew = "old";
    }
    out.push({ lineId: l.id, productId: l.productId, packId, choices: packs.map((k) => k.id), price, vatIncluded: !o.vatOnInvoice, old, diff, changed, renew });
  }
  return out;
}

// --- Comparing suppliers for what a project buys ---------------------------------------

export type PackOffers = { size: number; preferredId: string | null; prices: { supplierId: string | null; /** SU- (his page) */ supplierNumber?: string | null; supplier: string | null; gross: number; net: number; validUntil?: string | null }[] };

/**
 * Per item: the preferred supplier's price vs the cheapest, and what buying each item from its
 * cheapest supplier would save against the price pricing uses (preferred, else cheapest).
 */
export function supplierComparison(
  items: readonly { key: string; label?: string; productId?: string | null; packs: readonly { size: number; count: number }[]; qty?: number }[],
  offers: Record<string, readonly PackOffers[]>,
  vatRegistered: boolean,
) {
  const rows = items.map((it) => {
    // a list line counted in units (boards, boxes, rolls) has no pack sizes: its product's single pack is the unit
    const own = it.productId ? offers[it.productId] : undefined;
    const packs = it.packs.length ? it.packs : own?.length === 1 && (it.qty ?? 0) > 0 ? [{ size: own[0].size, count: it.qty! }] : [];
    let saving = 0;
    let preferred: { supplier: string | null; number?: string | null; price: number; validUntil?: string | null } | null = null;
    let cheapest: { supplier: string | null; number?: string | null; price: number; validUntil?: string | null } | null = null;
    for (const k of packs) {
      const o = own?.find((x) => x.size === k.size);
      if (!o) continue;
      const withSupplier = o.prices.some((p) => p.supplierId) ? o.prices.filter((p) => p.supplierId) : o.prices;
      if (!withSupplier.length) continue;
      const low = withSupplier.reduce((a, b) => (val(b, vatRegistered) < val(a, vatRegistered) ? b : a));
      const pref = o.preferredId ? withSupplier.find((p) => p.supplierId === o.preferredId) : undefined;
      const used = pref ?? low;
      saving += (val(used, vatRegistered) - val(low, vatRegistered)) * k.count;
      cheapest ??= { supplier: low.supplier, ...(low.supplierNumber ? { number: low.supplierNumber } : {}), price: val(low, vatRegistered), ...(low.validUntil ? { validUntil: low.validUntil } : {}) };
      if (pref) preferred ??= { supplier: pref.supplier, ...(pref.supplierNumber ? { number: pref.supplierNumber } : {}), price: val(pref, vatRegistered), ...(pref.validUntil ? { validUntil: pref.validUntil } : {}) };
    }
    return { key: it.key, label: it.label ?? it.key, preferred, cheapest, saving: r2(saving) };
  });
  const suppliers = [...new Set(rows.map((r) => r.cheapest?.supplier).filter((x): x is string => !!x))];
  return { items: rows, splitSaving: r2(rows.reduce((s, r) => s + r.saving, 0)), suppliers, uncompared: rows.filter((r) => !r.cheapest).length };
}
export type SupplierComparison = ReturnType<typeof supplierComparison>;

// --- Prices nobody updated ---------------------------------------------------------------

/**
 * A pack whose price in use is old: the price pricing uses (its `pick` supplier's), else — when
 * no pick is given — the newest price; old = dated more than `days` ago, or a supplier quote past
 * its last valid day. The same rule as run_price_reminders() (pack_used_price in SQL).
 */
export function packIsStale(prices: readonly { since: string; valid_until?: string | null; supplier_id?: string | null }[], days: number, today: string, pick?: { supplierId: string | null; price: number | null } | null): boolean {
  if (!prices.length) return false;
  const used = pick !== undefined ? (pick?.price != null ? prices.find((p) => (p.supplier_id ?? null) === pick.supplierId) : undefined) : prices.reduce((m, p) => (p.since > m.since ? p : m), prices[0]);
  if (!used) return false;
  return used.since < addDays(today, -days) || (!!used.valid_until && used.valid_until < today);
}

/** a supplier quote's price after its last valid day (warned, still usable) */
export const quoteExpired = (p: { valid_until?: string | null }, today: string) => !!p.valid_until && p.valid_until < today;

/** lines with at least one stale pack */
export function staleLineIds(
  lines: readonly { id: string | null; brands: readonly { packs: readonly { prices: readonly { since: string; valid_until?: string | null; supplier_id?: string | null }[]; pick?: { supplierId: string | null; price: number | null } | null }[] }[] }[],
  days: number,
  today: string,
): Set<string> {
  return new Set(lines.filter((l) => l.id && l.brands.some((b) => b.packs.some((k) => packIsStale(k.prices, days, today, k.pick)))).map((l) => l.id!));
}
