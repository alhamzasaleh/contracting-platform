/**
 * Supplier prices (owner, Nov 2026): one rule for which price pricing uses.
 *
 * Every pack has a current price per supplier (product_current_prices). Pricing takes the
 * preferred supplier's price (pack_preferred_suppliers) when he has one for this pack, else the
 * cheapest. Prices are compared WITH VAT while the company has no VAT number (VAT is then part
 * of its cost), and before VAT once it has one (VAT is recovered).
 */

export type SupplierPrice = {
  supplierId: string | null;
  supplierName: string | null;
  /** with VAT */
  gross: number;
  /** before VAT */
  net: number;
  since: string;
  /** a supplier quote's last valid day */
  validUntil?: string | null;
};

export type PriceSource = "preferred" | "cheapest" | "only";

export type PickedPrice = {
  price: number | null;
  supplierId: string | null;
  supplierName: string | null;
  source: PriceSource | null;
  /** the cheapest price on offer (to show what the preferred supplier costs more) */
  cheapest: number | null;
  /** preferred − cheapest, when the preferred supplier isn't the cheapest */
  saving: number;
  /** the used price is a supplier quote valid until this day (warned once past) */
  validUntil?: string | null;
};

const r4 = (x: number) => Math.round(x * 10000) / 10000;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** the value prices are compared and costed on */
export function comparable(p: SupplierPrice, vatRegistered: boolean): number {
  return vatRegistered ? p.net : p.gross;
}

export function pickPrice(all: readonly SupplierPrice[], preferredSupplierId: string | null, vatRegistered: boolean): PickedPrice {
  // a price without a supplier (entered before suppliers were linked) counts only while no
  // supplier has priced the pack — else an old, lower figure would stay «the cheapest» forever
  const prices = all.some((x) => x.supplierId) ? all.filter((x) => x.supplierId) : all;
  if (!prices.length) return { price: null, supplierId: null, supplierName: null, source: null, cheapest: null, saving: 0 };
  const sorted = [...prices].sort((a, b) => comparable(a, vatRegistered) - comparable(b, vatRegistered));
  const cheapest = sorted[0];
  const preferred = preferredSupplierId ? sorted.find((x) => x.supplierId === preferredSupplierId) : undefined;
  const use = preferred ?? cheapest;
  const price = r4(comparable(use, vatRegistered));
  const low = r4(comparable(cheapest, vatRegistered));
  return {
    price,
    supplierId: use.supplierId,
    supplierName: use.supplierName,
    source: preferred ? "preferred" : prices.length === 1 ? "only" : "cheapest",
    cheapest: low,
    saving: r2(Math.max(0, price - low)),
    validUntil: use.validUntil ?? null,
  };
}

/** price per litre / kg / piece of a pack (to compare an 18 L pack with a 4 L one) */
export function priceOfUnit(price: number | null, packSize: number): number | null {
  if (price == null || !(packSize > 0)) return null;
  return r2(price / packSize);
}

/** cost of one coat per m² (price ÷ (size × coverage per unit)) — compares brands that cover differently */
export function costPerM2(price: number | null, packSize: number, coveragePerUnit: number | null): number | null {
  if (price == null || !(packSize > 0) || !coveragePerUnit || coveragePerUnit <= 0) return null;
  return r2(price / (packSize * coveragePerUnit));
}

/** expired = the price is a supplier quote past its last valid day (warned, still used) */
export type LineSupplier = { supplier: string | null; source: PriceSource | null; expired?: boolean };
const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** which supplier(s) a priced line's packs come from, by pack size (live catalogue) */
export function lineSuppliers(
  products: readonly { id: string; packs: readonly { size: number; supplier?: string | null; source?: PriceSource | null; validUntil?: string | null }[] }[],
  line: { productId?: string; purchase: { kind: string; packs?: readonly { size: number }[]; stockLength?: number } },
): LineSupplier[] {
  const p = line.productId ? products.find((x) => x.id === line.productId) : undefined;
  if (!p) return [];
  const sizes = line.purchase.kind === "packs" ? (line.purchase.packs ?? []).map((k) => k.size) : line.purchase.kind === "bars" && line.purchase.stockLength ? [line.purchase.stockLength] : [];
  return uniqueSuppliers(sizes.map((s) => p.packs.find((k) => k.size === s)).filter((k): k is NonNullable<typeof k> => !!k && k.source != null));
}

/** the same from a saved version's purchase list (frozen when it was priced) */
export function frozenSuppliers(item: { packs: readonly { supplier?: string | null; source?: PriceSource | null; validUntil?: string | null }[] } | undefined): LineSupplier[] {
  return uniqueSuppliers((item?.packs ?? []).filter((k) => k.source != null));
}

function uniqueSuppliers(list: readonly { supplier?: string | null; source?: PriceSource | null; validUntil?: string | null }[]): LineSupplier[] {
  const seen = new Map<string, LineSupplier>();
  const today = riyadhToday();
  for (const k of list) {
    const key = `${k.supplier ?? ""}|${k.source ?? ""}`;
    const expired = !!k.validUntil && k.validUntil < today;
    const was = seen.get(key);
    if (!was) seen.set(key, { supplier: k.supplier ?? null, source: k.source ?? null, ...(expired ? { expired } : {}) });
    else if (expired) was.expired = true;
  }
  return [...seen.values()];
}
