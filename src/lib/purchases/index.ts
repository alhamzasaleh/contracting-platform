/**
 * Purchases (Phase 6) — pure helpers: invoice draft schema (what the AI
 * returns), totals, review flags and estimated-vs-actual cost status.
 */
import { z } from "zod";
import { projectLabel } from "@/lib/project-label";
import { choiceOrNull, refOrNull, textOrNull, wireChoice, wireRef, wireText, wireSize, wireYesNo, yesNoOrNull } from "@/lib/ai-wire";
import { projectHref } from "@/lib/finance";

const r2 = (x: number) => Math.round(x * 100) / 100;

/** What the AI extracts from an invoice photo. Every field is a draft for review. */
export const invoiceDraftSchema = z.object({
  supplier_name: z.string().nullable().describe("Seller / supplier name as printed"),
  supplier_vat: z.string().nullable().describe("Seller VAT number (15 digits starting and ending with 3), digits only"),
  supplier_cr: z.string().nullable().optional().describe("The SELLER's (never the buyer's) unified number / commercial registration (الرقم الموحد / السجل التجاري / C.R. No.), 10 digits, digits only — never the VAT number"),
  supplier_address: z.string().nullable().optional().describe("The SELLER's address as printed (building, street, district, city), one line — never the buyer's; null when not printed"),
  supplier_city: z.string().nullable().optional().describe("The SELLER's city as printed"),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable().describe("Invoice date as YYYY-MM-DD (Gregorian)"),
  lines: z
    .array(
      z.object({
        description: z.string(),
        quantity: z.number(),
        unit: z.string().nullable().describe("Unit as printed, e.g. pcs, box, bag, pail, m"),
        unit_price: z.number().describe("Price per unit as printed on the line (before VAT when the invoice prints both)"),
        amount: z.number().describe("The line's amount AFTER its discount and before VAT (the «بعد الخصم» / After Dis column when there is one), else the line total as printed"),
        discount: z.number().nullable().optional().describe("The line's discount amount as a positive number, when printed; null otherwise"),
        stock_ref: z.number().int().nullable().optional().describe("Index i of the contractor's stock item [S i] this line is, or null"),
        catalogue_ref: z.number().int().nullable().optional().describe("When no stock item fits: index i of the catalogue product [P i] this line is, or null"),
        match_confidence: z.enum(["high", "medium", "low"]).nullable().optional().describe("How sure stock_ref / catalogue_ref is; null when both are null"),
        specs: z.object({ gauge_mm: z.number().optional(), width_mm: z.number().optional(), thickness_mm: z.number().optional() }).nullable().optional().describe("The steel gauge / web width / board thickness the line names (mm); null when it names none"),
      }),
    )
    .describe("Every item line on the invoice, in order"),
  subtotal: z.number().nullable().describe("Total before VAT"),
  vat: z.number().nullable().describe("VAT amount"),
  total: z.number().nullable().describe("Total including VAT"),
  invoice_discount: z.number().nullable().optional().describe("A discount on the whole invoice that is NOT already taken off the lines' amounts, as a positive number; null when there is none or the discount is per line"),
  document_brand: z.string().nullable().optional().describe("The maker whose products the whole invoice is (its logo, footer or website, e.g. «دهانات الجزيرة» / jazeerapaints.com) — never the store's own name; null when the invoice doesn't name one"),
  prices_include_vat: z.boolean().nullable().optional().describe("true when the line prices / amounts printed already include VAT (e.g. «السعر شامل الضريبة», or the lines add up to the total with VAT); false when they are before VAT; null when unsure"),
  payment_status: z
    .enum(["paid", "credit", "unknown"])
    .nullable()
    .optional()
    .describe("paid = the invoice shows it was paid: «مدفوع» / «نقدي» / cash sale / paid by card «شبكة» «مدى» / a payment method printed with the amount paid (e.g. «طرق الدفع: BANK_TRANSFER 4809.76», change due 0) / remaining 0; credit = «آجل» / on account / balance still due; unknown when the invoice doesn't say — a payment TERM («شروط الدفع: تحويل») alone is not a payment"),
  payment_method: z.enum(["cash", "card", "transfer"]).nullable().optional().describe("How it was paid when paid: cash «نقدي», card «شبكة» / «مدى» / POS, transfer «تحويل»; null when not printed"),
  unclear_fields: z.array(z.string()).describe("Names of fields you could not read confidently, e.g. 'invoice_date', 'lines[2].quantity'"),
});
export type InvoiceDraft = z.infer<typeof invoiceDraftSchema>;

/**
 * The same, as SENT to the AI (src/lib/ai-wire.ts): no null where a plain value says "none",
 * so the schema stays under the API's limit of 16 nullable parameters. `invoiceFromWire()` gives
 * back the draft above.
 */
export const invoiceDraftWire = z.object({
  supplier_name: wireText("Seller / supplier name as printed"),
  supplier_vat: wireText("Seller VAT number (15 digits starting and ending with 3), digits only"),
  supplier_cr: wireText("The SELLER's (never the buyer's) unified number / commercial registration (الرقم الموحد / السجل التجاري / C.R. No.), 10 digits, digits only — never the VAT number"),
  supplier_address: wireText("The SELLER's address as printed (building, street, district, city), one line — never the buyer's"),
  supplier_city: wireText("The SELLER's city as printed"),
  invoice_number: wireText("Invoice number as printed"),
  invoice_date: wireText("Invoice date as YYYY-MM-DD (Gregorian)"),
  lines: z
    .array(
      z.object({
        description: z.string(),
        quantity: z.number(),
        unit: wireText("Unit as printed, e.g. pcs, box, bag, pail, m"),
        unit_price: z.number().describe("Price per unit as printed on the line (before VAT when the invoice prints both)"),
        amount: z.number().describe("The line's amount AFTER its discount and before VAT (the «بعد الخصم» / After Dis column when there is one), else the line total as printed"),
        discount: z.number().nullable().describe("The line's discount amount as a positive number, when printed; null otherwise"),
        stock_ref: wireRef("Index i of the contractor's stock item [S i] this line is"),
        catalogue_ref: wireRef("When no stock item fits: index i of the catalogue product [P i] this line is"),
        match_confidence: wireChoice(["high", "medium", "low"] as const, "How sure stock_ref / catalogue_ref is (none when both are -1)"),
        gauge_mm: wireSize("Metal profiles only (C channel, omega, stud, runner / track, angles): the steel thickness the line names in mm («0.50», «0.6», «06» = 0.6)"),
        width_mm: wireSize("Studs and runners / tracks only: the profile's web width in mm («STUD 75», «7.5 سم» = 75)"),
        thickness_mm: wireSize("Gypsum boards only: the board thickness in mm («12.5mm», «15 مم»)"),
      }),
    )
    .describe("Every item line on the invoice, in order"),
  subtotal: z.number().nullable().describe("Total before VAT; null when not printed"),
  vat: z.number().nullable().describe("VAT amount; null when not printed"),
  total: z.number().nullable().describe("Total including VAT; null when not printed"),
  invoice_discount: z.number().nullable().describe("A discount on the whole invoice that is NOT already taken off the lines' amounts, as a positive number; null when there is none or the discount is per line"),
  document_brand: wireText("The maker whose products the whole invoice is (its logo, footer or website, e.g. «دهانات الجزيرة» / jazeerapaints.com) — never the store's own name; empty when the invoice doesn't name one"),
  prices_include_vat: wireYesNo("yes when the line prices / amounts printed already include VAT (e.g. «السعر شامل الضريبة», or the lines add up to the total with VAT); no when they are before VAT; unknown when unsure"),
  payment_status: z
    .enum(["paid", "credit", "unknown"])
    .describe("paid = the invoice shows it was paid: «مدفوع» / «نقدي» / cash sale / paid by card «شبكة» «مدى» / a payment method printed with the amount paid (e.g. «طرق الدفع: BANK_TRANSFER 4809.76», change due 0) / remaining 0; credit = «آجل» / on account / balance still due; unknown when the invoice doesn't say — a payment TERM («شروط الدفع: تحويل») alone is not a payment"),
  payment_method: wireChoice(["cash", "card", "transfer"] as const, "How it was paid when paid: cash «نقدي», card «شبكة» / «مدى» / POS, transfer «تحويل»"),
  unclear_fields: z.array(z.string()).describe("Names of fields you could not read confidently, e.g. 'invoice_date', 'lines[2].quantity'"),
});

/** the specs a line names (0 = none named), plausible values only; null when none */
function readSpecs(l: { gauge_mm: number; width_mm: number; thickness_mm: number }) {
  const ok = (n: number, lo: number, hi: number) => (Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 100) / 100 : undefined);
  const out = { gauge_mm: ok(l.gauge_mm, 0.2, 3), width_mm: ok(l.width_mm, 10, 300), thickness_mm: ok(l.thickness_mm, 5, 30) };
  const kept = Object.fromEntries(Object.entries(out).filter(([, v]) => v != null)) as { gauge_mm?: number; width_mm?: number; thickness_mm?: number };
  return Object.keys(kept).length ? kept : null;
}

/** the AI's answer (wire) → the draft the app works with (null = none) */
export function invoiceFromWire(w: z.infer<typeof invoiceDraftWire>): InvoiceDraft {
  return {
    supplier_name: textOrNull(w.supplier_name),
    supplier_vat: textOrNull(w.supplier_vat),
    supplier_cr: textOrNull(w.supplier_cr),
    supplier_address: textOrNull(w.supplier_address),
    supplier_city: textOrNull(w.supplier_city),
    invoice_number: textOrNull(w.invoice_number),
    invoice_date: textOrNull(w.invoice_date),
    lines: w.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unit: textOrNull(l.unit),
      unit_price: l.unit_price,
      amount: l.amount,
      discount: l.discount,
      stock_ref: refOrNull(l.stock_ref),
      catalogue_ref: refOrNull(l.catalogue_ref),
      match_confidence: choiceOrNull(l.match_confidence),
      specs: readSpecs(l),
    })),
    subtotal: w.subtotal,
    vat: w.vat,
    total: w.total,
    invoice_discount: w.invoice_discount,
    document_brand: textOrNull(w.document_brand),
    prices_include_vat: yesNoOrNull(w.prices_include_vat),
    payment_status: w.payment_status,
    payment_method: choiceOrNull(w.payment_method),
    unclear_fields: w.unclear_fields,
  };
}

export type DraftLine = { kind: "material" | "expense"; quantity: number; unit_price: number };

export const lineAmount = (quantity: number, unitPrice: number) => r2(quantity * unitPrice);

/** Subtotal, VAT and total from the lines and the VAT entered on the invoice. */
export function purchaseTotals(lines: DraftLine[], vat: number) {
  const subtotal = r2(lines.reduce((s, l) => s + lineAmount(l.quantity, l.unit_price), 0));
  return { subtotal, vat: r2(vat), total: r2(subtotal + vat) };
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;

/** the halalas lost to 4-decimal unit prices go to the last line that can take them exactly */
function balanceLines(lines: InvoiceDraft["lines"], target: number) {
  const diff = r2(target - lines.reduce((s, l) => s + r2(l.quantity * l.unit_price), 0));
  if (Math.abs(diff) < 0.01) return;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!(l.quantity > 0)) continue;
    const want = r2(r2(l.quantity * l.unit_price) + diff);
    const p = r4(want / l.quantity);
    if (p >= 0 && Math.abs(r2(l.quantity * p) - want) < 0.001) {
      lines[i] = { ...l, unit_price: p, amount: want };
      return;
    }
  }
}

/**
 * What was really charged per line, before VAT (owner, Dec 2026: the unit price before the line's
 * discount was kept, and VAT-inclusive line prices got VAT added again).
 * 1. Each line's amount decides its unit price: amount ÷ quantity (an amount read before the
 *    line's discount with its discount → amount − discount; a charge with no quantity → one).
 * 2. The lines are brought to what the invoice charged before VAT (total − VAT, else the subtotal,
 *    else lines − VAT) only with evidence: prices including VAT (said, or lines = before VAT + VAT),
 *    or a discount on the whole invoice that was read and accounts for the difference — never when
 *    the lines already match the subtotal read, never up, never below half. A missed or doubled
 *    line, or a misread total, leaves the lines as read and the flag says so.
 * 3. Prices said to include VAT with no VAT read, from a VAT-registered supplier: VAT = 15 % inside.
 */
export function normalizeInvoice(d: InvoiceDraft): { draft: InvoiceDraft; note: "linesDiscount" | "linesInclVat" | "linesScaled" | null } {
  let discounted = false;
  let changed = false;
  const lines = d.lines.map((l) => {
    if (!(l.quantity > 0)) {
      if (l.quantity === 0 && l.amount > 0) {
        changed = true;
        return { ...l, quantity: 1, unit_price: r4(l.amount) };
      }
      return l;
    }
    const gross = r2(l.quantity * l.unit_price);
    let amount = l.amount;
    if (l.discount && l.discount > 0 && l.discount < gross && Math.abs(amount - gross) <= 0.01) amount = r2(gross - l.discount);
    if (amount > 0 && Math.abs(amount - gross) > 0.01) {
      if (amount < gross) discounted = true;
      changed = true;
      return { ...l, amount, unit_price: r4(amount / l.quantity) };
    }
    return l;
  });
  const amountOf = (l: InvoiceDraft["lines"][number]) => (Number.isFinite(l.amount) && l.amount > 0 ? l.amount : r2(l.quantity * l.unit_price));
  const printed = r2(lines.reduce((s, l) => s + amountOf(l), 0));
  if (changed) balanceLines(lines, printed);
  const tol = Math.max(0.05, printed * 0.002);
  let vat = d.vat;
  let target: number | null = null;
  if (d.total != null && vat != null && d.total > vat) target = r2(d.total - vat);
  else if (d.subtotal != null && d.subtotal > 0) target = d.subtotal;
  else if (d.prices_include_vat && vat != null && printed > vat) target = r2(printed - vat);
  else if (d.prices_include_vat && vat == null && d.supplier_vat) {
    const gross = d.total ?? printed;
    target = r2(gross / 1.15);
    vat = r2(gross - target);
  }
  const f = target != null && printed > 0 ? target / printed : 1;
  const matchesSubtotal = d.subtotal != null && Math.abs(printed - d.subtotal) <= tol;
  const inclVat = !!d.prices_include_vat || ((vat ?? 0) > 0 && target != null && Math.abs(printed - (target + (vat ?? 0))) <= tol);
  const wholeDiscount = !!d.invoice_discount && d.invoice_discount > 0 && target != null && Math.abs(printed - d.invoice_discount - target) <= tol;
  if (target == null || Math.abs(printed - target) <= 0.05 || f > 1 || f < 0.5 || (matchesSubtotal && !wholeDiscount) || !(inclVat || wholeDiscount)) {
    if (!changed) return { draft: d, note: null };
    const fits = target != null && Math.abs(printed - target) <= 0.05;
    return { draft: { ...d, lines, ...(fits ? { subtotal: target } : {}) }, note: discounted ? "linesDiscount" : null };
  }
  const scaled = lines.map((l) => {
    const amount = r2(amountOf(l) * f);
    return { ...l, amount, unit_price: l.quantity > 0 ? r4(amount / l.quantity) : r4(l.unit_price * f) };
  });
  balanceLines(scaled, target);
  return { draft: { ...d, lines: scaled, subtotal: target, vat }, note: inclVat && !wholeDiscount ? "linesInclVat" : "linesScaled" };
}

/** Whether the invoice says it was paid, and from where (cash → the box, card / transfer → the bank). */
export function invoicePayment(d: Pick<InvoiceDraft, "payment_status" | "payment_method">): { paid: true; from: "cash" | "bank" | null } | { paid: false } | null {
  if (d.payment_status === "credit") return { paid: false };
  if (d.payment_status !== "paid") return null;
  return { paid: true, from: d.payment_method === "cash" ? "cash" : d.payment_method ? "bank" : null };
}

export type InvoiceFlag = "linesDiscount" | "linesInclVat" | "linesScaled" | "linesVsSubtotal" | "totalMismatch" | "vatNot15" | "supplierVatInvalid" | "noLines" | "dateMissing";

/** Things to double-check before saving (shown next to the AI draft). */
export function invoiceFlags(d: InvoiceDraft): InvoiceFlag[] {
  const flags: InvoiceFlag[] = [];
  const linesSum = r2(d.lines.reduce((s, l) => s + (l.amount || 0), 0));
  if (!d.lines.length) flags.push("noLines");
  if (d.subtotal != null && d.lines.length && Math.abs(linesSum - d.subtotal) > 0.05) flags.push("linesVsSubtotal");
  if (d.subtotal != null && d.vat != null && d.total != null && Math.abs(d.subtotal + d.vat - d.total) > 0.05) flags.push("totalMismatch");
  if (d.subtotal && d.vat && Math.abs(d.vat - d.subtotal * 0.15) > Math.max(0.5, d.subtotal * 0.002)) flags.push("vatNot15");
  if (d.supplier_vat && !/^3\d{13}3$/.test(d.supplier_vat.replace(/\D/g, ""))) flags.push("supplierVatInvalid");
  if (!d.invoice_date || !/^\d{4}-\d{2}-\d{2}$/.test(d.invoice_date)) flags.push("dateMissing");
  return flags;
}

/** Estimated vs actual (§3.10): over budget above 100 %, watch from 90 %. */
export function costStatus(estimated: number | null, actual: number): { ratio: number | null; level: "none" | "ok" | "watch" | "over" } {
  if (estimated == null || estimated <= 0) return { ratio: null, level: actual > 0 ? "none" : "none" };
  const ratio = actual / estimated;
  return { ratio, level: ratio > 1 ? "over" : ratio >= 0.9 ? "watch" : "ok" };
}

/** Balance and value per location from signed movements. */
export function stockBalances<M extends { item_id: string; contract_id: string | null; quantity: number; unit_cost: number }>(moves: M[]) {
  const map = new Map<string, { item_id: string; contract_id: string | null; quantity: number; value: number }>();
  for (const m of moves) {
    const key = `${m.item_id}|${m.contract_id ?? ""}`;
    const b = map.get(key) ?? { item_id: m.item_id, contract_id: m.contract_id, quantity: 0, value: 0 };
    b.quantity += m.quantity;
    b.value += m.quantity * m.unit_cost;
    map.set(key, b);
  }
  return [...map.values()].map((b) => ({ ...b, quantity: Math.round(b.quantity * 1000) / 1000, value: r2(b.value) })).filter((b) => Math.abs(b.quantity) > 0.0005);
}

/** A quote purchase-list item (see PurchaseItem in @/lib/quotes). */
type ListItem = { label: string; brand: string | null; colour: string | null; packs: { size: number; count: number }[]; qty: number; unit: string; cost: number; productId?: string | null };
export type ListLine = {
  description: string; colour: string; quantity: number; unit: string; unit_price: number;
  /** the pack size (or bar length) this line buys — compares suppliers per pack */
  size?: number;
  /** existing stock item id, or "new" */
  item: string; product_id: string | null;
  /** general stock (returns to the store) unless it's a colour chosen for this client */
  general: boolean;
};

/**
 * Purchase lines from the accepted quote's purchase list (G2): one line per pack / bar size,
 * the quoted cost as the suggested price (split by volume between sizes), the catalogue product
 * kept so the stock item links to it (G3). The user edits everything before saving.
 */
export function linesFromPurchaseList(list: ListItem[], items: { id: string; name: string; unit: string; product_id: string | null }[]): ListLine[] {
  const out: ListLine[] = [];
  for (const it of list) {
    const base = it.brand ? `${it.label} — ${it.brand}` : it.label;
    const colour = it.colour ?? "";
    const general = !it.colour;
    const product = it.productId ?? null;
    const packs = it.packs.filter((p) => p.count > 0 && p.size > 0);
    // the engine buys metal by the bar (unit "bar"; older lists may say "m")
    const unit = it.unit === "bar" || it.unit === "m" ? "bar" : it.unit === "sheet" ? "sheet" : "pack";
    if (!packs.length) {
      const qty = it.qty > 0 ? Math.ceil(it.qty * 100) / 100 : 1;
      const match = items.find((x) => (product && x.product_id === product && x.unit === it.unit) || (x.name === base && x.unit === it.unit));
      out.push({ description: base.slice(0, 200), colour, quantity: qty, unit: it.unit, unit_price: r2(it.cost / qty), item: match?.id ?? "new", product_id: product, general });
      continue;
    }
    const volume = packs.reduce((s, p) => s + p.size * p.count, 0);
    for (const p of packs) {
      const description = `${base} (${p.size})`.slice(0, 200);
      const share = (it.cost * p.size * p.count) / volume;
      const match = items.find((x) => (product && x.product_id === product && x.unit === unit && (packs.length === 1 || x.name === description)) || (x.name === description && x.unit === unit));
      out.push({ description, colour, quantity: p.count, unit, unit_price: r2(share / p.count), item: match?.id ?? "new", product_id: product, general, size: p.size });
    }
  }
  return out;
}

/** What is already on (or on its way to) the project, compared with each suggested line. */
export type BoughtRow = { item_id: string | null; product_id: string | null; colour: string | null; unit: string; quantity: number; name?: string | null; /** the list line's product this purchase stands for (a substitute linked by the user) */ plan_product_id?: string | null; /** and its pack size (one product, two sizes: 18 L and 4 L) */ plan_size?: number | null };

/**
 * G2: what is already bought for the project against each suggested line — by its stock item
 * and colour; a line without a stock item falls back to its catalogue product + unit + colour,
 * only when no other suggested line shares that product (another pack size) and never from a
 * stock item that is another suggested line's own item — so pack sizes and colours never mix.
 * Each bought quantity is counted once. `name` (a new item's name in the form) matches the
 * line's description.
 */
export function markBought(lines: ListLine[], bought: BoughtRow[]): (ListLine & { bought: number; remaining: number })[] {
  const pool = bought.map((b) => ({ ...b, colour: b.colour ?? "", left: b.quantity }));
  const lineItems = new Set(lines.filter((l) => l.item !== "new").map((l) => l.item));
  const key = (p: string, unit: string, colour: string) => `${p}|${unit}|${colour}`;
  const sameProduct = new Map<string, number>();
  for (const l of lines) if (l.product_id) sameProduct.set(key(l.product_id, l.unit, l.colour ?? ""), (sameProduct.get(key(l.product_id, l.unit, l.colour ?? "")) ?? 0) + 1);
  return lines.map((l) => {
    const colour = l.colour ?? "";
    let need = l.quantity;
    let got = 0;
    const take = (match: (b: (typeof pool)[number]) => boolean, anyColour = false) => {
      for (const b of pool) {
        if (need <= 0) break;
        if (b.left <= 0 || (b.colour !== colour && !(anyColour && b.colour === "")) || !match(b)) continue;
        const q = Math.min(b.left, need);
        b.left -= q;
        need -= q;
        got += q;
      }
    };
    // a substitute the user linked to this list line (another brand / pack than quoted) counts for it first
    // whatever its unit (an invoice says «حبة», the list «عبوة») and, when the invoice named none, its colour
    if (l.product_id) take((b) => !!b.plan_product_id && b.plan_product_id === l.product_id && (b.plan_size == null || l.size == null || Math.abs(b.plan_size - l.size) < 1e-6), true);
    if (l.item !== "new") take((b) => !b.plan_product_id && b.item_id === l.item);
    else {
      take((b) => !b.plan_product_id && !b.item_id && !!b.name && b.name === l.description && b.unit === l.unit);
      if (l.product_id && sameProduct.get(key(l.product_id, l.unit, colour)) === 1) {
        take((b) => !b.plan_product_id && b.product_id === l.product_id && b.unit === l.unit && !(b.item_id && lineItems.has(b.item_id)));
      }
    }
    return { ...l, bought: r2(got), remaining: r2(Math.max(0, l.quantity - got)) };
  });
}

/**
 * What a purchase is charged to, as the viewer may see it: general stock, a project they can
 * open (contract with quotes.view, else project with projects.view, else plain text), or a
 * project they can't see at all — never shown as general stock.
 */
export type PurchaseCharge = { kind: "stock" } | { kind: "hidden" } | { kind: "project"; number: string; client: string; href: string | null };
export function purchaseCharge(
  contractId: string | null,
  projects: Map<string, { number: string; client: string }>,
  links: { contracts: boolean; projects: boolean },
): PurchaseCharge {
  if (!contractId) return { kind: "stock" };
  const p = projects.get(contractId);
  if (!p) return { kind: "hidden" };
  return { kind: "project", number: p.number, client: p.client, href: projectHref(p.number, links) };
}

/**
 * What the project holds per stock item and colour: its stock movements (recorded purchases,
 * issues and transfers in, minus returns and transfers out — the same movements as the
 * project's cost) plus the lines of purchases waiting for approval. A movement that didn't come
 * from a purchase line (`colour` null: issue, return, transfer) is shared between the item's colours
 * on this project in proportion to their positive balances (one colour → all of it; colours all
 * used up → equally; no colours → "no colour") — never dropped. Never negative.
 */
export function projectBought(
  moves: { item_id: string; quantity: number; colour: string | null; plan_product_id?: string | null; plan_size?: number | null }[],
  pending: { item_id: string | null; colour: string | null; unit: string; quantity: number; plan_product_id?: string | null; plan_size?: number | null }[],
  items: { id: string; unit: string; product_id: string | null }[],
): BoughtRow[] {
  const item = new Map(items.map((i) => [i.id, i]));
  // per item: the coloured balances (movements from purchase lines, with the list line a substitute stands for) and the colourless total
  const sep = "\u0000";
  const coloured = new Map<string, Map<string, number>>();
  const plain = new Map<string, number>();
  for (const m of moves) {
    if (m.colour == null) plain.set(m.item_id, (plain.get(m.item_id) ?? 0) + m.quantity);
    else {
      const c = coloured.get(m.item_id) ?? new Map<string, number>();
      const k = `${m.colour}${sep}${m.plan_product_id ?? ""}${sep}${m.plan_size ?? ""}`;
      c.set(k, (c.get(k) ?? 0) + m.quantity);
      coloured.set(m.item_id, c);
    }
  }
  const net = new Map<string, { item_id: string; colour: string; plan: string; size: number | null; quantity: number }>();
  const add = (item_id: string, bucket: string, quantity: number) => {
    const k = `${item_id}|${bucket}`;
    const [colour, plan = "", size = ""] = bucket.split(sep);
    const b = net.get(k) ?? { item_id, colour, plan, size: size === "" ? null : Number(size), quantity: 0 };
    b.quantity += quantity;
    net.set(k, b);
  };
  for (const [id, c] of coloured) for (const [bucket, q] of c) add(id, bucket, q);
  // a colourless movement (issue, return, transfer) is shared between the item's colours in
  // proportion to their positive balances; all used up → equally; no colours → "no colour"
  for (const [id, q] of plain) {
    const c = coloured.get(id);
    if (!c?.size) {
      add(id, "", q);
      continue;
    }
    const positive = [...c].filter(([, b]) => b > 0);
    const total = positive.reduce((s, [, b]) => s + b, 0);
    const shares = total > 0 ? positive.map(([bucket, b]) => [bucket, b / total] as const) : [...c.keys()].map((bucket) => [bucket, 1 / c.size] as const);
    for (const [bucket, share] of shares) add(id, bucket, q * share);
  }
  const out: BoughtRow[] = [];
  for (const b of net.values()) {
    const q = Math.round(b.quantity * 1000) / 1000;
    if (q <= 0) continue;
    const it = item.get(b.item_id);
    out.push({ item_id: b.item_id, product_id: it?.product_id ?? null, colour: b.colour, unit: it?.unit ?? "", quantity: q, ...(b.plan ? { plan_product_id: b.plan, plan_size: b.size } : {}) });
  }
  for (const p of pending) {
    if (!(p.quantity > 0)) continue;
    out.push({ item_id: p.item_id, product_id: p.item_id ? (item.get(p.item_id)?.product_id ?? null) : null, colour: p.colour ?? "", unit: p.unit, quantity: p.quantity, ...(p.plan_product_id ? { plan_product_id: p.plan_product_id, plan_size: p.plan_size ?? null } : {}) });
  }
  return out;
}

/**
 * «من قائمة مشتريات العرض» pressed again: what is still to add after the rows already in the
 * form (same item, or the same new item's name / product, and colour) — never doubled.
 */
export function stillToAdd<L extends ListLine & { remaining: number }>(
  list: L[],
  rows: { kind: "material" | "expense"; item: string; newName?: string; description: string; product?: string; colour: string; unit: string; quantity: string | number; covers?: { product: string; size?: number | null } }[],
): (L & { bought: number; remaining: number })[] {
  const held: BoughtRow[] = rows
    .filter((r) => r.kind === "material")
    .map((r) => ({
      item_id: r.item && r.item !== "new" ? r.item : null,
      name: r.item === "new" ? (r.newName || r.description).trim() || null : null,
      product_id: r.item === "new" && r.product ? r.product : null,
      colour: r.colour.trim(),
      unit: r.unit.trim(),
      quantity: Number(r.quantity) || 0,
      plan_product_id: r.covers?.product || null,
      plan_size: r.covers?.size ?? null,
    }));
  const open = list.filter((l) => l.remaining > 0);
  const marked = markBought(open.map((l) => ({ ...l, quantity: l.remaining })), held);
  return marked.map((m, i) => ({ ...open[i], bought: m.bought, remaining: m.remaining })).filter((l) => l.remaining > 0);
}

/**
 * The stock-item select of a purchase row changed: an item other than the one suggested from
 * the quote list loses the suggested catalogue product (a hidden product_id must never be sent
 * for another item); back to the suggested item restores it.
 */
export function pickStockItem(
  row: { kind: "material" | "expense"; item: string; unit: string; product?: string; suggested?: { item: string; product: string } },
  value: string,
  items: { id: string; unit: string }[],
): { kind: "material" | "expense"; item: string; unit?: string; product: string } {
  if (value === "__expense") return { kind: "expense", item: "", product: "" };
  const it = items.find((x) => x.id === value);
  const product = row.suggested && value === row.suggested.item ? row.suggested.product : "";
  return { kind: "material", item: value, ...(it ? { unit: it.unit } : {}), product };
}

/** Add suggested lines to the form without wiping what is there (AI-read lines); blank rows give way. */
export function mergeRows<T>(existing: T[], incoming: T[], isBlank: (r: T) => boolean): T[] {
  return [...existing.filter((r) => !isBlank(r)), ...incoming];
}

/**
 * G3: purchase lines on an existing stock item that isn't linked to a catalogue product yet,
 * but whose suggested line carries one (from the quote's purchase list) → link it (calibration).
 */
export function itemsToLink(
  lines: { kind: "material" | "expense"; item_id: string | null; product_id?: string | null }[],
  items: { id: string; product_id: string | null }[],
): { id: string; product_id: string }[] {
  const out = new Map<string, string>();
  for (const l of lines) {
    if (l.kind !== "material" || !l.item_id || !l.product_id || out.has(l.item_id)) continue;
    const it = items.find((i) => i.id === l.item_id);
    if (it && !it.product_id) out.set(it.id, l.product_id);
  }
  return [...out].map(([id, product_id]) => ({ id, product_id }));
}

type Num = number | string | null;
export type ProjectCostInput = {
  contracts: { id: string; number: string; client_id: string; status: string; title?: string | null }[];
  clients: { id: string; name: string }[];
  moves: { contract_id: string | null; quantity: Num; unit_cost: Num }[];
  /** vat_in_cost: whether its VAT was part of the cost when it was recorded (the database's decision, kept) */
  purchases: { id: string; contract_id: string | null; status: string; total: Num; subtotal: Num; vat_in_cost?: boolean | null }[];
  subWork: { agreement_id: string; amount: Num }[];
  agreements: { id: string; contract_id: string | null }[];
  petty: { contract_id: string | null; amount: Num }[];
  repairs: { contract_id: string | null; cost: Num }[];
  /** in-house labour per project (null when the viewer can't see it) */
  labour: { contract_id: string | null; labour: Num }[] | null;
  /** expense lines of recorded project purchases */
  expenseLines: { purchase_id: string; amount: Num }[];
  /** estimated material cost per contract (costs.view) */
  estimates: Map<string, number>;
  /** a VAT-registered company reclaims purchase VAT; otherwise VAT is part of cost (rows without `vat_in_cost` only) */
  vatRegistered: boolean;
  /** purchase VAT recovered in closed quarters that had been carried as each project's cost (`project_vat_recovered`) */
  vatRecovered?: Map<string, number>;
  /** success partners' rewards PAID per project (a cost once paid — owner) */
  commissions?: { contract_id: string | null; amount: Num }[];
  /** repair costs taken off a subcontractor who declined them, approved (piece 4هـ-2): lower the subcontractors' cost */
  /** approved repair deductions: the project's cost falls by the cost before VAT (`net`, 4هـ-3 — our VAT isn't cost) */
  backcharges?: { contract_id: string; net: Num }[];
};

/**
 * Actual vs estimated cost per project from already-loaded rows (pure). The same function serves the
 * costs page (every project) and the project page (rows filtered to one project in the database), so a
 * project's figures can't differ between the two.
 */
export function projectCostRows(d: ProjectCostInput) {
  const n = (v: unknown) => Number(v ?? 0);
  const r = (x: number) => Math.round(x * 100) / 100;
  const sumBy = <T,>(rows: T[], key: (x: T) => string | null | undefined, val: (x: T) => number) => {
    const m = new Map<string, number>();
    for (const x of rows) {
      const k = key(x);
      if (k) m.set(k, (m.get(k) ?? 0) + val(x));
    }
    return m;
  };
  const names = new Map(d.clients.map((c) => [c.id, c.name]));
  const purchaseContract = new Map(d.purchases.map((p) => [p.id, p.contract_id]));
  const agreementContract = new Map(d.agreements.map((g) => [g.id, g.contract_id]));
  // the decision kept with the purchase when it was recorded; registering later never changes past costs
  const vatInCost = (p: ProjectCostInput["purchases"][number]) => (p.vat_in_cost == null ? !d.vatRegistered : p.vat_in_cost);
  const vatFactor = new Map(d.purchases.map((p) => [p.id, !vatInCost(p) || !n(p.subtotal) ? 1 : n(p.total) / n(p.subtotal)]));
  const materials = sumBy(d.moves, (m) => m.contract_id, (m) => n(m.quantity) * n(m.unit_cost));
  const expenses = sumBy(d.expenseLines, (l) => purchaseContract.get(l.purchase_id), (l) => n(l.amount) * (vatFactor.get(l.purchase_id) ?? 1));
  const subs = sumBy(d.subWork, (w) => agreementContract.get(w.agreement_id), (w) => n(w.amount));
  const petty = sumBy(d.petty, (e) => e.contract_id, (e) => n(e.amount));
  const pending = sumBy(d.purchases.filter((p) => p.status === "pending_approval"), (p) => p.contract_id, (p) => n(p.total));
  const repairs = sumBy(d.repairs, (m) => m.contract_id, (m) => n(m.cost));
  const labourOf = d.labour ? sumBy(d.labour, (l) => l.contract_id, (l) => n(l.labour)) : null;
  const rewards = sumBy(d.commissions ?? [], (k) => k.contract_id, (k) => n(k.amount));
  const taken = sumBy(d.backcharges ?? [], (b) => b.contract_id, (b) => n(b.net));
  return d.contracts.map((c) => {
    const mat = materials.get(c.id) ?? 0;
    const exp = expenses.get(c.id) ?? 0;
    const pet = petty.get(c.id) ?? 0;
    const sub = subs.get(c.id) ?? 0;
    const maintenance = repairs.get(c.id) ?? 0;
    const labour = labourOf ? labourOf.get(c.id) ?? 0 : null;
    const commission = rewards.get(c.id) ?? 0;
    const recovered = d.vatRecovered?.get(c.id) ?? 0;
    const backcharged = taken.get(c.id) ?? 0;
    return {
      id: c.id, number: c.number, client: projectLabel(names.get(c.client_id) ?? "—", c.title), status: c.status,
      estimated: d.estimates.get(c.id) ?? null, materials: r(mat), expenses: r(exp), subcontractors: r(sub), petty: r(pet),
      materialsActual: r(mat + exp + pet - recovered),
      actual: r(mat + exp + pet - recovered + sub - backcharged + maintenance + (labour ?? 0) + commission), pending: r(pending.get(c.id) ?? 0),
      labour: labour == null ? null : r(labour), maintenance: r(maintenance), commission: r(commission), vatRecovered: r(recovered), backcharged: r(backcharged),
    };
  });
}

// --- «تسجيل مشتريات للمشروع»: ready from the bill of quantities (owner, Nov 2026) ---------------

/** One line of the purchase form (strings as typed). */
export type PurchaseRow = {
  key: number;
  kind: "material" | "expense";
  item: string; // stock item id, "new", or "" for an expense
  newName: string;
  newUnit: string;
  general: boolean;
  description: string;
  colour: string;
  quantity: string;
  unit: string;
  unit_price: string;
  unclear?: boolean;
  /** catalogue product for a new stock item (calibration) */
  product?: string;
  /** from the project's bill of quantities: the stock item and product it suggested */
  suggested?: { item: string; product: string; size?: number | null };
  /** «ضمن هذه الفاتورة» — a ready line left unticked isn't saved (still to buy next time) */
  include?: boolean;
  /** a ready line's quantity / price as it came from the list (what's left to buy, quoted price) */
  planned?: number;
  plannedPrice?: string;
  /** filled from an invoice (read or linked by the user) */
  filled?: boolean;
  /** a line added by reading an invoice (a new reading replaces it) */
  fromInvoice?: boolean;
  /** the stock item / product was suggested by the AI reading the invoice — shown for the owner to confirm */
  ai?: "high" | "medium";
  /**
   * linked by the user to a bill-of-quantities line (owner, Dec 2026): this line keeps what was
   * really bought (Al-Jazeera MAX PRIMER) and stands for that list line (Jotun's primer) — saved as
   * `plan_product_id`, so the list counts it as bought
   */
  covers?: { key: number; product: string; description: string; size?: number | null };
  /** a ready line covered by another line of the form (its key) — left out of this invoice */
  coveredBy?: number;
};

type ListRow = ListLine & { remaining: number };

const numOf = (v: string) => Number(String(v).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(",", ".")) || 0;

/** A line nobody has filled in (gives way to ready lines and to invoice lines). */
export const isBlankRow = (r: PurchaseRow) => !r.description.trim() && !numOf(r.unit_price) && (r.item === "new" || !r.item);

/** A ready line the user (or an invoice) changed — kept, never silently thrown away. */
const isEdited = (r: PurchaseRow) => !!r.suggested && (!!r.filled || numOf(r.quantity) !== (r.planned ?? numOf(r.quantity)) || r.unit_price !== (r.plannedPrice ?? r.unit_price));

/** The ready lines: what the project still has to buy, ticked, at the quoted price (empty without one). */
export function listRows(list: ListRow[], next: () => number): PurchaseRow[] {
  return list
    .filter((l) => l.remaining > 0)
    .map((l) => {
      const price = l.unit_price > 0 ? String(l.unit_price) : "";
      return {
        key: next(), kind: "material" as const, item: l.item, newName: l.description, newUnit: l.unit, general: l.general,
        description: l.description, colour: l.colour, quantity: String(l.remaining), unit: l.unit, unit_price: price,
        product: l.product_id ?? "", suggested: { item: l.item, product: l.product_id ?? "", ...(l.size != null ? { size: l.size } : {}) }, include: true, planned: l.remaining, plannedPrice: price,
      };
    });
}

/**
 * Fill the form with the ready lines: an untouched form gets them ticked; lines the user typed or
 * read are never replaced. `replaceList` (another project picked): untouched ready lines of the old
 * project go, the user's own lines and the ready lines he edited stay (as his own); when the form
 * already holds such lines the new ready lines come **unticked**, so nothing is counted twice.
 */
export function prefillRows(rows: PurchaseRow[], list: ListRow[], next: () => number, opts: { replaceList?: boolean } = {}): PurchaseRow[] {
  if (opts.replaceList) {
    const own = rows.flatMap((r) => {
      // a link to the old project's list line goes with it
      if (!r.suggested) return isBlankRow(r) ? [] : [r.covers ? (({ covers: _c, ...rest }) => rest)(r) : r];
      if (isEdited(r) && r.include !== false) {
        return [{ ...r, suggested: undefined, planned: undefined, plannedPrice: undefined, include: true }];
      }
      return [];
    });
    const ready = listRows(list, next).map((r) => (own.length ? { ...r, include: false } : r));
    // may be empty: the form then shows one blank line of its own
    return [...own, ...ready];
  }
  if (!rows.every(isBlankRow)) return rows;
  const ready = listRows(list, next);
  return ready.length ? ready : rows;
}

/** The lines that are saved and totalled (a ready line unticked stays out). */
export const includedRows = <T extends { include?: boolean }>(rows: T[]): T[] => rows.filter((r) => r.include !== false);

/** A material line on a project with a bill of quantities that isn't one of its ready lines → «خارج جدول الكميات». */
export const isOutsideList = (r: PurchaseRow, hasList: boolean) => hasList && r.kind === "material" && !r.suggested && !r.covers && !isBlankRow(r);

/** The ready lines a line outside the list can be linked to («اربطه بسطر من الجدول»). */
/** list lines a line can stand for: not covered yet, and with a catalogue product (the link is saved by product) */
export const readyCandidates = (rows: PurchaseRow[]) => rows.filter((r) => !!r.suggested?.product && r.coveredBy == null);

/** The user links a line (e.g. read from the invoice) to a ready line: it takes its quantity and price, the line goes. */
export function linkToReady(rows: PurchaseRow[], fromKey: number, readyKey: number): PurchaseRow[] {
  const from = rows.find((r) => r.key === fromKey);
  const ready = rows.find((r) => r.key === readyKey);
  if (!from || !ready?.suggested) return rows;
  // owner, Dec 2026: what was bought stays what was bought (Al-Jazeera, not the quoted Jotun); the list line is covered by it
  return rows.map((r) => {
    // the list line's colour comes along when the invoice line names none (a client's colour is bought for its line)
    if (r.key === fromKey) return { ...r, colour: r.colour.trim() ? r.colour : ready.colour, covers: { key: readyKey, product: ready.suggested!.product, description: ready.description, size: ready.suggested!.size ?? null }, include: true };
    if (r.key === readyKey) return { ...r, include: false, coveredBy: fromKey };
    return r;
  });
}

/** Undoes a link: the line goes back to being outside the list, the list line comes back into the invoice. */
export function unlinkRow(rows: PurchaseRow[], key: number): PurchaseRow[] {
  return rows.map((r) => {
    if (r.key === key) return (({ covers: _c, ...rest }) => rest)(r);
    if (r.coveredBy === key) return (({ coveredBy: _c, ...rest }) => ({ ...rest, include: true }))(r);
    return r;
  });
}

/** Removes a line; a list line it covered comes back into the invoice. */
export function removeRow(rows: PurchaseRow[], key: number): PurchaseRow[] {
  return rows
    .filter((r) => r.key !== key)
    .map((r) => (r.coveredBy === key ? (({ coveredBy: _c, ...rest }) => ({ ...rest, include: true }))(r) : r));
}

/** For «من قائمة مشتريات العرض»: a ready line counts at its planned quantity — the button only brings back removed lines. */
export const rowsForStillToAdd = (rows: PurchaseRow[]): PurchaseRow[] => rows.map((r) => (r.suggested && r.planned != null ? { ...r, quantity: String(r.planned) } : r));

/** A saved draft's lines: those that are surely a line of the bill of quantities (same stock item and colour, one candidate) are recognised. */
export function draftRows(
  lines: { kind: "material" | "expense"; item_id: string | null; description: string; colour: string | null; quantity: number; unit: string; unit_price: number; plan_product_id?: string | null; plan_size?: number | null }[],
  list: ListRow[],
  next: () => number,
): PurchaseRow[] {
  return lines.map((l) => {
    const row: PurchaseRow = {
      key: next(), kind: l.kind, item: l.kind === "expense" ? "" : (l.item_id ?? "new"), newName: "", newUnit: l.unit, general: true,
      description: l.description, colour: l.colour ?? "", quantity: String(l.quantity), unit: l.unit, unit_price: String(l.unit_price),
    };
    // a substitute the user linked to a list line keeps that link (no ready line in a draft: key -1)
    if (l.kind === "material" && l.plan_product_id) {
      const planned = list.find((x) => x.product_id === l.plan_product_id && (l.plan_size == null || x.size == null || Math.abs(x.size - l.plan_size) < 1e-6));
      return { ...row, covers: { key: -1, product: l.plan_product_id, description: planned?.description ?? "", size: l.plan_size ?? null } };
    }
    if (l.kind !== "material" || !l.item_id) return row;
    const hits = list.filter((x) => x.item === l.item_id && (x.colour || "") === (l.colour || ""));
    return hits.length === 1 ? { ...row, suggested: { item: hits[0].item, product: hits[0].product_id ?? "" }, product: hits[0].product_id ?? "", include: true } : row;
  });
}

/** Loose name key: spaces/punctuation out, Arabic letter variants and Latin case folded. */
export const nameKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[^\p{L}\p{N}.]+/gu, "");
/** Same name: equal keys, or one inside the other when the shorter is most of the longer (never a bare brand). */
const sameName = (a: string, b: string) => {
  const x = nameKey(a);
  const y = nameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && short.length / long.length >= 0.6 && long.includes(short);
};
const UNIT_GROUPS = [
  ["pack", "عبوه", "علبه", "سطل", "جالون", "كيس", "كرتون", "ربطه", "باكيت", "pail", "bag"],
  ["bar", "عود", "قضيب", "length"],
  // «وحدة» / unit / each = one item (one bar, one sheet, a pack of one) — never a box of many
  ["pcs", "حبه", "قطعه", "piece", "pc", "unit", "units", "each", "ea", "وحده", "وحدات", "board", "لوح"],
  ["m", "متر", "م"],
  ["m2", "مترمربع", "م2", "sqm"],
  ["box", "صندوق"],
  ["roll", "لفه", "رول"],
  ["kg", "كجم", "كيلو"],
  ["l", "لتر", "litre", "liter"],
];
export const unitKey = (u: string) => {
  const k = nameKey(u);
  return UNIT_GROUPS.find((g) => g.some((x) => nameKey(x) === k))?.[0] ?? k;
};
/** Same unit (an invoice without a unit doesn't block a match). */
/** one item: a piece fits one bar or one sheet (the engine buys metal by the bar, boards by the sheet) */
const ONE_ITEM = new Set(["pcs", "bar", "sheet"]);
export const sameUnit = (a: string, b: string | null) => !b || !nameKey(b) || unitKey(a) === unitKey(b) || (ONE_ITEM.has(unitKey(a)) && ONE_ITEM.has(unitKey(b)));

/**
 * A read invoice on a form with ready lines. Lines added by an earlier reading go first (reading
 * again never doubles). Each invoice line fills a ready line only when there is exactly one
 * candidate with the same unit — by stock item, else by name; ready lines not on the invoice are
 * unticked (still to buy). Anything else — no candidate, another unit, two candidates (sizes,
 * colours) — is added as its own line (flagged when doubtful) that the user can link to a ready
 * line. Without ready lines the invoice lines replace the form, as before.
 */
export function applyInvoiceToRows(
  rows: PurchaseRow[],
  lines: { description: string; quantity: number; unit: string | null; unit_price: number }[],
  unclear: string[],
  items: { id: string; name: string; unit: string }[],
  next: () => number,
  /** per invoice line, the AI's checked suggestion (`checkInvoiceSuggestions`) — an exact name match wins over it */
  suggestions: readonly ({ item_id: string | null; product_id: string | null; confidence: "high" | "medium"; otherOption?: true; unit?: "pack" } | null)[] = [],
): PurchaseRow[] {
  const unclearAt = (i: number) => unclear.some((u) => u.startsWith(`lines[${i}]`));
  const exact = (l: (typeof lines)[number]) => items.find((it) => it.name === l.description);
  /** the AI's stock item (only one the form offers) or catalogue product for a line without an exact match */
  const aiPick = (l: (typeof lines)[number], i: number) => {
    if (exact(l)) return null;
    const s = suggestions[i];
    if (!s) return null;
    const it = s.item_id ? items.find((x) => x.id === s.item_id) : undefined;
    if (it) return { item: it, product: s.product_id ?? "", confidence: s.confidence };
    if (!s.item_id && s.product_id) return { item: null, product: s.product_id, confidence: s.confidence };
    return null;
  };
  /** refused for another gauge / width / thickness than ours: its own line, flagged, never a ready line by name */
  const otherOption = (l: (typeof lines)[number], i: number) => !exact(l) && !!suggestions[i]?.otherOption;
  /** the unit the line is counted in: a named pail is a pack (checked by `checkInvoiceSuggestions`), else as read */
  const unitOf = (l: (typeof lines)[number], i: number) => (!exact(l) && suggestions[i]?.unit) || l.unit;
  const fresh = (l: (typeof lines)[number], i: number, doubt = false): PurchaseRow => {
    const match = exact(l);
    const ai = aiPick(l, i);
    const read = unitOf(l, i) || "pcs";
    const unit = ai?.item?.unit ?? read;
    return {
      key: next(), kind: "material", item: match?.id ?? ai?.item?.id ?? "new", newName: l.description, newUnit: read, general: true,
      description: l.description, colour: "", quantity: String(l.quantity), unit, unit_price: String(l.unit_price),
      ...(ai ? { ai: ai.confidence, ...(ai.item ? {} : { product: ai.product }) } : {}),
      unclear: doubt || unclearAt(i) || otherOption(l, i), include: true, fromInvoice: true,
    };
  };
  // a new reading starts the user's links over: lines an earlier reading's line covered come back
  // links start over: a list line is covered again only by a link made after this reading
  const base = rows.filter((r) => !r.fromInvoice).map((r) => (({ coveredBy: _c, covers: _v, ...rest }) => rest)(r) as PurchaseRow);
  const ready = base.filter((r) => r.suggested);
  if (!ready.length) return lines.length ? lines.map((l, i) => fresh(l, i)) : rows;
  const used = new Map<number, PurchaseRow>();
  const extra: PurchaseRow[] = [];
  lines.forEach((l, i) => {
    const free = ready.filter((r) => !used.has(r.key));
    const ai = aiPick(l, i);
    const itemId = exact(l)?.id ?? ai?.item?.id;
    const byAi = !exact(l) && !!ai;
    const byItem = itemId
      ? free.filter((r) => r.item === itemId)
      : ai?.product ? free.filter((r) => r.suggested?.product === ai.product) : [];
    // the AI named another item than every ready line → never fill one of them by name instead (its own line)
    const byName = byItem.length ? byItem : ai || otherOption(l, i) ? [] : free.filter((r) => sameName(r.description, l.description));
    // the AI's item decided the match → its unit is the line's (a pail read as «حبة» is that item's pack)
    const lineUnit = byAi && ai?.item && byItem.length ? ai.item.unit : unitOf(l, i);
    const fit = byName.filter((r) => sameUnit(r.unit, lineUnit));
    if (fit.length === 1) {
      const t = fit[0];
      // filled because of the AI's pick → it carries the mark (the owner confirms it like any suggestion)
      const viaAi = byAi && byItem.includes(t);
      used.set(t.key, { ...t, quantity: String(l.quantity), unit_price: String(l.unit_price), include: true, filled: true, unclear: unclearAt(i), ...(viaAi ? { ai: ai!.confidence } : {}) });
    } else extra.push(fresh(l, i, byName.length > 0));
  });
  const kept = base
    .filter((r) => !isBlankRow(r) || r.suggested)
    .map((r) => (r.suggested ? (used.get(r.key) ?? { ...r, include: false }) : r));
  return [...kept, ...extra];
}

/** The purchases list's filters (owner, Nov 2026): supplier not paid yet, one project (its C- number). */
export function filterPurchases<T extends { unpaid?: boolean; total: number; project: { number: string } | null; supplierNumber?: string | null }>(
  list: readonly T[],
  f: { unpaid?: boolean; project?: string | null; supplier?: string | null },
) {
  const scope = (p: T) => (!f.project || p.project?.number === f.project) && (!f.supplier || p.supplierNumber === f.supplier);
  const rows = list.filter((p) => (!f.unpaid || p.unpaid) && scope(p));
  const unpaid = list.filter((p) => p.unpaid && scope(p));
  return { rows, unpaidCount: unpaid.length, unpaidTotal: Math.round(unpaid.reduce((s, p) => s + p.total, 0) * 100) / 100 };
}
