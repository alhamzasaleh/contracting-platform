/**
 * Services priced by items (owner, Dec 2026: cameras, security, internet — a subcontractor
 * supplies and installs each item at one price; we sell them with our margin).
 *
 * Pure: the server prices the selection from these inputs and freezes the result as a quote
 * version (client view + costs), like every quote. Price per unit =
 *   cost × (1 + VAT on the cost when it is ours) × (1 + contingency) ÷ (1 − margin − reward),
 * rounded UP to the rounding step — margin is on the selling price (Appendix A.5).
 */
import { commissionOnNet } from "@/lib/marketers";

export const ITEM_UNITS = ["pcs", "m", "m2", "set", "lump"] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];

export const ORDER_EVENTS = ["signing", "material_supply", "handover", "custom"] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];

/**
 * Supply + install (its stages) or supply only (Saleh, 17 Dec 2026: «توريد ما تكون فيه مراحل،
 * يتم إثبات التسليم والاستلام والدفع»): one delivery the client confirms, paid on acceptance or on
 * delivery. A version without a mode is supply + install (every order before stays as it was).
 */
export const ORDER_MODES = ["install", "supply"] as const;
export type OrderMode = (typeof ORDER_MODES)[number];
export const SUPPLY_EVENTS = ["signing", "handover"] as const satisfies readonly OrderEvent[];
/** the one stage of a supply-only order (= `private.supply_stages()`) */
export const SUPPLY_STAGE = "التسليم والاستلام";
export function orderMode(o: Partial<OrderTerms> | null | undefined): OrderMode {
  return o?.mode === "supply" ? "supply" : "install";
}
/** the moments a payment may fall due on, by mode */
export function eventsFor(mode: OrderMode): readonly OrderEvent[] {
  return mode === "supply" ? SUPPLY_EVENTS : ORDER_EVENTS;
}
/**
 * The words of a payment's moment (items.on_* / items.due_*): on a supply-only order the last one falls
 * due when the client receives the items — «عند الاستلام», not «عند التسليم» (Abdulaziz's sheet).
 */
export function eventWord(e: string, supply: boolean): string {
  return supply && e === "handover" ? "handoverSupply" : e;
}
/**
 * «احفظ البنود في الخدمة» saves the costs as the service's supply + install prices: never from a
 * supply-only quote (its costs are supply alone — checked on the server too; Munira, Dec 2026).
 */
export function remembersCosts(order: Partial<OrderTerms> | null | undefined, remember: boolean | undefined): boolean {
  return !!remember && orderMode(order) !== "supply";
}
/**
 * A line that reads as installation work (a lump sum, or named install / wiring / programming / start-up):
 * on a supply-only quote it contradicts «ولا تشمل التركيب» — said on the line, never refused (Sara, Dec 2026).
 */
export function looksInstall(l: { name: string; unit: string }): boolean {
  return l.unit === "lump" || namesInstall(l);
}
/**
 * A line NAMED as installation work — what stops a supply-only quote from being issued. A lump sum alone
 * («رسوم توصيل», «نقل») is an ordinary supply line: only pointed out by `looksInstall` (Abdulaziz, Dec 2026).
 */
export function namesInstall(l: { name: string; unit?: string }): boolean {
  return /تركيب|تمديد|برمجة|تشغيل|install|wiring|programm|set ?up|start-?up/i.test(l.name);
}
/** every payment falls on a moment its mode offers */
export function supplyEvents(o: OrderTerms): boolean {
  const allowed = eventsFor(orderMode(o));
  return o.payments.every((p) => allowed.includes(p.event));
}

/** margin + reward at or above this can't be priced (same rule as the area services) */
export const MAX_MARGIN_AND_REWARD = 90;

/** one line of the quote: what it is, how many, and its cost to us per unit (before VAT) */
export type ItemLine = {
  /** the catalogue item it came from (null = typed / read for this quote only) */
  itemId: string | null;
  name: string;
  model: string | null;
  brand: string | null;
  unit: ItemUnit;
  qty: number;
  cost: number;
  /** the subcontractor adds VAT on this line (read from his quote, kept on the catalogue item, or ticked) */
  subVat?: boolean;
  /**
   * the owner's own price per unit for the client, before VAT (owner, Dec 2026: «اعدل سعر الوحده
   * للعميل لخدمه واحده») — replaces the computed price for this line only, never rounded; null = computed
   */
  price?: number | null;
};

export type OrderPayment = { label: string; percent: number; event: OrderEvent };
/** the order's terms — the client accepts them with the quote (there is no contract) */
export type OrderTerms = { mode?: OrderMode; days: number; warrantyMonths: number; payments: OrderPayment[] };

export type ItemsSelection = {
  kind: "items";
  serviceId: string;
  lines: ItemLine[];
  marginPercent: number;
  contingencyPercent: number;
  /** price per unit rounded up to this (SAR) */
  roundingStep: number;
  /** the maker's model / brand on the client's quote */
  showModels: boolean;
  order: OrderTerms;
};

/**
 * His VAT and our cost (owner, Dec 2026). VAT on the subcontractor's price is OUR cost while the
 * company has no VAT number (a registered one claims it back) — same rule as purchases. He
 * charges it on every line when his VAT number is on file (`costVatPercent`), else on the lines
 * marked `subVat` (`subVatPercent`). `vatRate` = the configured rate (pricing_settings.vat_percent),
 * never the company's effective one — that is 0 without a VAT number and kept his VAT out (Dec 2026).
 * `askLines`: the editor offers «he adds VAT» per line (nothing on file says it).
 */
export function itemsVatRates(companyVatNumber: string | null | undefined, subOnFile: boolean, vatRate: number) {
  const ours = companyVatNumber ? 0 : vatRate;
  return { costVatPercent: subOnFile ? ours : 0, subVatPercent: subOnFile ? 0 : ours, askLines: !subOnFile, vatRate };
}

export type PricedItem = Omit<ItemLine, "price"> & {
  unitCost: number;
  price: number;
  total: number;
  costTotal: number;
  /** the price is the owner's own (`ItemLine.price`) */
  manual: boolean;
  /** what the formula gives for this line (= `price` unless typed) */
  computed: number;
  /** this line's margin on its price after its share of the quote's discount, the partner's reward and the risk reserve */
  marginPercent: number;
};

export type ItemsProblem = "noLines" | "badLine" | "noCost" | "lumpQty" | "margin" | "payments" | "paymentOrder" | "supplyEvents" | "terms";

export type ItemsOutcome = {
  lines: PricedItem[];
  /** Σ cost (with the subcontractor's VAT when it is a cost to us) */
  cost: number;
  costWithContingency: number;
  subtotal: number;
  discountPercent: number;
  discount: number;
  net: number;
  vatPercent: number;
  vat: number;
  total: number;
  commission: { percent: number; amount: number };
  /** achieved margin on the net after the discount and the reward */
  marginPercent: number;
  problems: ItemsProblem[];
};

/** what the client sees: every item with its quantity and price */
export type ItemsClientView = {
  service: "items";
  /** the service's name in Arabic / English at the time of the quote */
  serviceName: string;
  serviceNameEn: string | null;
  method: "lump";
  estimated: false;
  items: { name: string; model: string | null; brand: string | null; unit: ItemUnit; qty: number; price: number; total: number }[];
  subtotal: number;
  discount: number;
  discountPercent: number;
  net: number;
  vatPercent: number;
  vat: number;
  total: number;
  order: OrderTerms;
  // the area quote's fields, empty: screens that read every quote's view never break
  workTypes: [];
  included: [];
  excluded: [];
  options: { projectType: "full" };
  features: { troughM: 0; shadowM: 0; hatches: Record<string, never> };
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
/** round up to the step (a hair of float noise never adds a step) */
export function ceilStep(x: number, step: number): number {
  if (!(step > 0)) return r2(x);
  return r2(Math.ceil(x / step - 1e-9) * step);
}

/** a new payment's moment: the first not already used (Sara, batch 9: it repeated «الدفعة الأخيرة»), else «أخرى» */
export function nextPaymentEvent(used: readonly string[]): OrderEvent {
  return ORDER_EVENTS.find((e) => e !== "custom" && !used.includes(e)) ?? "custom";
}

export function paymentsOk(p: OrderPayment[]): boolean {
  if (p.length < 1 || p.length > 12) return false;
  if (p.some((x) => !(x.percent > 0) || x.percent > 100 || !x.label.trim() || !ORDER_EVENTS.includes(x.event))) return false;
  return Math.abs(p.reduce((s, x) => s + x.percent, 0) - 100) < 0.01;
}

/** Payments in the order they fall due: on approval, then supply, then handover («أخرى» may sit anywhere) — paid in that order. */
export function paymentOrderOk(p: OrderPayment[]): boolean {
  const rank = p.filter((x) => x.event !== "custom").map((x) => ORDER_EVENTS.indexOf(x.event));
  return rank.every((r, i) => i === 0 || r >= rank[i - 1]);
}

export function termsOk(o: OrderTerms): boolean {
  return Number.isInteger(o.days) && o.days >= 1 && o.days <= 365 && Number.isInteger(o.warrantyMonths) && o.warrantyMonths >= 0 && o.warrantyMonths <= 120;
}

export function priceItems(
  sel: ItemsSelection,
  opts: { discountPercent: number; vatPercent: number; commissionPercent?: number; costVatPercent?: number; subVatPercent?: number },
): ItemsOutcome {
  const problems = new Set<ItemsProblem>();
  const reward = Math.max(0, opts.commissionPercent ?? 0);
  const margin = sel.marginPercent;
  const denom = 1 - margin / 100 - reward / 100;
  if (margin + reward >= MAX_MARGIN_AND_REWARD || margin < 0) problems.add("margin");
  const costVat = Math.max(0, opts.costVatPercent ?? 0);
  const lineVat = Math.max(0, opts.subVatPercent ?? 0);
  const contingency = Math.max(0, sel.contingencyPercent);
  const lines: PricedItem[] = sel.lines.map((l) => {
    if (!(l.qty > 0) || !(l.cost >= 0) || !l.name.trim()) problems.add("badLine");
    // an item is never sold for 0 (a price the reading missed), and a lump sum is one
    else if (!(l.cost > 0)) problems.add("noCost");
    if (l.unit === "lump" && l.qty !== 1) problems.add("lumpQty");
    const v = costVat > 0 ? costVat : l.subVat ? lineVat : 0;
    // his VAT on the line's total, as his invoice does (1,000 m × 1.11 + 15 % = 1,276.50)
    const exact = l.cost * (1 + v / 100);
    const unitCost = r4(exact);
    const raw = denom > 0.05 ? (exact * (1 + contingency / 100)) / denom : exact;
    const manual = typeof l.price === "number" && r2(l.price) > 0;
    const computed = ceilStep(raw, sel.roundingStep);
    const price = manual ? r2(l.price as number) : computed;
    // its share of the quote's discount and the partner's reward (on the net), as the quote's own margin
    const lineNet = price * (1 - Math.min(100, Math.max(0, opts.discountPercent)) / 100);
    const lineMargin = lineNet > 0 ? r2(((lineNet * (1 - reward / 100) - exact * (1 + contingency / 100)) / lineNet) * 100) : exact > 0 ? -100 : 0;
    const { price: _typed, ...rest } = l;
    void _typed;
    return { ...rest, unitCost, price, total: r2(price * l.qty), costTotal: r2(l.qty * l.cost * (1 + v / 100)), manual, computed, marginPercent: lineMargin };
  });
  if (!lines.length) problems.add("noLines");
  if (!paymentsOk(sel.order.payments)) problems.add("payments");
  else if (!supplyEvents(sel.order)) problems.add("supplyEvents");
  else if (!paymentOrderOk(sel.order.payments)) problems.add("paymentOrder");
  if (!termsOk(sel.order)) problems.add("terms");

  const cost = r2(lines.reduce((s, l) => s + l.costTotal, 0));
  const costWithContingency = r2(cost * (1 + contingency / 100));
  const subtotal = r2(lines.reduce((s, l) => s + l.total, 0));
  const discountPercent = Math.min(100, Math.max(0, opts.discountPercent));
  const discount = r2((subtotal * discountPercent) / 100);
  const net = r2(subtotal - discount);
  const vat = r2((net * opts.vatPercent) / 100);
  const commission = commissionOnNet(subtotal, discountPercent, reward);
  const marginPercent = net > 0 ? r2(((net - costWithContingency - commission) / net) * 100) : 0;
  return {
    lines, cost, costWithContingency, subtotal, discountPercent, discount, net,
    vatPercent: opts.vatPercent, vat, total: r2(net + vat),
    commission: { percent: reward, amount: commission },
    marginPercent, problems: [...problems],
  };
}

export function itemsClientView(sel: ItemsSelection, o: ItemsOutcome, service: { name: string; nameEn: string | null }): ItemsClientView {
  return {
    service: "items",
    serviceName: service.name,
    serviceNameEn: service.nameEn,
    method: "lump",
    estimated: false,
    items: o.lines.map((l) => ({
      name: l.name.trim(),
      model: sel.showModels ? l.model?.trim() || null : null,
      brand: sel.showModels ? l.brand?.trim() || null : null,
      unit: l.unit, qty: l.qty, price: l.price, total: l.total,
    })),
    subtotal: o.subtotal, discount: o.discount, discountPercent: o.discountPercent, net: o.net,
    vatPercent: o.vatPercent, vat: o.vat, total: o.total,
    order: {
      ...(orderMode(sel.order) === "supply" ? { mode: "supply" as const } : {}),
      days: sel.order.days, warrantyMonths: sel.order.warrantyMonths,
      payments: sel.order.payments.map((p) => ({ label: p.label.trim(), percent: p.percent, event: p.event })),
    },
    workTypes: [], included: [], excluded: [], options: { projectType: "full" }, features: { troughM: 0, shadowM: 0, hatches: {} },
  };
}

/** the approvals this version needs: margin below the minimum, any discount (as the area quotes) */
export function itemsApprovals(o: ItemsOutcome, minMargin: number): ("quote_margin" | "quote_discount")[] {
  const out: ("quote_margin" | "quote_discount")[] = [];
  // a price typed for one line is asked for on its own, even when the quote's margin is fine
  // (`manualBelowMin` names them in the approval)
  if (o.marginPercent < minMargin || manualBelowMin(o, minMargin).length > 0) out.push("quote_margin");
  if (o.discount > 0) out.push("quote_discount");
  return out;
}

/** The key a contract / project is named by: «supply» for an items order supplied only (Sara, round 2: «توريد فقط», never «توريد وتركيب»), else its service. */
export function kindKey(service: string, supply?: boolean | null): string {
  return service === "items" && supply ? "supply" : service;
}

/** a stored client view of a supply-only items quote */
export function viewSupply(v: unknown): boolean {
  return isItemsView(v) && orderMode(v.order) === "supply";
}

/** true when a stored client view is an items quote's */
export function isItemsView(v: unknown): v is ItemsClientView {
  return !!v && typeof v === "object" && (v as { service?: unknown }).service === "items" && Array.isArray((v as { items?: unknown }).items);
}

/** default terms of a new items quote: the service's duration / warranty, all on acceptance; supply only has no warranty (never mentioned) */
export function defaultOrder(days: number | null, warrantyMonths: number | null, mode: OrderMode = "install"): OrderTerms {
  const payments: OrderPayment[] = [{ label: "", percent: 100, event: "signing" }];
  return mode === "supply" ? { mode, days: days ?? 3, warrantyMonths: 0, payments } : { days: days ?? 3, warrantyMonths: warrantyMonths ?? 12, payments };
}

/** Lines whose typed price leaves them under the minimum margin (named in the approval). */
export function manualBelowMin(o: ItemsOutcome, minMargin: number) {
  return o.lines
    .filter((l) => l.manual && l.marginPercent < minMargin)
    .map((l) => ({ name: l.name, price: l.price, computed: l.computed, margin: l.marginPercent }));
}

export type ManualLineNote = { name: string; price: number; computed: number; margin: number };
/** The typed lines named in a quote_margin approval (`details.lines`); [] for older approvals. */
export function approvalManualLines(details: unknown): ManualLineNote[] {
  const rows = details && typeof details === "object" && Array.isArray((details as { lines?: unknown }).lines) ? (details as { lines: unknown[] }).lines : [];
  return rows.filter((l): l is ManualLineNote => {
    const r = l as Record<string, unknown> | null;
    return !!r && typeof r.name === "string" && typeof r.price === "number" && typeof r.computed === "number" && typeof r.margin === "number";
  });
}
