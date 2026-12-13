/**
 * A subcontractor's quote (PDF / photo) read by AI into item lines with their cost (owner, Dec
 * 2026: «the subcontractor sends me his quote — make it ours with our name and send it»). Pure:
 * the wire schema (no nullable fields — the API's limits, see ai-schema-limits.test), its
 * cleaning, and matching to the service's saved items. A draft for review only.
 */
import { z } from "zod";
import { ITEM_UNITS, type ItemLine, type ItemUnit } from "@/lib/items";
import { SUB_TERM_WHEN, type SubTermWhen } from "@/lib/items/subcontractor";

export const itemsQuoteWire = z.object({
  is_quote: z.boolean().describe("false when the document is not a price quote / invoice listing items"),
  supplier_name: z.string().describe("the company that issued the document, as printed; empty if not printed"),
  supplier_vat: z.string().describe("the ISSUER's VAT number (15 digits, starts and ends with 3), never the customer's; empty if not printed"),
  supplier_cr: z.string().describe("the ISSUER's commercial registration / unified number (10 digits), never the customer's; empty if not printed"),
  payment_terms: z
    .array(z.object({ percent: z.number().describe("the share of the total, 0–100"), when: z.enum(SUB_TERM_WHEN).describe("signing = advance / on order; supply = on delivery of the devices; install = after installation; programming = after programming / commissioning; handover = on completion / handover; other = anything else") }))
    .describe("the payment terms printed on the quote, in order; empty when none are printed"),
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
        material: z.boolean().describe("true when the line is a building / finishing material (gypsum board, paint, screws, tiles…) rather than a device, cable or installation work"),
      }),
    )
    .describe("every priced line, in order; never a total or a note"),
});
export type ItemsQuoteWire = z.infer<typeof itemsQuoteWire>;
/** what the issuer says about himself and his terms (added Dec 2026 — older readings have none) */
type IssuerKeys = "supplier_vat" | "supplier_cr" | "payment_terms";

/** `material`: a building material in a devices quote (gypsum, paint…) — never ticked by itself as a service item */
export type ReadItem = ItemLine & { unclear: boolean; material?: boolean };
export type ItemsQuoteDraft = {
  supplierName: string | null;
  date: string | null;
  /** the printed prices included VAT */
  vatIncluded: boolean;
  /** the subcontractor charges VAT on these prices (included, or added below them) */
  chargesVat: boolean;
  /** Σ lines ≠ the printed subtotal (± 1 SAR) */
  totalsDiffer: boolean;
  printedSubtotal: number | null;
  lines: ReadItem[];
  /** the issuer's numbers as read (checked against ours by `cleanSubDetails`) */
  supplierVat: string;
  supplierCr: string;
  /** his printed payment terms (placed on the order's stages by `termsFromRead`) */
  paymentTerms: { percent: number; when: SubTermWhen }[];
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const pos = (x: number) => (Number.isFinite(x) && x >= 0 ? x : null);

/**
 * The reading → lines with a cost BEFORE VAT (always — `service_items.cost` and `priceItems`
 * count on it); implausible numbers dropped or flagged. `chargesVat` says the subcontractor adds
 * VAT: prices said to include it, or a VAT amount (or total above the subtotal) with the lines
 * adding up to the subtotal. «Unknown» lines adding up to the TOTAL are read as including it —
 * never VAT added on a price that already holds it (owner, Dec 2026: 5,550 + 832.50 was read
 * as a 5,550 cost with no word of his VAT).
 */
export function cleanItemsQuote(w: Omit<ItemsQuoteWire, IssuerKeys> & Partial<Pick<ItemsQuoteWire, IssuerKeys>>, vatPercent = 15): ItemsQuoteDraft | null {
  if (!w.is_quote) return null;
  const raw: { name: string; model: string; brand: string; unit: string; qty: number; price: number; unclear: boolean; material: boolean }[] = [];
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
    raw.push({ name, model: l.model, brand: l.brand, unit: l.unit, qty, price, unclear, material: !!l.material });
  }
  const rawSum = r2(raw.reduce((s, l) => s + l.qty * l.price, 0));
  const printed = w.subtotal >= 0 ? w.subtotal : w.total >= 0 && w.vat_amount >= 0 ? r2(w.total - w.vat_amount) : null;
  const vatShown = w.vat_amount > 0 || (w.subtotal > 0 && w.total > w.subtotal + 0.5);
  const near = (x: number | null) => x != null && x >= 0 && Math.abs(rawSum - x) <= 1;
  const vatIncluded = w.prices_include_vat === "yes" || (w.prices_include_vat === "unknown" && vatShown && near(w.total) && !near(printed));
  const chargesVat = vatIncluded || (vatShown && w.prices_include_vat !== "yes" && near(printed));
  const lines: ReadItem[] = raw.map((l) => ({
    itemId: null,
    name: l.name,
    model: l.model.trim().slice(0, 80) || null,
    brand: l.brand.trim().slice(0, 80) || null,
    unit: (ITEM_UNITS as readonly string[]).includes(l.unit) ? (l.unit as ItemUnit) : "pcs",
    qty: l.qty,
    // 4 places: his VAT added back (`itemsVatRates`) gives his printed price again, to the halala
    cost: vatIncluded ? r4(l.price / (1 + vatPercent / 100)) : r2(l.price),
    subVat: chargesVat,
    unclear: l.unclear,
    ...(l.material ? { material: true } : {}),
  }));
  const netSum = r2(lines.reduce((s, l) => s + l.qty * l.cost, 0));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w.quote_date) ? w.quote_date : null;
  return {
    supplierName: w.supplier_name.trim().slice(0, 160) || null,
    date,
    vatIncluded,
    chargesVat,
    totalsDiffer: printed != null && Math.abs(printed - netSum) > 1,
    printedSubtotal: printed,
    lines,
    supplierVat: w.supplier_vat ?? "",
    supplierCr: w.supplier_cr ?? "",
    paymentTerms: (w.payment_terms ?? []).filter((t) => Number.isFinite(t.percent) && t.percent > 0 && t.percent <= 100).slice(0, 12),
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

export type CatalogueItem = {
  id: string; name: string; model: string | null; brand: string | null; unit: ItemUnit; cost: number; subVat?: boolean; active?: boolean;
  /** whose quote the cost came from and the day it was read (none = typed by hand) */
  costFrom?: string | null; costOn?: string | null;
};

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
    // by name only an item without another model (another maker's item of that name is not this one)
    const n = itemKey(l.name);
    return n ? one(live.filter((i) => itemKey(i.name) === n && !(m.length >= 3 && itemKey(i.model).length >= 3))) : null;
  });
}

