/**
 * A subcontractor's quote (PDF / photo) read by AI into item lines with their cost (owner, Dec
 * 2026: «the subcontractor sends me his quote — make it ours with our name and send it»). Pure:
 * the wire schema (no nullable fields — the API's limits, see ai-schema-limits.test), its
 * cleaning, and matching to the service's saved items. A draft for review only.
 */
import { z } from "zod";
import { ITEM_UNITS, type ItemLine, type ItemUnit } from "@/lib/items";

export const itemsQuoteWire = z.object({
  is_quote: z.boolean().describe("false when the document is not a price quote / invoice listing items"),
  supplier_name: z.string().describe("the company that issued the document, as printed; empty if not printed"),
  quote_date: z.string().describe("YYYY-MM-DD, empty if not printed"),
  prices_include_vat: z.enum(["yes", "no", "unknown"]).describe("do the unit prices already include VAT?"),
  subtotal: z.number().describe("total before VAT as printed; -1 if not printed"),
  vat_amount: z.number().describe("VAT amount as printed; -1 if not printed"),
  total: z.number().describe("grand total as printed; -1 if not printed"),
  lines: z
    .array(
      z.object({
        name: z.string().describe("the item's description, in clear Arabic (keep technical words such as IP, PoE, 4MP, TB)"),
        model: z.string().describe("the maker's model / part number for THIS item; empty if none"),
        brand: z.string().describe("the maker (Hikvision, Dahua, WD…) when printed or certain from the model; empty otherwise"),
        unit: z.enum(ITEM_UNITS).describe("pcs = piece / device, m = metre, m2, set = a set / kit, lump = work priced as one amount (installation, programming)"),
        qty: z.number().describe("quantity; -1 if unreadable"),
        unit_price: z.number().describe("price per unit as printed; -1 if unreadable"),
        amount: z.number().describe("line amount as printed; -1 if unreadable"),
        unclear: z.boolean().describe("true when any value of this line was hard to read or uncertain"),
      }),
    )
    .describe("every priced line, in order; never a total or a note"),
});
export type ItemsQuoteWire = z.infer<typeof itemsQuoteWire>;

export type ReadItem = ItemLine & { unclear: boolean };
export type ItemsQuoteDraft = {
  supplierName: string | null;
  date: string | null;
  /** the printed prices included VAT (taken out at the company's VAT %) */
  vatIncluded: boolean;
  /** the subcontractor's VAT is kept in the cost (the company can't claim it back) */
  vatInCost: boolean;
  /** Σ lines ≠ the printed subtotal (± 1 SAR) */
  totalsDiffer: boolean;
  printedSubtotal: number | null;
  lines: ReadItem[];
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const pos = (x: number) => (Number.isFinite(x) && x >= 0 ? x : null);

/** the reading → lines with a cost before VAT; implausible numbers dropped or flagged */
/**
 * `stripVat`: take VAT out of prices that include it only when it is added back elsewhere —
 * the company claims it (VAT number) or pricing adds it as our cost (`costVatFor`); otherwise
 * the VAT we pay him IS our cost and stays in it.
 */
export function cleanItemsQuote(w: ItemsQuoteWire, vatPercent = 15, stripVat = true): ItemsQuoteDraft | null {
  if (!w.is_quote) return null;
  const vatIncluded = w.prices_include_vat === "yes";
  // VAT printed on the document (an amount, or total above the subtotal)
  const vatCharged = w.vat_amount > 0 || (w.subtotal > 0 && w.total > w.subtotal + 0.5);
  const addVat = !stripVat && vatCharged;
  let netSum = 0;
  const lines: ReadItem[] = [];
  for (const l of w.lines) {
    const name = l.name.trim().slice(0, 200);
    if (name.length < 2) continue;
    let qty = pos(l.qty);
    let price = pos(l.unit_price);
    const amount = pos(l.amount);
    let unclear = l.unclear;
    if ((qty == null || qty === 0) && amount != null && price) qty = r2(amount / price);
    if (price == null && amount != null && qty) price = r2(amount / qty);
    if (qty == null || !(qty > 0) || qty > 100000) {
      qty = 1;
      unclear = true;
    }
    if (price == null || price > 10_000_000) {
      price = 0;
      unclear = true;
    }
    // the printed amount disagrees with quantity × price
    if (amount != null && Math.abs(amount - qty * price) > 0.5) unclear = true;
    // prices before VAT with VAT added below the total: when nobody adds it back, the VAT we
    // pay him is our cost (owner, Dec 2026: 5,550 + 832.50 was read as a 5,550 cost)
    const cost = vatIncluded && stripVat ? r2(price / (1 + vatPercent / 100)) : !vatIncluded && addVat ? r4(price * (1 + vatPercent / 100)) : r2(price);
    netSum += qty * (vatIncluded && stripVat ? cost : price);
    lines.push({
      itemId: null,
      name,
      model: l.model.trim().slice(0, 80) || null,
      brand: l.brand.trim().slice(0, 80) || null,
      unit: (ITEM_UNITS as readonly string[]).includes(l.unit) ? (l.unit as ItemUnit) : "pcs",
      qty,
      cost,
      unclear,
    });
  }
  const sum = r2(netSum);
  const printed = w.subtotal >= 0 ? w.subtotal : w.total >= 0 && w.vat_amount >= 0 ? r2(w.total - w.vat_amount) : null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w.quote_date) ? w.quote_date : null;
  return {
    supplierName: w.supplier_name.trim().slice(0, 160) || null,
    date,
    vatIncluded,
    vatInCost: !stripVat && (vatIncluded || vatCharged),
    totalsDiffer: printed != null && !vatIncluded && Math.abs(printed - sum) > 1,
    printedSubtotal: printed,
    lines,
  };
}

/** letters / digits only, lower case, Arabic forms folded — for matching names and models */
export function itemKey(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export type CatalogueItem = { id: string; name: string; model: string | null; brand: string | null; unit: ItemUnit; cost: number; active?: boolean };

/**
 * Which saved item each read line is: the same model, else the same name; one candidate only
 * (two saved items with that model / name → none). The cost stays the document's (this job's price).
 */
export function matchItems<T extends { name: string; model: string | null }>(lines: T[], items: CatalogueItem[]): (string | null)[] {
  const live = items.filter((i) => i.active !== false);
  const one = (xs: CatalogueItem[]) => (xs.length === 1 ? xs[0].id : null);
  return lines.map((l) => {
    const m = itemKey(l.model);
    if (m.length >= 3) {
      const byModel = live.filter((i) => itemKey(i.model) === m);
      if (byModel.length) return one(byModel);
    }
    const n = itemKey(l.name);
    return n ? one(live.filter((i) => itemKey(i.name) === n)) : null;
  });
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;
