import "server-only";
import { aiConfigured } from "@/lib/ai/invoice";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import type { ProductLine } from "@/lib/catalogue/product-lines";
import { loadProductLines } from "@/lib/data/engine";
import { loadPricingSettings } from "@/lib/data/catalogue";
import { packSizeUnit } from "@/lib/catalogue/product-kinds";
import { createClient } from "@/lib/supabase/server";
import type { PriceSourceKind } from "@/lib/supabase/database.types";
import { invoicePriceDate, invoicePriceOffers, packsForUnit, supplierComparison, type PackOffers, type PriceOffer, type SupplierComparison } from "@/lib/catalogue/price-analysis";
import type { PurchaseItem } from "@/lib/quotes";

/** One row of a pack's price history (costs.view). */
export type PriceHistoryRow = {
  id: string;
  pack_id: string;
  supplier_id: string | null;
  supplier: string | null;
  /** with VAT */
  gross: number;
  /** before VAT */
  net: number;
  vat_included: boolean;
  since: string;
  source: PriceSourceKind;
  purchase: string | null;
  note: string | null;
  created_at: string;
  /** a supplier quote's last valid day */
  valid_until?: string | null;
  /** the quote's file is kept (/api/supplier-docs/<id>) */
  has_doc?: boolean;
};

/** a brand row's option (gauge / width / thickness), null when it has none */
export type BrandOption = { gauge_mm: number | null; width_mm: number | null; thickness_mm: number | null };
export const optionOfRow = (b: { gauge_mm?: number | null; width_mm?: number | null; thickness_mm?: number | null }): BrandOption | null =>
  b.gauge_mm != null || b.width_mm != null || b.thickness_mm != null ? { gauge_mm: b.gauge_mm ?? null, width_mm: b.width_mm ?? null, thickness_mm: b.thickness_mm ?? null } : null;

export type MaterialPageData = {
  line: ProductLine & { number: string; board_type: "normal" | "moisture" | "fire" | null; sheet_size: string | null };
  history: PriceHistoryRow[];
  /** every supplier (links); only active ones are offered when adding a price */
  suppliers: { id: string; number: string; name: string; is_active?: boolean }[];
  canManage: boolean;
  canDelete: boolean;
  canSeeCosts: boolean;
  /** prices compare before VAT once the company has a VAT number, else with VAT */
  vatRegistered?: boolean;
};

export type SupplierPageData = {
  supplier: { id: string; number: string; name: string; contact_name: string | null; phone: string | null; vat_number: string | null; cr_number?: string | null; address?: string | null; city: string | null; notes: string | null; is_active: boolean };
  /** his current price per pack, with where the pack belongs */
  items: {
    pack_id: string;
    product_id: string;
    line_number: string | null;
    line: string;
    /** the maker's own name (NEWTEX…) — the supplier reads it in the price request */
    trade_name?: string | null;
    /** the brand row's option (0.5 mm, 75 mm…): null = none */
    option?: BrandOption | null;
    brand: string | null;
    size: number;
    unit: string;
    label: string | null;
    gross: number;
    net: number;
    since: string;
    source: PriceSourceKind;
    /** the purchase (PO-) an invoice price came from */
    purchase?: string | null;
    /** the price row (opens its quote file) */
    price_id?: string | null;
    valid_until?: string | null;
    has_doc?: boolean;
    preferred: boolean;
    /** the cheapest current price of this pack among all suppliers (to compare) */
    cheapest: number;
  }[];
  history: PriceHistoryRow[];
  /** every pack, to add a price for one he doesn't sell yet */
  packs: { pack_id: string; product_id: string; line: string; brand: string | null; size: number; unit: string; label: string | null; trade_name?: string | null; option?: BrandOption | null }[];
  canManage: boolean;
  /** without costs.view his prices are hidden (said, not shown as «sells nothing») */
  canSeeCosts?: boolean;
  /** his own names for our packs, remembered from his quotes (costs.view) */
  aliases?: { id: string; alias: string; pack_id: string }[];
  /** the AI can read a quote (the key is set) */
  aiEnabled?: boolean;
  /** purchases.view: his purchases and what is still owed to him (recorded, not paid) */
  purchases?: { count: number; unpaidCount: number; unpaidTotal: number } | null;
};

type RawHistory = {
  id: string;
  pack_id: string | null;
  supplier_id: string | null;
  unit_price: number;
  price_net: number;
  vat_included: boolean;
  effective_from: string;
  source_kind: PriceSourceKind;
  purchase_id: string | null;
  note: string | null;
  created_at: string;
  valid_until: string | null;
  document_path: string | null;
};

async function historyRows(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, filter: { packs?: string[]; supplier?: string }) {
  let q = supabase
    .from("product_prices")
    .select("id, pack_id, supplier_id, unit_price, price_net, vat_included, effective_from, source_kind, purchase_id, note, created_at, valid_until, document_path")
    .eq("organization_id", orgId)
    .order("effective_from", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(2000);
  if (filter.packs) q = q.in("pack_id", filter.packs.length ? filter.packs : ["00000000-0000-0000-0000-000000000000"]);
  if (filter.supplier) q = q.eq("supplier_id", filter.supplier);
  const { data } = await q;
  const rows = (data ?? []) as unknown as RawHistory[];
  const purchaseIds = [...new Set(rows.map((r) => r.purchase_id).filter((x): x is string => !!x))];
  const supplierIds = [...new Set(rows.map((r) => r.supplier_id).filter((x): x is string => !!x))];
  const [{ data: purchases }, { data: suppliers }] = await Promise.all([
    purchaseIds.length ? supabase.from("purchases").select("id, number").in("id", purchaseIds) : Promise.resolve({ data: [] as { id: string; number: string }[] }),
    supplierIds.length ? supabase.from("suppliers").select("id, name").in("id", supplierIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const pn = new Map((purchases ?? []).map((p) => [p.id, p.number]));
  const sn = new Map((suppliers ?? []).map((s) => [s.id, s.name]));
  return rows
    .filter((r) => r.pack_id)
    .map<PriceHistoryRow>((r) => ({
      id: r.id,
      pack_id: r.pack_id!,
      supplier_id: r.supplier_id,
      supplier: r.supplier_id ? (sn.get(r.supplier_id) ?? null) : null,
      gross: Number(r.unit_price),
      net: Number(r.price_net),
      vat_included: r.vat_included,
      since: r.effective_from,
      source: r.source_kind,
      purchase: r.purchase_id ? (pn.get(r.purchase_id) ?? null) : null,
      note: r.note,
      created_at: r.created_at,
      valid_until: r.valid_until,
      has_doc: !!r.document_path,
    }));
}

/** /catalogue/products/<MT-…>: the material line, its brands, packs and every supplier's price. */
export async function loadMaterialPage(session: SessionContext, number: string): Promise<MaterialPageData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const seeCosts = can(session, "costs.view");
  // only a document number reaches the filter below (it is written into it)
  if (!/^[A-Z]{1,4}-[0-9]{4}-[0-9]{1,6}$/.test(number)) notFound();
  // a material merged into another (one material, its options underneath — Dec 2026) opens the one kept
  const [{ data: g }, { lines }, { data: suppliers }] = await Promise.all([
    supabase
      .from("equivalence_groups")
      .select("id, number, board_type, sheet_size")
      .eq("organization_id", orgId)
      .or(`number.eq.${number},former_numbers.cs.{${number}}`)
      .order("number")
      .limit(1)
      .maybeSingle(),
    loadProductLines(session),
    seeCosts ? supabase.from("suppliers").select("id, number, name, is_active").eq("organization_id", orgId).order("name") : Promise.resolve({ data: [] as { id: string; number: string; name: string; is_active: boolean }[] }),
  ]);
  if (!g) notFound();
  const line = lines.find((l) => l.id === g.id);
  if (!line) notFound();
  const packIds = line.brands.flatMap((b) => b.packs.map((k) => k.id));
  const history = seeCosts ? await historyRows(supabase, orgId, { packs: packIds }) : [];
  return {
    line: {
      ...line,
      number: g.number,
      board_type: g.board_type ?? null,
      sheet_size: g.sheet_size ?? null,
    },
    history,
    suppliers: (suppliers ?? []).map((s) => ({ id: s.id, number: s.number, name: s.name, is_active: s.is_active })),
    canManage: can(session, "catalogue.manage"),
    canDelete: can(session, "catalogue.delete"),
    canSeeCosts: seeCosts,
    vatRegistered: !!session.organization.vat_number,
  };
}

/** every pack under a product line, for picking which one a quote line is (the review's list) */
export async function loadQuotePacks(session: SessionContext): Promise<SupplierPageData["packs"]> {
  const { lines } = await loadProductLines(session);
  return lines.flatMap((l) => l.brands.flatMap((b) => b.packs.map((k) => ({ pack_id: k.id, product_id: b.id, line: l.name, brand: b.brand, size: k.size, unit: l.unit, label: k.label, trade_name: b.trade_name ?? null, option: optionOfRow(b) }))));
}

/** /catalogue/suppliers/<SU-…>: what he sells and at what price, now and before (costs.view). */
export async function loadSupplierPage(session: SessionContext, number: string): Promise<SupplierPageData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: s } = await supabase
    .from("suppliers")
    .select("id, number, name, contact_name, phone, vat_number, cr_number, address, city, notes, is_active")
    .eq("organization_id", orgId)
    .eq("number", number)
    .maybeSingle();
  if (!s) notFound();
  // his purchases (purchases.view): how many, and what is recorded but not paid to him yet
  // the count matches the list it opens (every status, like /purchases?supplier=); counted in the database, never cut at a row limit
  const purchasesP = can(session, "purchases.view")
    ? Promise.all([
        supabase.from("purchases").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("supplier_id", s.id),
        supabase.from("purchases").select("total").eq("organization_id", orgId).eq("supplier_id", s.id).eq("status", "recorded").is("paid_on", null).limit(10000),
      ]).then(([all, unpaid]) => {
        if (all.error || unpaid.error) return null;
        const rows = unpaid.data ?? [];
        return { count: all.count ?? 0, unpaidCount: rows.length, unpaidTotal: Math.round(rows.reduce((t, p) => t + Number(p.total ?? 0), 0) * 100) / 100 };
      })
    : Promise.resolve(null);
  if (!can(session, "costs.view")) return { supplier: s, items: [], history: [], packs: [], canManage: false, canSeeCosts: false, purchases: await purchasesP };
  const [{ lines }, history, { data: groups }, { data: aliases }, purchases] = await Promise.all([
    loadProductLines(session),
    historyRows(supabase, orgId, { supplier: s.id }),
    supabase.from("equivalence_groups").select("id, number").eq("organization_id", orgId),
    supabase.from("supplier_aliases").select("id, alias, pack_id").eq("supplier_id", s.id).order("alias"),
    purchasesP,
  ]);
  const lineNumber = new Map((groups ?? []).map((x) => [x.id, x.number]));
  const items: SupplierPageData["items"] = [];
  const packs: SupplierPageData["packs"] = [];
  for (const l of lines) {
    for (const b of l.brands) {
      for (const k of b.packs) {
        packs.push({ pack_id: k.id, product_id: b.id, line: l.name, brand: b.brand, size: k.size, unit: l.unit, label: k.label, trade_name: b.trade_name ?? null, option: optionOfRow(b) });
        const mine = k.prices.find((p) => p.supplier_id === s.id);
        if (!mine) continue;
        items.push({
          pack_id: k.id,
          product_id: b.id,
          line_number: l.id ? (lineNumber.get(l.id) ?? null) : null,
          line: l.name,
          trade_name: b.trade_name ?? null,
          option: optionOfRow(b),
          brand: b.brand,
          size: k.size,
          unit: l.unit,
          label: k.label,
          gross: mine.unit_price,
          net: mine.price_net ?? mine.unit_price,
          since: mine.since,
          source: mine.source_kind ?? "manual",
          purchase: history.find((h) => h.pack_id === k.id && h.since === mine.since && h.source === (mine.source_kind ?? "manual"))?.purchase ?? null,
          price_id: mine.id ?? null,
          valid_until: mine.valid_until ?? null,
          has_doc: !!mine.has_doc,
          preferred: k.preferred_supplier_id === s.id,
          cheapest: Math.min(...k.prices.map((p) => p.unit_price)),
        });
      }
    }
  }
  return { supplier: s, items, history, packs, canManage: can(session, "catalogue.manage"), canSeeCosts: true, aliases: aliases ?? [], aiEnabled: aiConfigured(), purchases };
}

// --- A purchase invoice → price-update offers (owner, Nov 2026) --------------------------

export type InvoicePriceRow = PriceOffer & {
  description: string;
  /** the product's packs this line's price can be for: label / size + unit, to pick one when the line doesn't say */
  packs: { id: string; size: number; label: string | null; /** the material's purchase unit (L, kg, bar…) */ unit?: string | null; /** what `size` measures (L, kg, m, m², pcs — packSizeUnit) */ sizeUnit?: string | null }[];
  unit: string;
  /** already taken from this invoice (this line, or its pack by another line) */
  applied: boolean;
  /** the material page (MT-…) */
  lineNumber: string | null;
};
export type InvoicePricesData = { purchaseId: string; supplier: string; supplierNumber: string | null; vatOnInvoice: boolean; date: string; rows: InvoicePriceRow[] };

/**
 * The new prices a recorded purchase's invoice offers (catalogue.manage + costs.view): lines on a
 * stock item linked to a catalogue product, priced per pack. Nothing is saved here — the owner
 * picks what to take (applyInvoicePrices).
 */
export async function loadInvoicePrices(session: SessionContext, purchaseNumber: string): Promise<InvoicePricesData | null> {
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: p } = await supabase
    .from("purchases")
    .select("id, status, supplier_id, subtotal, vat, invoice_date, recorded_at")
    .eq("organization_id", orgId)
    .eq("number", purchaseNumber)
    .maybeSingle();
  if (!p || p.status !== "recorded" || !p.supplier_id) return null;
  const [{ data: lines }, { data: supplier }, { data: applied }, settings] = await Promise.all([
    supabase.from("purchase_lines").select("id, seq, kind, item_id, description, unit, unit_price").eq("purchase_id", p.id).order("seq"),
    supabase.from("suppliers").select("name, number").eq("id", p.supplier_id).maybeSingle(),
    supabase.from("product_prices").select("pack_id, purchase_line_id").eq("purchase_id", p.id).eq("source_kind", "invoice"),
    loadPricingSettings(session),
  ]);
  const itemIds = [...new Set((lines ?? []).map((l) => l.item_id).filter((x): x is string => !!x))];
  const { data: items } = itemIds.length ? await supabase.from("inventory_items").select("id, name, product_id").in("id", itemIds) : { data: [] as { id: string; name: string; product_id: string | null }[] };
  const itemOf = new Map((items ?? []).map((i) => [i.id, i]));
  const productIds = [...new Set((items ?? []).map((i) => i.product_id).filter((x): x is string => !!x))];
  if (!productIds.length) return null;
  const [{ data: packs }, { data: current }, { data: products }] = await Promise.all([
    supabase.from("product_packs").select("id, product_id, size, label").in("product_id", productIds).order("size", { ascending: false }),
    supabase.from("product_current_prices").select("pack_id, supplier_id, unit_price, price_net, vat_percent, effective_from, valid_until").in("product_id", productIds).eq("supplier_id", p.supplier_id),
    supabase.from("products").select("id, equivalence_group_id, purchase_unit").in("id", productIds),
  ]);
  const groupIds = [...new Set((products ?? []).map((x) => x.equivalence_group_id).filter((x): x is string => !!x))];
  const { data: groups } = groupIds.length ? await supabase.from("equivalence_groups").select("id, number, purchase_unit, category").in("id", groupIds) : { data: [] as { id: string; number: string; purchase_unit: string | null; category: string | null }[] };
  const groupNumber = new Map((groups ?? []).map((g) => [g.id, g.number]));
  const groupUnit = new Map((groups ?? []).map((g) => [g.id, g.purchase_unit]));
  const lineNumberOf = new Map((products ?? []).map((x) => [x.id, x.equivalence_group_id ? (groupNumber.get(x.equivalence_group_id) ?? null) : null]));
  // the product line's unit: a piece price («حبة») is the price of one bar / one sheet
  const unitOf = new Map((products ?? []).map((x) => [x.id, (x.equivalence_group_id ? groupUnit.get(x.equivalence_group_id) : null) ?? x.purchase_unit ?? null]));
  const groupCategory = new Map((groups ?? []).map((g) => [g.id, g.category]));
  const categoryOf = new Map((products ?? []).map((x) => [x.id, x.equivalence_group_id ? (groupCategory.get(x.equivalence_group_id) ?? null) : null]));
  const packsOf: Record<string, { id: string; size: number; label: string | null; unit: string | null; sizeUnit: string | null }[]> = {};
  for (const k of packs ?? []) {
    const unit = unitOf.get(k.product_id) ?? null;
    (packsOf[k.product_id] ??= []).push({ id: k.id, size: Number(k.size), label: k.label, unit, sizeUnit: packSizeUnit(categoryOf.get(k.product_id), unit) });
  }
  const ins = (lines ?? [])
    .filter((l) => l.kind === "material" && l.item_id && itemOf.get(l.item_id)?.product_id)
    .map((l) => {
      const it = itemOf.get(l.item_id!)!;
      return { id: l.id, productId: it.product_id, description: `${it.name} ${l.description}`, unitPrice: Number(l.unit_price), unit: l.unit, shown: l.description };
    });
  const vatOnInvoice = Number(p.vat) > 0;
  const offers = invoicePriceOffers(ins, {
    supplierId: p.supplier_id,
    vatOnInvoice,
    packs: packsOf,
    current: (current ?? [])
      .filter((c) => c.pack_id)
      .map((c) => ({ packId: c.pack_id!, supplierId: c.supplier_id, gross: Number(c.unit_price), net: Number(c.price_net), vatPercent: c.vat_percent == null ? null : Number(c.vat_percent), since: c.effective_from, validUntil: c.valid_until })),
    // the rate a price taken from this invoice is filed at (private.product_price_invoice)
    invoiceVatPercent: Number(p.vat) > 0 && Number(p.subtotal) > 0 ? Math.round((Number(p.vat) / Number(p.subtotal)) * 10000) / 100 : 0,
    date: invoicePriceDate(p.invoice_date, p.recorded_at),
    staleDays: settings?.price_stale_days ?? 90,
  });
  const takenPacks = new Set((applied ?? []).map((a) => a.pack_id));
  const takenByLine = new Map((applied ?? []).filter((a) => a.purchase_line_id).map((a) => [a.purchase_line_id!, a.pack_id]));
  const byId = new Map(ins.map((l) => [l.id, l]));
  const rows = offers.map<InvoicePriceRow>((o) => {
    const mine = takenByLine.get(o.lineId);
    const packId = mine ?? o.packId;
    return {
      ...o,
      packId,
      description: byId.get(o.lineId)!.shown,
      unit: byId.get(o.lineId)!.unit,
      packs: packsForUnit(byId.get(o.lineId)!.unit, packsOf[o.productId] ?? []),
      applied: !!mine || (!!packId && takenPacks.has(packId)),
      lineNumber: lineNumberOf.get(o.productId) ?? null,
    };
  });
  if (!rows.length) return null;
  return { purchaseId: p.id, supplier: supplier?.name ?? "", supplierNumber: supplier?.number ?? null, vatOnInvoice, date: invoicePriceDate(p.invoice_date, p.recorded_at), rows };
}

// --- Comparing suppliers for a purchase list (costs.view) -------------------------------

type Sb = Awaited<ReturnType<typeof createClient>>;

/** every active supplier's current price per pack of these products, with the preferred one */
export async function loadPackOffers(supabase: Sb, orgId: string, productIds: string[]): Promise<Record<string, PackOffers[]>> {
  if (!productIds.length) return {};
  const [{ data: packs }, { data: prices }, { data: suppliers }, { data: preferred }] = await Promise.all([
    supabase.from("product_packs").select("id, product_id, size").eq("organization_id", orgId).in("product_id", productIds),
    supabase.from("product_current_prices").select("pack_id, supplier_id, unit_price, price_net, valid_until").eq("organization_id", orgId).in("product_id", productIds).limit(10000),
    supabase.from("suppliers").select("id, number, name, is_active").eq("organization_id", orgId),
    supabase.from("pack_preferred_suppliers").select("pack_id, supplier_id").eq("organization_id", orgId),
  ]);
  const sup = new Map((suppliers ?? []).map((x) => [x.id, x]));
  const pref = new Map((preferred ?? []).map((x) => [x.pack_id, x.supplier_id]));
  const out: Record<string, PackOffers[]> = {};
  for (const k of packs ?? []) {
    const list = (prices ?? [])
      .filter((p) => p.pack_id === k.id && (!p.supplier_id || sup.get(p.supplier_id)?.is_active))
      .map((p) => ({ supplierId: p.supplier_id, supplierNumber: p.supplier_id ? (sup.get(p.supplier_id)?.number ?? null) : null, supplier: p.supplier_id ? (sup.get(p.supplier_id)?.name ?? null) : null, gross: Number(p.unit_price), net: Number(p.price_net), validUntil: p.valid_until ?? null }));
    if (!list.length) continue;
    (out[k.product_id] ??= []).push({ size: Number(k.size), preferredId: pref.get(k.id) ?? null, prices: list });
  }
  return out;
}

/** a frozen purchase list against today's supplier prices (null when nothing to compare) */
export async function compareSuppliers(supabase: Sb, orgId: string, list: PurchaseItem[], vatRegistered: boolean): Promise<SupplierComparison | null> {
  const ids = [...new Set(list.map((it) => it.productId).filter((x): x is string => !!x))];
  if (!ids.length) return null;
  const offers = await loadPackOffers(supabase, orgId, ids);
  const r = supplierComparison(
    list.map((it) => ({ key: it.key, label: it.colour ? `${it.label} (${it.colour})` : it.label, productId: it.productId, packs: it.packs, qty: it.qty })),
    offers,
    vatRegistered,
  );
  return r.items.some((x) => x.cheapest) ? r : null;
}

/** what a project still has to buy (its ready purchase lines' remaining) against today's prices */
export function remainingComparison(lines: readonly { description: string; colour: string; product_id: string | null; size?: number; remaining: number }[], offers: Record<string, PackOffers[]>, vatRegistered: boolean): SupplierComparison | null {
  const left = lines.filter((l) => l.remaining > 0);
  if (!left.length) return null;
  const r = supplierComparison(
    left.map((l, i) => ({
      key: `${i}`,
      label: l.colour ? `${l.description} (${l.colour})` : l.description,
      productId: l.product_id,
      packs: l.size ? [{ size: l.size, count: l.remaining }] : [],
      qty: l.remaining,
    })),
    offers,
    vatRegistered,
  );
  return r.items.some((x) => x.cheapest) ? r : null;
}
