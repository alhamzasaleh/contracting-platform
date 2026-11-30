/**
 * Supplier prices, batch 3 (owner, Nov 2026): a supplier's price quote (PDF / photo) read by AI
 * into a draft, each line matched to one of our packs — by the name this supplier used before
 * (a saved alias), else by brand / name and pack size. Pure: nothing is saved here; the owner
 * reviews every line, and only ticked ones become prices.
 */
import { z } from "zod";
import { lineUnitKind, packsForUnit } from "@/lib/catalogue/price-analysis";
import { nameKey } from "@/lib/purchases";

export const supplierQuoteSchema = z.object({
  supplier_name: z.string().nullable().describe("Supplier name as printed"),
  supplier_vat: z.string().nullable().describe("Supplier VAT number (15 digits starting and ending with 3), digits only"),
  quote_date: z.string().nullable().describe("Quote date as YYYY-MM-DD (Gregorian)"),
  valid_until: z.string().nullable().describe("Last day the prices hold, YYYY-MM-DD, when printed (or computed from «valid for N days»)"),
  prices_include_vat: z.boolean().nullable().describe("true when the line prices already include VAT, false when VAT is added on top, null when not stated"),
  lines: z
    .array(
      z.object({
        description: z.string().describe("Item name exactly as printed, with brand, size and colour"),
        unit: z.string().nullable().describe("Unit as printed: pail, bag, box, piece, sheet, roll…"),
        price: z.number().describe("Price of one unit as printed"),
        catalogue_ref: z
          .number()
          .int()
          .nullable()
          .optional()
          .describe("Index [i] of the contractor's catalogue item this line is (same product, type, thickness / gauge, and brand when one is given); null when none clearly is"),
        catalogue_confidence: z.enum(["high", "medium", "low"]).nullable().optional().describe("How sure the catalogue_ref is; null when catalogue_ref is null"),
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
  /** the product line's unit (bar, sheet, L, kg, box…): a piece price fits a bar / a sheet */
  unit?: string | null;
  specs?: { thickness_mm?: number | null; gauge_mm?: number | null; board_type?: string | null } | null;
};
/** perMeasure = the line is priced per litre / kg / m / m² — never a pack price; ai = suggested by the AI (owner confirms) */
export type QuoteMatch = { packId: string | null; how: "saved" | "guess" | "ai" | null; choices: string[]; perMeasure?: boolean; confidence?: "high" | "medium" };
/** the AI's suggestion for a line: an index into the list sent to it (`catalogueForAi`), and how sure it is */
export type AiSuggestion = { ref: number | null; confidence: "high" | "medium" | "low" | null };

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
      return [`[${i}] ${k.line}`, k.brand, k.label ?? `${k.size}${k.unit ? ` ${k.unit}` : ""}`, k.unit && `sold per ${k.unit}`, spec.length ? spec.join(", ") : null].filter(Boolean).join(" — ");
    })
    .join("\n");
}

/** words that appear in many brand names and never name one alone («دهانات الجزيرة», «National Paints») */
const GENERIC_BRAND_WORDS = new Set(["دهانات", "دهان", "شركه", "شركة", "مصنع", "مؤسسه", "مصانع", "الوطنيه", "paints", "paint", "company", "factory", "co", "group", "trading", "industries"].map(nameKey));
/** the words that name a brand, each read alone (Arabic or English) */
export const brandWords = (brand: string | null) => (brand ? brand.split(/\s+/).map(nameKey).filter((w) => w.length >= 3 && !GENERIC_BRAND_WORDS.has(w)) : []);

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
  o: { aliases: readonly { alias_key: string; pack_id: string }[]; packs: readonly PackRef[] },
): QuoteMatch[] {
  const saved = new Map(o.aliases.map((a) => [a.alias_key, a.pack_id]));
  return lines.map((l) => {
    const kind = lineUnitKind(l.unit ?? undefined);
    if (kind === null) return { packId: null, how: null, choices: [], perMeasure: true };
    const packs = packsForUnit(l.unit ?? undefined, o.packs);
    const key = aliasKey(l.description);
    const hit = saved.get(key);
    if (hit && packs.some((k) => k.id === hit)) return { packId: hit, how: "saved", choices: [hit] };
    const nums = numbersIn(l.description);
    const scored = packs.map((k) => {
      // a brand written «كناوف Knauf» is found by either word alone
      const line = nameKey(k.line);
      const byBrand = brandWords(k.brand).some((w) => key.includes(w));
      const byLine = line.length >= 3 && key.includes(line);
      return { k, byBrand, byLine, sized: nums.includes(k.size) };
    });
    const named = scored.filter((x) => x.byBrand || x.byLine);
    const both = named.filter((x) => x.byBrand && x.byLine);
    const shown = (both.length ? both : named).filter((x, _, all) => !all.some((y) => y.sized) || x.sized);
    // a guess: our line's name + its brand (a brandless line: the name alone)
    const sure = scored.filter((x) => x.byLine && (x.byBrand || !x.k.brand));
    const sized = sure.filter((x) => x.sized);
    const onlyPack = (x: (typeof sure)[number]) => o.packs.filter((k) => k.line === x.k.line && k.brand === x.k.brand).length === 1;
    const pick = sized.length === 1 ? sized[0] : sized.length === 0 && sure.length === 1 && onlyPack(sure[0]) ? sure[0] : null;
    const choices = shown.map((x) => x.k.id);
    // the AI's suggestion: an index into our list, a pack this unit can be the price of; offered for the owner to confirm
    const ref = l.ai?.ref;
    const aiPack = ref != null && Number.isInteger(ref) && ref >= 0 && ref < o.packs.length ? o.packs[ref] : null;
    if (aiPack && packs.some((k) => k.id === aiPack.id)) {
      const all = choices.includes(aiPack.id) ? choices : [aiPack.id, ...choices];
      // checked in code, not only asked: a line naming another of our brands than the AI's pick is only a choice
      const own = brandWords(aiPack.brand);
      const named = o.packs.some((k) => k.brand !== aiPack.brand && brandWords(k.brand).some((w) => key.includes(w)));
      const otherBrand = named && !own.some((w) => key.includes(w));
      const conf = l.ai?.confidence;
      if (!otherBrand && (conf === "high" || conf === "medium")) return { packId: aiPack.id, how: "ai", choices: all, confidence: conf };
      return { packId: pick?.k.id ?? null, how: pick ? "guess" : null, choices: all };
    }
    return { packId: pick?.k.id ?? null, how: pick ? "guess" : null, choices };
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
