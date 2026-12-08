/**
 * Reading a purchase invoice → which of OUR stock items / catalogue products each line is
 * (owner, Nov 2026). The AI gets the list below (names, units, specs — never prices) and answers
 * with an index per line; this module checks every answer in code before the form shows it, and
 * the form shows it marked for the owner to confirm. Pure, no I/O.
 */
import { brandWords, manyInOne, namesTrade, numbersIn } from "@/lib/catalogue/supplier-quote";
import { lineUnitKind, packsForUnit, sameSize } from "@/lib/catalogue/price-analysis";
import { nameKey, sameUnit } from "@/lib/purchases";

export type InvoiceStockRef = { id: string; name: string; unit: string; product_id: string | null };
export type InvoiceProductRef = {
  id: string;
  /** its material (equivalence group): rows of one material are its options (gauge / width / thickness) */
  groupId?: string | null;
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
export type InvoiceSuggestion = {
  item_id: string | null;
  product_id: string | null;
  confidence: "high" | "medium";
  /** the AI's pick was refused only because the line names another gauge / width / thickness: the line stays apart, never filled by name */
  otherOption?: true;
  /** a piece line naming one of the product's pail sizes: counted in packs (3 pails, not 3 pieces) */
  unit?: "pack";
} | null;
type ReadSpecs = { gauge_mm?: number; width_mm?: number; thickness_mm?: number };
type AiLine = { description: string; unit: string | null; stock_ref?: number | null; catalogue_ref?: number | null; match_confidence?: "high" | "medium" | "low" | null; specs?: ReadSpecs | null };

const SPEC_KEYS = ["gauge_mm", "width_mm", "thickness_mm"] as const;
const TOLERANCE = { gauge_mm: 0.005, width_mm: 0.5, thickness_mm: 0.05 };
/**
 * Does a row fit the specs the line names (owner, Dec 2026: options of one material)? A spec the
 * row states must be the same; a row without it fits only while no other row of its material
 * states it (else which option it is can't be told).
 */
function specsFit(p: InvoiceProductRef, read: ReadSpecs | null | undefined, products: readonly InvoiceProductRef[]): boolean {
  if (!read) return true;
  // options are per brand: another maker's gauges say nothing about this row
  const siblings = products.filter((k) => k.id !== p.id && (p.groupId ? k.groupId === p.groupId : k.line === p.line) && (k.brand ?? null) === (p.brand ?? null));
  return SPEC_KEYS.every((key) => {
    const want = read[key];
    if (want == null) return true;
    const have = p.specs?.[key];
    if (have != null) return Math.abs(Number(have) - want) <= TOLERANCE[key];
    return !siblings.some((k) => k.specs?.[key] != null);
  });
}
/** the row of the same material and brand with exactly the specs read (one only), else null */
function optionFor(p: InvoiceProductRef, read: ReadSpecs, products: readonly InvoiceProductRef[]): InvoiceProductRef | null {
  const same = products.filter((k) => k.id !== p.id && (p.groupId ? k.groupId === p.groupId : k.line === p.line) && (k.brand ?? null) === (p.brand ?? null) && specsFit(k, read, products));
  return same.length === 1 ? same[0] : null;
}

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

/**
 * A piece line (or one with no unit) naming one of a paint / putty product's pail sizes is one pail
 * of it (owner, Dec 2026: «MAX PRIMER 16.20L», quantity 3, no unit column — read as pieces and
 * linked to nothing). Only products sold by measure (L / kg); never a carton / box of several.
 */
const MEASURE_UNITS = new Set(["l", "kg"]);
const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
/** only sizes written with their measure (16.20L, 3.6 لتر, 20KG) — a code or a bare number never counts */
const measuredSizes = (text: string) =>
  [...digits(text).matchAll(/(\d+(?:\.\d+)?)\s*(?:ltrs?|lt|litres?|liters?|لتر|l|kgs?|كجم|كغ|كيلو(?:جرام)?)(?![a-z\u0600-\u06ff])/gi)].map((m) => Number(m[1]));
/** a carton / box of several pails: 4X3.6L, 3.6L x4, CTN, 4PCS, كرتون… */
const SEVERAL = /(?<![a-z])[x×*]\s*\d|\d\s*[x×*]|\b(?:ctns?|cartons?|box(?:es)?|pcs|pieces)\b|\d\s*(?:pcs|pc)\b|كرتون|حبات|قطع|علب/i;
function namesPail(l: { unit: string | null; description: string }, p: InvoiceProductRef | undefined): number | null {
  if (!p || !MEASURE_UNITS.has(nameKey(p.unit ?? "")) || !p.packs.length) return null;
  if (lineUnitKind(l.unit ?? undefined) === null || (l.unit?.trim() && lineUnitKind(l.unit) !== "piece")) return null;
  if (manyInOne(l.unit, l.description) || SEVERAL.test(digits(l.description))) return null;
  const sizes = measuredSizes(l.description);
  if (!sizes.length) return null;
  // every size written must be that one pail (25 كجم on our 20 kg bag is another bag)
  const size = p.packs.find((k) => sizes.every((n) => sameSize(n, k)));
  return size ?? null;
}
/** a stock item counted in pails is that pail size: the product's only pack, or its name says the size («فينوماستك (18)») */
const itemOfSize = (item: InvoiceStockRef, p: InvoiceProductRef, size: number) =>
  sameUnit(item.unit, PACK) && (p.packs.length === 1 || numbersIn(item.name).some((n) => sameSize(n, size)));
const PACK = "pack";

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
  o: {
    items: readonly InvoiceStockRef[];
    products: readonly InvoiceProductRef[];
  },
  /** the maker the whole invoice is (header / footer): a line naming no brand is that maker's; never the store's own name */
  doc: { documentBrand?: string | null; supplierName?: string | null } = {},
): InvoiceSuggestion[] {
  const all = o.products;
  const product = new Map(all.map((p) => [p.id, p]));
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
    const itProduct = it?.product_id ? product.get(it.product_id) : undefined;
    // a line without a unit never takes the stock item's (1000 screws would become 1000 boxes)
    // a pail named on a piece line: the item counted in pails takes it (3 pails, not 3 pieces)
    const pailSize = namesPail(l, itProduct);
    const pail = !!it && !!itProduct && pailSize != null && itemOfSize(it, itProduct, pailSize);
    if (it && ((l.unit?.trim() && sameUnit(it.unit, l.unit)) || pail) && !otherBrand(l.description, itProduct)) {
      // a stock item of another option (our 0.5 omega for a 0.6 line) is never that item
      if (itProduct ? specsFit(itProduct, l.specs, all) : true) {
        // an item whose product isn't known (none linked, or no catalogue.view) can't be checked against the specs read: the owner confirms it
        const unsure = !itProduct && !!l.specs;
        return { item_id: it.id, product_id: it.product_id, confidence: unsure ? "medium" : conf, ...(pail ? { unit: PACK } : {}) };
      }
    }
    let p = at(o.products, l.catalogue_ref) ?? (itProduct && !specsFit(itProduct, l.specs, all) ? itProduct : null);
    // the AI picked another option of the material: the row of the same brand with the specs read, else nothing
    if (p && l.specs && !specsFit(p, l.specs, all)) {
      p = optionFor(p, l.specs, all);
      if (!p) return { item_id: null, product_id: null, confidence: conf, otherOption: true };
    }
    const pailOf = namesPail(l, p ?? undefined);
    if (p && (unitFits(l.unit, p) || pailOf != null) && !otherBrand(l.description, p)) {
      // its stock item only when exactly one fits (two colours / pack sizes: a new item linked to the product)
      const own =
        pailOf != null
          ? o.items.filter((x) => x.product_id === p.id && itemOfSize(x, p, pailOf))
          : l.unit?.trim() ? o.items.filter((x) => x.product_id === p.id && sameUnit(x.unit, l.unit)) : [];
      // a pail: counted in packs (a new stock item too), never pieces of a product sold by the litre
      return { item_id: own.length === 1 ? own[0].id : null, product_id: p.id, confidence: conf, ...(pailOf != null ? { unit: PACK } : {}) };
    }
    return null;
  });
}
