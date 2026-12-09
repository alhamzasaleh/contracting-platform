/**
 * Quotes (Phase 3): a priced selection frozen as a version.
 * Pure — the server recomputes the price from the selection and quantities
 * (never trusts numbers sent by the browser) and stores this snapshot.
 */
import type { CatalogueData } from "@/lib/engine";
import { commissionOnNet } from "@/lib/marketers";
import { stepIncluded, STEPS, type PricingOutcome, type Quantities, type Selection, type ServiceKind } from "@/lib/pricing";

export type ClientView = {
  service: ServiceKind;
  method: "unit" | "lump";
  estimated: boolean;
  workTypes: { workType: string; area: number; pricePerM2: number; total: number }[];
  subtotal: number;
  discount: number;
  /** Discount as a percentage of the subtotal (owner: discounts are given as %). */
  discountPercent?: number;
  net: number;
  vatPercent: number;
  vat: number;
  total: number;
  /** Steps included / not included (keys; labels rendered in the user's language). */
  /** spec: what the client is told about the material — board thickness / type, steel gauge (never the supplier) */
  included: { step: string; brand: string | null; coats: Record<string, number>; spec?: IncludedSpec }[];
  excluded: string[];
  options: Selection["options"];
  /** levels / cornice / frames / curtain pockets (owner, Dec 2026) — missing on versions saved before */
  features: { troughM: number; shadowM: number; hatches: Record<string, number>; levelEdgeM?: number; levelDrop?: number; corniceM?: number; frameM?: number; curtainM?: number };
};

export type IncludedSpec = { thicknessMm?: number; gaugeMm?: number; widthMm?: number; boardType?: "normal" | "moisture" | "fire" };

/** the spec the client sees for a step: from the products it uses (one value each, or none) */
export function stepSpec(used: readonly { product: { specs?: { thicknessMm?: number | null; gaugeMm?: number | null; widthMm?: number | null; boardType?: "normal" | "moisture" | "fire" | null } } | null }[]): IncludedSpec | undefined {
  const one = <T,>(vals: (T | null | undefined)[]) => {
    const set = [...new Set(vals.filter((v): v is T => v != null))];
    return set.length === 1 ? set[0] : undefined;
  };
  const spec: IncludedSpec = {};
  const t = one(used.map((u) => u.product?.specs?.thicknessMm));
  const g = one(used.map((u) => u.product?.specs?.gaugeMm));
  const w = one(used.map((u) => u.product?.specs?.widthMm));
  const b = one(used.map((u) => u.product?.specs?.boardType));
  if (t != null) spec.thicknessMm = t;
  if (g != null) spec.gaugeMm = g;
  if (w != null) spec.widthMm = w;
  if (b != null) spec.boardType = b;
  return Object.keys(spec).length ? spec : undefined;
}

export type PurchaseItem = {
  key: string;
  label: string;
  brand: string | null;
  colour: string | null;
  /** supplier / source: which supplier's price each pack was costed at (internal, costs.view —
   * never in the client's view; quote_version_quantities keeps only size and count) */
  packs: { size: number; count: number; supplierId?: string | null; supplier?: string | null; source?: "preferred" | "cheapest" | "only" | null; validUntil?: string | null }[];
  qty: number;
  unit: string;
  leftover: number | null;
  cost: number;
  /** catalogue product (quotes saved since Nov 2026) — links the stock item for calibration */
  productId?: string | null;
};

export type QuoteSnapshot = {
  clientView: ClientView;
  cost: number;
  costWithContingency: number;
  marginPercent: number;
  lines: PricingOutcome["result"]["lines"];
  purchaseList: PurchaseItem[];
  /** the success partner's reward on the net before VAT (internal — never in clientView) */
  commission: { percent: number; amount: number };
};

const r2 = (x: number) => Math.round(x * 100) / 100;
/** per-m² allowances priced as a cost per m² (engine keys) — never a purchase line */
const ALLOWANCES = new Set(["consumables", "protection"]);

export function buildSnapshot(
  sel: Selection,
  q: Quantities,
  o: PricingOutcome,
  opts: { discountPercent: number; method: "unit" | "lump"; estimated: boolean; vatPercent: number; catalogue: CatalogueData; commissionPercent?: number },
): QuoteSnapshot {
  const p = o.price;
  const discountPercent = Math.min(100, Math.max(0, opts.discountPercent));
  const discount = r2((p.subtotal * discountPercent) / 100);
  const net = r2(p.subtotal - discount);
  const vat = r2((net * opts.vatPercent) / 100);
  const commissionPercent = Math.max(0, opts.commissionPercent ?? 0);
  const commission = commissionOnNet(p.subtotal, discountPercent, commissionPercent);
  // feature steps (cornice, frames) are named among the features with their length, not as steps
  const visible = STEPS[sel.kind].filter((s) => (!s.when || s.when(sel.options)) && !s.feature);
  const included: ClientView["included"] = [];
  const excluded: string[] = [];
  for (const s of visible) {
    const c = sel.steps[s.key];
    // parts the client supplies (excluded) aren't priced, so they're never promised as included
    if (stepIncluded(s, c, sel.excluded)) {
      // studs / tracks name their width only when the job has partitions (no stud width on a ceilings-only quote)
      const used = (o.steps.find((x) => x.key === s.key)?.used ?? []).filter((u) => sel.kind !== "gypsum" || !(u.role === "stud" || u.role === "track") || q.partitions > 0);
      const spec = stepSpec(used);
      included.push({ step: s.key, brand: s.brandOnly || s.roles.length ? c.brand : null, coats: c.coats, ...(spec ? { spec } : {}) });
    }
    else excluded.push(s.key);
  }
  const brandOf = new Map(opts.catalogue.products.map((x) => [x.id, x.brand]));
  const productOf = new Map(opts.catalogue.products.map((x) => [x.id, x]));
  // the supplier a pack size was priced from (frozen with the version)
  const supplierOf = (productId: string | undefined, size: number) => {
    const k = productId ? productOf.get(productId)?.packs.find((x) => x.size === size) : undefined;
    return k && (k.supplier !== undefined || k.source !== undefined)
      ? { supplierId: k.supplierId ?? null, supplier: k.supplier ?? null, source: k.source ?? null, ...(k.validUntil ? { validUntil: k.validUntil } : {}) }
      : {};
  };
  // the buyer must know which width / gauge to buy (owner, Dec 2026: «عرض القطاع» changes the price):
  // the chosen product's spec goes into the line's name, before « — brand (colour)»
  const withSpec = (name: string, productId: string | undefined) => {
    const sp = productId ? productOf.get(productId)?.specs : undefined;
    // a board's thickness is its row's (one material, several thicknesses): a thickness in the
    // material's name («لوح جبس عادي 12.5 مم») gives way to the row's own
    const head = name.indexOf(" — ");
    const label = sp?.thicknessMm != null ? (head < 0 ? name : name.slice(0, head)).replace(/\s*[0-9]+(\.[0-9]+)?\s*(مم|mm)/gi, "") + (head < 0 ? "" : name.slice(head)) : name;
    const parts = [
      sp?.thicknessMm != null ? `سماكة ${sp.thicknessMm} مم` : null,
      sp?.widthMm != null ? `عرض ${sp.widthMm} مم` : null,
      sp?.gaugeMm != null ? `حديد ${sp.gaugeMm} مم` : null,
    ].filter(Boolean);
    if (!parts.length) return label;
    const cut = label.indexOf(" — ");
    const add = ` (${parts.join(" · ")})`;
    return cut < 0 ? label + add : label.slice(0, cut) + add + label.slice(cut);
  };
  const purchaseList: PurchaseItem[] = o.result.lines
    // things to buy: materials and maintenance hatches with a quantity (also a product without a
    // price yet — its packs still have to be bought); not lines with no product and not the per-m²
    // allowances (consumables, protection — a cost per m², nothing to count and buy)
    .filter((l) => (l.group === "material" || l.group === "hatch") && l.qty > 0 && (l.cost > 0 || !!l.productId) && !l.key.startsWith("missing_") && !ALLOWANCES.has(l.key))
    .map((l) => ({
      key: l.key,
      label: withSpec(l.label, l.productId),
      brand: l.productId ? (brandOf.get(l.productId) ?? null) : null,
      colour: l.colour ?? null,
      packs:
        l.purchase.kind === "packs"
          ? l.purchase.packs.map((k) => ({ size: k.size, count: k.count, ...supplierOf(l.productId, k.size) }))
          : l.purchase.kind === "bars"
            ? [{ size: l.purchase.stockLength, count: l.purchase.bars, ...supplierOf(l.productId, l.purchase.stockLength) }]
            : [],
      qty: l.qty,
      unit: l.unit,
      leftover: l.purchase.kind === "packs" ? r2(l.purchase.leftover) : null,
      cost: r2(l.cost),
      productId: l.productId ?? null,
    }));
  return {
    clientView: {
      service: sel.kind,
      method: opts.method,
      estimated: opts.estimated,
      workTypes: p.byWorkType.map((w) => ({ workType: w.workType, area: r2(w.area), pricePerM2: w.pricePerM2, total: r2(w.total) })),
      subtotal: r2(p.subtotal),
      discount,
      discountPercent,
      net,
      vatPercent: opts.vatPercent,
      vat,
      total: r2(net + vat),
      included,
      excluded,
      options: sel.options,
      // troughs, shadow gaps and hatches are gypsum features only
      features:
        sel.kind === "gypsum"
          ? {
              troughM: q.troughM, shadowM: q.shadowM, hatches: q.hatches,
              levelEdgeM: q.levelEdgeM ?? 0, levelDrop: q.levelDrop ?? 0, corniceM: q.corniceM ?? 0, frameM: q.frameM ?? 0, curtainM: q.curtainM ?? 0,
            }
          : { troughM: 0, shadowM: 0, hatches: {} },
    },
    cost: r2(p.cost),
    costWithContingency: r2(p.costWithContingency),
    // margin after any discount and after the partner's reward (a cost of the sale), on the selling price
    marginPercent: net > 0 ? r2(((net - p.costWithContingency - commission) / net) * 100) : 0,
    lines: o.result.lines,
    purchaseList,
    commission: { percent: commissionPercent, amount: commission },
  };
}

export type ReadinessIssue = "unpriced_items" | "no_area" | "below_min_margin" | "discount";

/** "Ready to issue" or what needs attention (Appendix A.5 readiness check). */
export function readiness(o: PricingOutcome, snap: QuoteSnapshot, minMargin: number, gaps: string[]): { blocking: ReadinessIssue[]; approvals: ("quote_margin" | "quote_discount")[] } {
  const blocking: ReadinessIssue[] = [];
  if (o.problems.length) blocking.push("unpriced_items");
  if (gaps.length || snap.clientView.workTypes.every((w) => w.area <= 0)) blocking.push("no_area");
  const approvals: ("quote_margin" | "quote_discount")[] = [];
  if (snap.marginPercent < minMargin) approvals.push("quote_margin");
  if (snap.clientView.discount > 0) approvals.push("quote_discount");
  return { blocking, approvals };
}

/**
 * What still blocks issuing when the issuer re-prices a frozen version with his own context.
 * In-house crew costs come from salaries (hr.view): an issuer who can't see them would always
 * get a "labour" problem, so for him the frozen version's own count stands (the database's
 * issue_quote refuses any version saved with problems).
 */
export function issueBlockers<P extends { reason: string }>(problems: P[], sel: Pick<Selection, "labour">, canSeeCrewCost: boolean): P[] {
  if (canSeeCrewCost || sel.labour?.source !== "inhouse") return problems;
  return problems.filter((p) => p.reason !== "labour");
}
