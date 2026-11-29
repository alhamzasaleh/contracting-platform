/**
 * Supplier prices, batch 3 (owner, Nov 2026): a supplier's price quote (PDF / photo) read by AI
 * into a draft, each line matched to one of our packs — by the name this supplier used before
 * (a saved alias), else by brand / name and pack size. Pure: nothing is saved here; the owner
 * reviews every line, and only ticked ones become prices.
 */
import { z } from "zod";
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
      }),
    )
    .describe("Every priced item line, in order"),
  unclear_fields: z.array(z.string()).describe("Fields you could not read confidently, e.g. 'valid_until', 'lines[3].price'"),
});
export type SupplierQuoteDraft = z.infer<typeof supplierQuoteSchema>;

export const aliasKey = (s: string) => nameKey(s).slice(0, 300);

export type PackRef = { id: string; line: string; brand: string | null; size: number; label: string | null };
export type QuoteMatch = { packId: string | null; how: "saved" | "guess" | null; choices: string[] };

const numbersIn = (s: string) =>
  [...s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).matchAll(/(\d+(?:[.,]\d+)?)/g)].map((m) =>
    Number(m[1].replace(",", ".")),
  );

/**
 * One match per quote line: a saved name of this supplier → that pack; else the packs whose
 * brand or line name appears in the line, of a size the line names (or the product's only pack) —
 * a guess only when exactly one pack fits. Brand words shorter than 3 letters never count.
 */
export function matchQuoteLines(lines: readonly { description: string }[], o: { aliases: readonly { alias_key: string; pack_id: string }[]; packs: readonly PackRef[] }): QuoteMatch[] {
  const saved = new Map(o.aliases.map((a) => [a.alias_key, a.pack_id]));
  const known = new Set(o.packs.map((k) => k.id));
  return lines.map((l) => {
    const key = aliasKey(l.description);
    const hit = saved.get(key);
    if (hit && known.has(hit)) return { packId: hit, how: "saved", choices: [hit] };
    const nums = numbersIn(l.description);
    const scored = o.packs
      .map((k) => {
        const brand = k.brand ? nameKey(k.brand) : "";
        const line = nameKey(k.line);
        const byBrand = brand.length >= 3 && key.includes(brand);
        const byLine = line.length >= 3 && (key.includes(line) || line.includes(key));
        return { k, named: byBrand || byLine, both: byBrand && byLine, sized: nums.includes(k.size) };
      })
      .filter((x) => x.named);
    const sized = scored.filter((x) => x.sized);
    const pool = sized.length ? sized : scored;
    const best = pool.some((x) => x.both) ? pool.filter((x) => x.both) : pool;
    const choices = best.map((x) => x.k.id);
    // without a size on the line, only a single-pack product is a safe guess
    const one = best.length === 1 && (best[0].sized || o.packs.filter((k) => k.line === best[0].k.line && k.brand === best[0].k.brand).length === 1);
    return { packId: one ? best[0].k.id : null, how: one ? "guess" : null, choices };
  });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** the AI's draft made safe to show: plausible prices only, real dates, validity not before the quote */
export function cleanQuoteDraft(d: SupplierQuoteDraft): SupplierQuoteDraft {
  const day = (s: string | null) => (s && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : null);
  const quote = day(d.quote_date);
  let valid = day(d.valid_until);
  if (valid && quote && valid < quote) valid = null;
  return {
    ...d,
    quote_date: quote,
    valid_until: valid,
    lines: d.lines.filter((l) => l.description.trim() && Number.isFinite(l.price) && l.price > 0 && l.price < 1_000_000).slice(0, 200),
    unclear_fields: d.unclear_fields.slice(0, 50),
  };
}
