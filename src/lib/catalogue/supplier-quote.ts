/**
 * Supplier prices, batch 3 (owner, Nov 2026): a supplier's price quote (PDF / photo) read by AI
 * into a draft, each line matched to one of our packs — by the name this supplier used before
 * (a saved alias), else by brand / name and pack size. Pure: nothing is saved here; the owner
 * reviews every line, and only ticked ones become prices.
 */
import { z } from "zod";
import { lineUnitKind, packsForUnit } from "@/lib/catalogue/price-analysis";
import { nameKey, unitKey } from "@/lib/purchases";

export const supplierQuoteSchema = z.object({
  supplier_name: z.string().nullable().describe("Supplier name as printed"),
  supplier_vat: z.string().nullable().describe("Supplier VAT number (15 digits starting and ending with 3), digits only"),
  supplier_cr: z.string().nullable().optional().describe("The SELLER's (the supplier issuing the quote, never the customer's) unified number / commercial registration (الرقم الموحد / السجل التجاري / C.R. No.), 10 digits, digits only — never the VAT number"),
  supplier_address: z.string().nullable().optional().describe("The SELLER's address as printed (building, street, district, city), one line — never the customer's; null when not printed"),
  supplier_city: z.string().nullable().optional().describe("Supplier's city as printed, in the document's language"),
  quote_date: z.string().nullable().describe("Quote date as YYYY-MM-DD (Gregorian)"),
  valid_until: z.string().nullable().describe("Last day the prices hold, YYYY-MM-DD, when printed (or computed from «valid for N days»)"),
  prices_include_vat: z.boolean().nullable().describe("true when the line prices already include VAT, false when VAT is added on top, null when not stated"),
  document_brand: z
    .string()
    .nullable()
    .optional()
    .describe("The one paint / material brand the whole document is for, when printed on its header, logo or store name (e.g. «دهانات الجزيرة», «Jotun»); null when the lines name their own brands or none is printed"),
  lines: z
    .array(
      z.object({
        description: z.string().describe("Item name exactly as printed, with brand, size and colour"),
        unit: z.string().nullable().describe("Unit as printed: pail, bag, box, piece, sheet, roll…"),
        price: z.number().describe("Price of one unit as printed"),
        quantity: z.number().nullable().optional().describe("Quantity as printed"),
        discount: z.number().nullable().optional().describe("The line's discount amount as printed (SAR), null when none"),
        net_total: z.number().nullable().optional().describe("The line's amount after the discount and before VAT, as printed"),
        vat_amount: z.number().nullable().optional().describe("The line's VAT amount when the document has a VAT column per line; null when VAT is only in the document's totals"),
        total: z.number().nullable().optional().describe("The line's final total as printed (after the discount, with its VAT when there is a VAT column)"),
        product_name: z
          .string()
          .nullable()
          .optional()
          .describe("The maker's own product name on this line (e.g. NEWTEX, MAX PRIMER, Jotashield), without brand, size, colour or base; null when the line only says what it is"),
        line_brand: z.string().nullable().optional().describe("The brand printed on this line itself (e.g. «SIPES», «جوتن»); null when the line names none"),
        pack_size: z.number().nullable().optional().describe("The pack's size named in the description (30 for «30KG», 16.2 for «16.20L», 18 for «18 لتر»); null when none"),
        pack_unit: z.string().nullable().optional().describe("The pack size's unit, in METRIC: L, kg, m, m2 (convert yards / feet to metres, gallons to litres, pounds to kg); null when none"),
        pack_label: z
          .string()
          .nullable()
          .optional()
          .describe("A short Arabic label of the pack as bought, in metric units (e.g. «لفة 18.3 م × 5 سم» for «20 YARDS 2 IN», «سطل 30 كجم», «جالون 3.8 لتر»); null when the line says nothing of the pack"),
        catalogue_ref: z
          .number()
          .int()
          .nullable()
          .optional()
          .describe("Index [i] of the contractor's catalogue item this line is (same product, type, thickness / gauge, and brand when one is given); null when none clearly is"),
        catalogue_confidence: z.enum(["high", "medium", "low"]).nullable().optional().describe("How sure the catalogue_ref is; null when catalogue_ref is null"),
        line_ref: z
          .number()
          .int()
          .nullable()
          .optional()
          .describe("When catalogue_ref is null: index [i] of any catalogue item of the SAME MATERIAL (same kind of product — e.g. exterior primer, profile / texture, wall putty), whatever its brand or pack size; null when it is a material the catalogue doesn't have"),
      }),
    )
    .describe("Every priced item line, in order"),
  unclear_fields: z.array(z.string()).describe("Fields you could not read confidently, e.g. 'valid_until', 'lines[3].price'"),
});
export type SupplierQuoteDraft = z.infer<typeof supplierQuoteSchema>;

export const aliasKey = (s: string) => nameKey(s).slice(0, 300);

export type PackRef = {
  id: string;
  line: string;
  brand: string | null;
  size: number;
  label: string | null;
  /** the product line, its brand row and brand (a new pack / brand row is added under them) */
  groupId?: string;
  productId?: string;
  brandId?: string | null;
  /** the line is sold by coverage (paint, putty, primer…): any pack size can be added to it */
  freeSize?: boolean;
  /** the maker's own name for this material (Al-Jazeera's profile = «NEWTEX») — owner, Dec 2026 */
  tradeName?: string | null;
  /** what a fixed pack's size measures (a roll in metres, a bar in metres, a board in m², a box in pieces); null = not a physical size (floor plastic counted by m² per roll) */
  sizeMeasure?: "m" | "m2" | "kg" | "L" | "pcs" | null;
  /** the product line's unit (bar, sheet, L, kg, box…): a piece price fits a bar / a sheet */
  unit?: string | null;
  specs?: { thickness_mm?: number | null; gauge_mm?: number | null; board_type?: string | null } | null;
};
/** a pack size we don't stock yet, of a material we have: added (with its brand row when missing) only when the owner approves */
export type NewPack = {
  groupId: string; line: string; productId: string | null; brandId: string | null; brand: string | null; size: number; unit: string;
  /** its brand row already has a maker's name */ named?: boolean;
  /** a brand we don't carry yet (BLUE BIRD): added with the pack on approval */ newBrand?: string;
  /** the pack as bought, in metric units («لفة 18.3 م × 5 سم») */ label?: string;
  /** the size read can't be compared with the material's own (floor plastic counted by m² per roll): priced at the material's size — check it */
  sizeDiffers?: boolean;
};
/** perMeasure = the line is priced per litre / kg / m / m² — never a pack price; ai = suggested by the AI (owner confirms) */
export type QuoteMatch = {
  /** trade = the maker's name + a size we stock: that pack, whatever the colour / base code (ticked by itself) */
  packId: string | null; how: "saved" | "trade" | "guess" | "ai" | null; choices: string[]; perMeasure?: boolean; confidence?: "high" | "medium"; newPack?: NewPack;
  /** the line's pack is in another measure than the material (a kg pail on a material kept in litres): linked, flagged for review */
  unitMismatch?: boolean;
  /** the pack is of the brand the line (or its header) names: its maker's name may be learnt for that row */
  learnName?: boolean;
};
/**
 * The AI's suggestion for a line: an index into the list sent to it (`catalogueForAi`), and how sure
 * it is; when no pack fits, `lineRef` = any item of the same material and the pack size it read.
 */
export type AiSuggestion = { ref: number | null; confidence: "high" | "medium" | "low" | null; lineRef?: number | null; size?: number | null; sizeUnit?: string | null; brand?: string | null; label?: string | null };

/** a brand name read by the AI, kept as a brand: 2–80 letters, spaces folded */
export function cleanBrandName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 80) return null;
  // never a generic word («Generic», «محلي», «صيني», «company») standing for a brand
  const words = name.split(" ").map(nameKey).filter(Boolean);
  if (!words.length || words.every((w) => GENERIC_BRAND_WORDS.has(w) || NOT_A_BRAND.has(w))) return null;
  return name;
}
const NOT_A_BRAND = new Set(["generic", "general", "local", "china", "chinese", "standard", "normal", "other", "عام", "عامه", "محلي", "صيني", "عادي", "تجاري", "اخرى", "اخري", "بدون"].map(nameKey));
const cleanLabel = (raw: string | null | undefined) => {
  const t = (raw ?? "").replace(/\s+/g, " ").trim();
  return t.length >= 1 && t.length <= 40 ? t : undefined;
};

/** a VAT number typed or read with Arabic digits, spaces or dashes → its digits */
export const vatDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, "");

/**
 * The supplier a quote is from, among those on file: the one with its VAT number, else the same
 * name (Arabic folded). Used when reading and again when approving — so approving twice (after a
 * failure) never adds him twice.
 */
export function existingSupplier<T extends { name: string; vat_number: string | null }>(all: readonly T[], doc: { vat: string | null; name: string | null }): T | null {
  const vat = doc.vat && /^3\d{13}3$/.test(doc.vat) ? doc.vat : null;
  const name = doc.name ? nameKey(doc.name) : "";
  return (vat ? all.find((x) => x.vat_number === vat) : undefined) ?? (name ? all.find((x) => nameKey(x.name) === name) : undefined) ?? null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/**
 * The price of one pack as the owner pays it (owner, Dec 2026): the line's total after the discount,
 * with its VAT, ÷ its quantity. A total without a VAT column (or a 0 % line) is after the discount
 * only — VAT then follows the document. Nothing to divide → the printed price.
 */
export function linePrice(l: { price: number; quantity?: number | null; discount?: number | null; net_total?: number | null; vat_amount?: number | null; total?: number | null }): {
  price: number;
  /** true = with VAT; null = as the document says */
  vatIncluded: true | null;
  from: "total" | "net" | "printed";
} {
  const q = l.quantity ?? 0;
  const ok = (n: number | null | undefined): n is number => n != null && Number.isFinite(n) && n > 0;
  if (ok(q)) {
    if (ok(l.total) && ok(l.vat_amount)) return { price: r2(l.total / q), vatIncluded: true, from: "total" };
    const net = ok(l.net_total) ? l.net_total : ok(l.total) ? l.total : null;
    if (net != null) return { price: r2(net / q), vatIncluded: null, from: "net" };
  }
  return { price: l.price, vatIncluded: null, from: "printed" };
}

/** a pack size's measure: litres or kilograms (anything else: no new pack is offered) */
const measureOf = (u: string | null | undefined): "L" | "kg" | null => {
  const k = nameKey(u ?? "").replace(/\./g, "");
  if (/^(l|lt|ltr|litre|liter|litres|liters|لتر|ليتر|لترات)$/.test(k)) return "L";
  if (/^(kg|kgs|كجم|كغ|كيلو|كيلوجرام|كيلوغرام)$/.test(k)) return "kg";
  return null;
};
/** a fixed pack's size measure, read from the AI's unit: metres, m², kg, litres, pieces */
const fixedMeasureOf = (u: string | null | undefined): "m" | "m2" | "kg" | "L" | "pcs" | null => {
  const m = measureOf(u);
  if (m) return m;
  const k = nameKey(u ?? "").replace(/\./g, "");
  if (/^(m|mtr|meter|metre|meters|metres|م|متر|امتار)$/.test(k)) return "m";
  if (/^(m2|sqm|م2|مترمربع)$/.test(k)) return "m2";
  if (/^(pcs|pc|piece|pieces|حبه|حبة|قطعه|قطعة)$/.test(k)) return "pcs";
  return null;
};

/**
 * Our materials as the AI sees them, one per line: «[i] line — brand — pack — specs». The index is
 * the pack's position in `packs`; never a price (prices stay ours).
 */
export function catalogueForAi(packs: readonly PackRef[]): string {
  return packs
    .map((k, i) => {
      const spec = [
        k.specs?.board_type && `type ${k.specs.board_type}`,
        k.specs?.thickness_mm != null && `thickness ${k.specs.thickness_mm} mm`,
        k.specs?.gauge_mm != null && `steel gauge ${k.specs.gauge_mm} mm`,
      ].filter(Boolean);
      const brand = k.tradeName ? `${k.brand ?? ""} «${k.tradeName}»`.trim() : k.brand;
      return [`[${i}] ${k.line}`, brand, k.label ?? `${k.size}${k.unit ? ` ${k.unit}` : ""}`, k.unit && `sold per ${k.unit}`, spec.length ? spec.join(", ") : null].filter(Boolean).join(" — ");
    })
    .join("\n");
}

/** words that appear in many brand names and never name one alone («دهانات الجزيرة», «National Paints») */
const GENERIC_BRAND_WORDS = new Set(["دهانات", "دهان", "شركه", "شركة", "مصنع", "مؤسسه", "مصانع", "الوطنيه", "paints", "paint", "company", "factory", "co", "group", "trading", "industries"].map(nameKey));
/** the words that name a brand, each read alone (Arabic or English) */
export const brandWords = (brand: string | null) => (brand ? brand.split(/\s+/).map(nameKey).filter((w) => w.length >= 3 && !GENERIC_BRAND_WORDS.has(w)) : []);

/** a text's words, each folded as names are (dashes, slashes and brackets split words) */
const wordsOf = (s: string) => s.split(/[^\p{L}\p{N}.]+/u).map(nameKey).filter(Boolean);
/** the maker's name appears in the line as whole words, in order («MAX PRIMER» — never inside «MAXIMUM») */
export function namesTrade(description: string, tradeName: string | null | undefined): boolean {
  const want = tradeName ? wordsOf(tradeName) : [];
  if (!want.length || want.join("").length < 3) return false;
  const have = wordsOf(description);
  return have.some((_, i) => want.every((w, j) => have[i + j] === w));
}

/** words that make another product of the same maker (NEWTEX SUPER, JOTASHIELD FLEX, … PRIMER) — never colours or codes */
const VARIANT_WORDS = new Set(
  ["super", "flex", "plus", "pro", "max", "ultra", "extra", "premium", "primer", "sealer", "smooth", "rough", "fine", "coarse", "filler", "top", "topcoat", "gloss", "matt", "matte", "silk", "satin", "elastic", "anti", "سوبر", "فلكس", "بلس", "برو", "ماكس", "الترا", "اكسترا", "برايمر", "اساس", "عازل", "ناعم", "خشن", "لامع", "مطفي", "حريري"].map(nameKey),
);
/** a carton / box of several pieces (the unit, or «4 PCS/CTN» in the name): never one pack's price */
function manyInOne(unit: string | null | undefined, description: string): boolean {
  const u = nameKey(unit ?? "");
  if (unitKey(unit ?? "") === "box" || /^(كرتون|كرتونه|كراتين|صندوق|carton|cartons|ctn|ctns|case|box)$/.test(u)) return true;
  return /\d+\s*(pcs|pc|pieces|حبه|حبة|قطعه|قطعة)\s*\/\s*(ctn|carton|box|كرتون|كرتونه)/i.test(description);
}

/** the line names another product of the maker: a variant word that isn't part of the maker's name itself */
function namesVariant(description: string, tradeName: string | null | undefined): boolean {
  const own = new Set(tradeName ? wordsOf(tradeName) : []);
  return wordsOf(description).some((w) => VARIANT_WORDS.has(w) && !own.has(w));
}

/** words that only say what kind of paint it is — never a maker's name alone */
const KIND_WORDS = new Set(
  ["primer", "paint", "base", "white", "silk", "matt", "matte", "gloss", "emulsion", "putty", "texture", "profile", "exterior", "interior", "acrylic", "water", "plastic", "sealer", "coat", "finish", "دهان", "اساس", "برايمر", "معجون", "بروفايل", "ابيض", "مطفي", "لامع", "داخلي", "خارجي", "مائي", "زيتي", "اكريليك", "عازل"].map(nameKey),
);
/** a maker's name read by the AI, worth keeping: 3–120 letters, not only a brand or kind-of-paint words («Jotun», «Primer», «Silk White») */
export function cleanTradeName(raw: string | null | undefined, brands: readonly { name: string }[]): string | null {
  const name = (raw ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 3 || name.length > 120) return null;
  const brandW = new Set(brands.flatMap((b) => wordsOf(b.name)));
  const words = wordsOf(name);
  if (!words.length || words.join("").length < 3 || words.every((w) => KIND_WORDS.has(w) || brandW.has(w) || /^\d/.test(w))) return null;
  return name;
}

const numbersIn = (s: string) =>
  [...s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).matchAll(/(\d+(?:[.,]\d+)?)/g)].map((m) =>
    Number(m[1].replace(",", ".")),
  );

/**
 * One match per quote line. A line priced per litre / kg / m / m² is never matched (not a pack
 * price). A saved name of this supplier → that pack. Otherwise a guess only when the line names
 * OUR line (its product name) and its brand (when it has one) — and a size it names, or the
 * product's only pack; a brand + size alone (another product of the same brand: a primer, a
 * moisture board…) is only offered as a choice, never picked.
 */
export function matchQuoteLines(
  lines: readonly { description: string; unit?: string | null; ai?: AiSuggestion | null }[],
  o: {
    aliases: readonly { alias_key: string; pack_id: string }[];
    packs: readonly PackRef[];
    /** our brands (a new brand row may name one not yet under that material) */
    brands?: readonly { id: string; name: string }[];
    /** the brand printed on the document's header: it counts for lines that name none of ours */
    documentBrand?: string | null;
    /** the supplier's name (on file or read): never taken for a new brand */
    supplierName?: string | null;
  },
): QuoteMatch[] {
  const saved = new Map(o.aliases.map((a) => [a.alias_key, a.pack_id]));
  const brands = o.brands ?? [...new Map(o.packs.filter((k) => k.brand && k.brandId).map((k) => [k.brandId!, { id: k.brandId!, name: k.brand! }])).values()];
  const docKey = o.documentBrand ? nameKey(o.documentBrand) : "";
  return lines.map((l) => {
    const kind = lineUnitKind(l.unit ?? undefined);
    if (kind === null) return { packId: null, how: null, choices: [], perMeasure: true };
    const nums = numbersIn(l.description);
    // one «Piece» of a line naming its pail size (30KG, 16.2L) is one pack of that size — a pail of paint / putty only, never a box of many
    const packs = kind === "piece" ? o.packs.filter((k) => packsForUnit(l.unit ?? undefined, [k]).length > 0 || (!!k.freeSize && nums.includes(k.size))) : packsForUnit(l.unit ?? undefined, o.packs);
    const key = aliasKey(l.description);
    const hit = saved.get(key);
    if (hit && packs.some((k) => k.id === hit)) return { packId: hit, how: "saved", choices: [hit] };
    // the line's own brand words, else the header's (a dealer of one brand prints it once, on top)
    const brandsIn = (text: string) => brands.filter((b) => brandWords(b.name).some((w) => text.includes(w)));
    const explicit = brandsIn(key);
    const brandKey = explicit.length || !docKey ? key : `${key} ${docKey}`;
    const lineBrands = new Set((explicit.length ? explicit : docKey ? brandsIn(docKey) : []).map((b) => b.id));
    // a brand we don't carry (on the line, or on the header of a line naming none of ours): nothing of ours is that product
    const unknownBrand = !explicit.length && ((!!l.ai?.brand && !brandsIn(nameKey(l.ai.brand)).length) || (!!docKey && !lineBrands.size));
    // a brand we don't carry (owner, Dec 2026: «BLUE BIRD» was ignored): offered as a new brand on that material
    // the brand printed on the LINE only (a header names the dealer as often as the maker), never one of ours, never the supplier
    const lineBrand = cleanBrandName(l.ai?.brand);
    const supplierKey = o.supplierName ? nameKey(o.supplierName) : "";
    const newBrand = unknownBrand && lineBrand && !brandsIn(nameKey(lineBrand)).length && !(supplierKey && (supplierKey.includes(nameKey(lineBrand)) || nameKey(lineBrand).includes(supplierKey))) ? lineBrand : null;
    // a carton / box of several pieces never becomes one piece's pack
    const oneInOne = !manyInOne(l.unit, l.description);
    // the AI's own reading of what material this is (its pick, or the material it named)
    const at = (i: number | null | undefined) => (i != null && Number.isInteger(i) && i >= 0 && i < o.packs.length ? o.packs[i] : null);
    const aiGroup = (at(l.ai?.ref) ?? at(l.ai?.lineRef))?.groupId;
    // the maker's own name of one of our brand rows names that row — only when the line / header names that
    // brand or none, and the AI doesn't read another material («JOTASHIELD PRIMER» is a primer)
    const byTradeName = new Set(
      unknownBrand
        ? []
        : o.packs
            .filter((k) => namesTrade(l.description, k.tradeName) && (!lineBrands.size || (!!k.brandId && lineBrands.has(k.brandId))) && (!aiGroup || aiGroup === k.groupId))
            .map((k) => k.id),
    );
    const namesOurs = byTradeName.size > 0 || explicit.length > 0;
    const learn = (packId: string | null, brandId?: string | null) => {
      const b = brandId !== undefined ? brandId : (packId ? o.packs.find((k) => k.id === packId)?.brandId : null);
      return !!b && lineBrands.has(b) ? { learnName: true as const } : {};
    };
    const flag = (packId: string | null) => {
      const k = packId ? o.packs.find((x) => x.id === packId) : null;
      const a = measureOf(l.ai?.sizeUnit), b = measureOf(k?.unit);
      return a && b && a !== b ? { unitMismatch: true as const } : {};
    };
    const scored = packs.map((k) => {
      // a brand written «كناوف Knauf» is found by either word alone
      const line = nameKey(k.line);
      const byTrade = byTradeName.has(k.id);
      const byBrand = byTrade || brandWords(k.brand).some((w) => brandKey.includes(w));
      const byLine = byTrade || (line.length >= 3 && key.includes(line));
      return { k, byBrand, byLine, sized: nums.includes(k.size) };
    });
    const named = scored.filter((x) => x.byBrand || x.byLine);
    const both = named.filter((x) => x.byBrand && x.byLine);
    const shown = (both.length ? both : named).filter((x, _, all) => !all.some((y) => y.sized) || x.sized);
    // a guess: our line's name + its brand (a brandless line: the name alone)
    const sure = unknownBrand ? [] : scored.filter((x) => x.byLine && (x.byBrand || !x.k.brand));
    const sized = sure.filter((x) => x.sized);
    const onlyPack = (x: (typeof sure)[number]) => o.packs.filter((k) => k.line === x.k.line && k.brand === x.k.brand).length === 1;
    // the only pack stands in for a line that names no other size (a 25 kg line is never our 20 kg bag)
    const otherSize = (x: (typeof sure)[number]) => l.ai?.size != null && Math.abs(l.ai.size - x.k.size) > 1e-6;
    const pick = sized.length === 1 ? sized[0] : sized.length === 0 && sure.length === 1 && onlyPack(sure[0]) && !otherSize(sure[0]) ? sure[0] : null;
    const choices = shown.map((x) => x.k.id);
    // the maker's own name + the size it names: that very pack — known, whatever the colour (owner, Dec 2026),
    // whatever the AI suggested (the same pack, or another one the line's own words rule out)
    // never a carton / box of several pails, never the maker's other product (NEWTEX SUPER, … FLEX, … PRIMER)
    const known = !!pick && byTradeName.has(pick.k.id) && pick.sized && !otherSize(pick) && !manyInOne(l.unit, l.description) && !namesVariant(l.description, pick.k.tradeName);
    if (known) return { packId: pick!.k.id, how: "trade", choices, ...flag(pick!.k.id), ...learn(pick!.k.id) };
    // the AI's suggestion: an index into our list, a pack this unit can be the price of; offered for the owner to confirm
    const ref = l.ai?.ref;
    const aiPack = ref != null && Number.isInteger(ref) && ref >= 0 && ref < o.packs.length ? o.packs[ref] : null;
    if (aiPack && packs.some((k) => k.id === aiPack.id) && !newBrand) {
      const all = choices.includes(aiPack.id) ? choices : [aiPack.id, ...choices];
      // checked in code, not only asked: a line (or its header) naming another of our brands than the AI's pick is only a choice
      const own = brandWords(aiPack.brand);
      const named = o.packs.some((k) => k.brand !== aiPack.brand && brandWords(k.brand).some((w) => brandKey.includes(w)));
      const otherBrand = named && !own.some((w) => brandKey.includes(w));
      // the line names another row's maker name: that row, not the AI's
      const otherTrade = byTradeName.size > 0 && !byTradeName.has(aiPack.id);
      const conf = l.ai?.confidence;
      if (!otherBrand && !otherTrade && !unknownBrand && (conf === "high" || conf === "medium")) return { packId: aiPack.id, how: "ai", choices: all, confidence: conf, ...flag(aiPack.id), ...learn(aiPack.id) };
      return { packId: pick?.k.id ?? null, how: pick ? "guess" : null, choices: all, ...flag(pick?.k.id ?? null), ...learn(pick?.k.id ?? null) };
    }
    if (!pick && oneInOne && (!unknownBrand || newBrand)) {
      // the maker's name points at one brand row: its material and brand, whatever the AI said
      const rows = [...new Set(o.packs.filter((k) => byTradeName.has(k.id)).map((k) => k.productId))];
      const via = rows.length === 1 ? (o.packs.find((k) => byTradeName.has(k.id)) ?? null) : null;
      // the AI's pick names the material too when it named no other (a new brand of the material it pointed at)
      const ai = newBrand && l.ai && l.ai.lineRef == null ? { ...l.ai, lineRef: l.ai.ref } : l.ai;
      const offer = sameMaterial(ai, o.packs, brands, brandKey, !!docKey && !namesOurs, via, newBrand);
      if (offer && "packId" in offer) return { packId: offer.packId, how: "guess", choices: choices.includes(offer.packId) ? choices : [offer.packId, ...choices], ...learn(offer.packId) };
      if (offer) return { packId: null, how: null, choices, newPack: offer, ...(offer.named ? {} : learn(null, offer.brandId)) };
    }
    return { packId: pick?.k.id ?? null, how: pick ? "guess" : null, choices, ...flag(pick?.k.id ?? null), ...learn(pick?.k.id ?? null) };
  });
}

/**
 * The AI says which material a line is (`lineRef`) and the size it read; we stock that material but
 * not that pack (or not that brand on it): the pack we have of that size, else a new pack to add.
 * Only for materials sold by coverage (a bar / board has its line's own size), only in the
 * material's own measure (litres stay litres), and only for a brand we know — or none at all, when
 * neither the line nor its header names one.
 */
function sameMaterial(ai: AiSuggestion | null | undefined, packs: readonly PackRef[], brands: readonly { id: string; name: string }[], brandKey: string, headerUnknown: boolean, via: PackRef | null = null, newBrand: string | null = null): NewPack | { packId: string } | null {
  const lr = ai?.lineRef;
  const of = via ?? (lr != null && Number.isInteger(lr) && lr >= 0 && lr < packs.length ? packs[lr] : null);
  if (!of?.groupId) return null;
  const unit = of.unit ?? "";
  // a material sold by coverage takes the size read (in its own measure); a roll / bar / board / box keeps its material's size
  let size = of.size;
  let sizeDiffers = false;
  const read = ai?.size;
  const readOk = read != null && Number.isFinite(read) && read > 0 && read <= 100_000;
  if (of.freeSize) {
    if (!readOk) return null;
    if (!measureOf(ai?.sizeUnit) || measureOf(ai?.sizeUnit) !== measureOf(unit)) return null;
    size = read!;
  } else if (readOk) {
    // a roll / bar / board / box: only at its material's own size — a 4 m bar is another material than our 3 m one
    const m = fixedMeasureOf(ai?.sizeUnit);
    if (m && of.sizeMeasure && m === of.sizeMeasure) {
      if (Math.abs(read! - of.size) > of.size * 0.02) return null;
    } else sizeDiffers = true;
  }
  const label = cleanLabel(ai?.label);
  const extra = { ...(label ? { label } : {}), ...(sizeDiffers ? { sizeDiffers: true } : {}) };
  if (newBrand) return { groupId: of.groupId, line: of.line, productId: null, brandId: null, brand: newBrand, newBrand, size: Math.round(size * 10_000) / 10_000, unit, ...extra };
  const named = via ? (via.brandId ? [{ id: via.brandId, name: via.brand ?? "" }] : []) : brands.filter((b) => brandWords(b.name).some((w) => brandKey.includes(w)));
  // a header naming a brand we don't have: never filed under a brandless row
  if (named.length > 1 || (named.length === 0 && headerUnknown)) return null;
  const brand = named[0] ?? null;
  const rows = packs.filter((k) => k.groupId === of.groupId && (k.brandId ?? null) === (brand?.id ?? null));
  const same = rows.find((k) => Math.abs(k.size - size) < 1e-6);
  if (same) return { packId: same.id };
  return { groupId: of.groupId, line: of.line, productId: rows[0]?.productId ?? null, brandId: brand?.id ?? null, brand: brand?.name ?? null, size: Math.round(size * 10_000) / 10_000, unit, ...(rows[0]?.tradeName ? { named: true } : {}), ...extra };
}

/**
 * Which review rows are ticked by themselves: a saved name or a known line (the maker's name + a size
 * we stock) — one per pack (a dealer lists several colours of one pail; the colour has no price), never
 * one flagged for another measure or with an unclear price.
 */
export function autoTicked(rows: readonly { packId: string | null; how: QuoteMatch["how"]; unitMismatch?: boolean; unclear?: boolean }[]): boolean[] {
  const taken = new Set<string>();
  return rows.map((r) => {
    if (!r.packId || (r.how !== "saved" && r.how !== "trade") || r.unitMismatch || r.unclear || taken.has(r.packId)) return false;
    taken.add(r.packId);
    return true;
  });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** the AI's draft made safe to show: plausible prices only, real dates, validity not before the quote */
export function cleanQuoteDraft(d: SupplierQuoteDraft): SupplierQuoteDraft {
  const day = (s: string | null) => (s && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : null);
  const quote = day(d.quote_date);
  let valid = day(d.valid_until);
  if (valid && quote && valid < quote) valid = null;
  // keep plausible lines, and renumber «lines[i]…» marks to the kept lines (a dropped line's go)
  const kept: number[] = [];
  d.lines.forEach((l, i) => {
    if (kept.length < 200 && l.description.trim() && Number.isFinite(l.price) && l.price > 0 && l.price < 1_000_000) kept.push(i);
  });
  const unclear = d.unclear_fields.slice(0, 50).flatMap((f) => {
    const m = /^lines\[(\d+)\](.*)$/.exec(f);
    if (!m) return [f];
    const at = kept.indexOf(Number(m[1]));
    return at < 0 ? [] : [`lines[${at}]${m[2]}`];
  });
  return { ...d, quote_date: quote, valid_until: valid, lines: kept.map((i) => d.lines[i]), unclear_fields: unclear };
}
