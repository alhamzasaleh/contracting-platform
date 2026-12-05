/**
 * Reading a purchase invoice → which of OUR stock items / catalogue products each line is
 * (owner, Nov 2026). The AI gets the list below (names, units, specs — never prices) and answers
 * with an index per line; this module checks every answer in code before the form shows it, and
 * the form shows it marked for the owner to confirm. Pure, no I/O.
 */
import { brandWords, namesTrade } from "@/lib/catalogue/supplier-quote";
import { packsForUnit } from "@/lib/catalogue/price-analysis";
import { nameKey, sameUnit } from "@/lib/purchases";

export type InvoiceStockRef = { id: string; name: string; unit: string; product_id: string | null };
export type InvoiceProductRef = {
  id: string;
  line: string;
  brand: string | null;
  /** the maker's own name for this material (NEWTEX…) */
  tradeName?: string | null;
  /** the product line's unit (bar, sheet, L, kg, box…) */
  unit: string | null;
  /** pack sizes (a bar's length, a sheet's area, a box's count) */
  packs: number[];
  specs?: { thickness_mm?: number | null; gauge_mm?: number | null; width_mm?: number | null; board_type?: string | null } | null;
};
export type InvoiceSuggestion = { item_id: string | null; product_id: string | null; confidence: "high" | "medium" } | null;
type AiLine = { description: string; unit: string | null; stock_ref?: number | null; catalogue_ref?: number | null; match_confidence?: "high" | "medium" | "low" | null };

const specText = (s: InvoiceProductRef["specs"]) =>
  [s?.board_type && `type ${s.board_type}`, s?.thickness_mm != null && `thickness ${s.thickness_mm} mm`, s?.gauge_mm != null && `steel gauge ${s.gauge_mm} mm`, s?.width_mm != null && `width ${s.width_mm} mm`].filter(Boolean).join(", ");

/** «[S i] stock item — unit — product» then «[P i] product line — brand — sold per unit — packs — specs»; never a price. */
export function invoiceCatalogueForAi(items: readonly InvoiceStockRef[], products: readonly InvoiceProductRef[]): string {
  const product = new Map(products.map((p) => [p.id, p]));
  const stock = items.map((it, i) => {
    const p = it.product_id ? product.get(it.product_id) : undefined;
    return [`[S${i}] ${it.name}`, `counted in ${it.unit}`, p && `is ${[p.line, p.brand, p.tradeName && `«${p.tradeName}»`].filter(Boolean).join(" ")}`, p && specText(p.specs)].filter(Boolean).join(" — ");
  });
  const cat = products.map((p, i) =>
    [`[P${i}] ${p.line}`, p.tradeName ? `${p.brand ?? ""} «${p.tradeName}»`.trim() : p.brand, p.unit && `sold per ${p.unit}`, p.packs.length ? `packs ${p.packs.join(" / ")}` : null, specText(p.specs) || null].filter(Boolean).join(" — "),
  );
  return [`Stock items:`, ...(stock.length ? stock : ["(none)"]), `Catalogue products:`, ...(cat.length ? cat : ["(none)"])].join("\n");
}

const at = <T,>(list: readonly T[], ref: number | null | undefined): T | null => (ref != null && Number.isInteger(ref) && ref >= 0 && ref < list.length ? list[ref] : null);

/** the line names one of our other brands, not this product's → not this product */
function lineOtherBrand(description: string, p: InvoiceProductRef | undefined, products: readonly InvoiceProductRef[]) {
  if (!p) return false;
  const key = nameKey(description);
  const own = brandWords(p.brand);
  // the maker's own name of this product names its brand; another product's names another
  if (namesTrade(description, p.tradeName) || own.some((w) => key.includes(w))) return false;
  return products.some((k) => (k.brand !== p.brand && brandWords(k.brand).some((w) => key.includes(w))) || (k.id !== p.id && namesTrade(description, k.tradeName)));
}

/** a line in this unit can be of this product: same unit, or a pack / piece of it (one bar, one sheet, a pail) */
const unitFits = (unit: string | null, p: InvoiceProductRef) =>
  !unit || !unit.trim() || sameUnit(p.unit ?? "", unit) || packsForUnit(unit, p.packs.map((size) => ({ size, unit: p.unit }))).length > 0;

/**
 * Every AI answer checked in code: a whole index in range, high / medium confidence, a unit the
 * stock item is counted in (or the product is sold by), and not a line naming another of our
 * brands. A stock item first; else a catalogue product — its own stock item when one is linked
 * with the same unit, else a new stock item linked to it.
 */
export function checkInvoiceSuggestions(
  lines: readonly AiLine[],
  o: { items: readonly InvoiceStockRef[]; products: readonly InvoiceProductRef[] },
  /** the maker the whole invoice is (header / footer): a line naming no brand is that maker's; never the store's own name */
  doc: { documentBrand?: string | null; supplierName?: string | null } = {},
): InvoiceSuggestion[] {
  const product = new Map(o.products.map((p) => [p.id, p]));
  const supKey = doc.supplierName ? nameKey(doc.supplierName) : "";
  const rawDoc = doc.documentBrand ? nameKey(doc.documentBrand) : "";
  const docKey = rawDoc && !(supKey && (supKey.includes(rawDoc) || rawDoc.includes(supKey))) ? rawDoc : "";
  // the header's maker: one of our brands, or one we don't carry (none of our branded products then)
  const docBrand = docKey ? (o.products.find((p) => p.brand && brandWords(p.brand).some((w) => docKey.includes(w)))?.brand ?? "(other)") : null;
  const otherBrand = (description: string, p: InvoiceProductRef | undefined) => {
    if (lineOtherBrand(description, p, o.products)) return true;
    // a brandless product of ours (tape, sandpaper) fits any maker's invoice
    if (!p || !docBrand || !p.brand || p.brand === docBrand) return false;
    // the line itself names this product's brand / maker name → it wins over the header
    const key = nameKey(description);
    if (namesTrade(description, p.tradeName) || brandWords(p.brand).some((w) => key.includes(w))) return false;
    return true;
  };
  return lines.map((l) => {
    const conf = l.match_confidence;
    if (conf !== "high" && conf !== "medium") return null;
    const it = at(o.items, l.stock_ref);
    // a line without a unit never takes the stock item's (1000 screws would become 1000 boxes)
    if (it && l.unit?.trim() && sameUnit(it.unit, l.unit) && !otherBrand(l.description, it.product_id ? product.get(it.product_id) : undefined)) {
      return { item_id: it.id, product_id: it.product_id, confidence: conf };
    }
    const p = at(o.products, l.catalogue_ref);
    if (p && unitFits(l.unit, p) && !otherBrand(l.description, p)) {
      // its stock item only when exactly one fits (two colours / pack sizes: a new item linked to the product)
      const own = l.unit?.trim() ? o.items.filter((x) => x.product_id === p.id && sameUnit(x.unit, l.unit)) : [];
      return { item_id: own.length === 1 ? own[0].id : null, product_id: p.id, confidence: conf };
    }
    return null;
  });
}
