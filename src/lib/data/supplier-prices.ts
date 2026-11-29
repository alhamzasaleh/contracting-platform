import "server-only";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import type { ProductLine } from "@/lib/catalogue/product-lines";
import { loadProductLines } from "@/lib/data/engine";
import { createClient } from "@/lib/supabase/server";
import type { PriceSourceKind } from "@/lib/supabase/database.types";
import { invoicePriceOffers, supplierComparison, type PackOffers, type PriceOffer, type SupplierComparison } from "@/lib/catalogue/price-analysis";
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
};

export type MaterialPageData = {
  line: ProductLine & { number: string; thickness_mm: number | null; gauge_mm: number | null; board_type: "normal" | "moisture" | "fire" | null; sheet_size: string | null };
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
  supplier: { id: string; number: string; name: string; contact_name: string | null; phone: string | null; vat_number: string | null; city: string | null; notes: string | null; is_active: boolean };
  /** his current price per pack, with where the pack belongs */
  items: {
    pack_id: string;
    product_id: string;
    line_number: string | null;
    line: string;
    brand: string | null;
    size: number;
    unit: string;
    label: string | null;
    gross: number;
    net: number;
    since: string;
    source: PriceSourceKind;
    preferred: boolean;
    /** the cheapest current price of this pack among all suppliers (to compare) */
    cheapest: number;
  }[];
  history: PriceHistoryRow[];
  /** every pack, to add a price for one he doesn't sell yet */
  packs: { pack_id: string; product_id: string; line: string; brand: string | null; size: number; unit: string; label: string | null }[];
  canManage: boolean;
  /** without costs.view his prices are hidden (said, not shown as «sells nothing») */
  canSeeCosts?: boolean;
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
};

async function historyRows(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, filter: { packs?: string[]; supplier?: string }) {
  let q = supabase
    .from("product_prices")
    .select("id, pack_id, supplier_id, unit_price, price_net, vat_included, effective_from, source_kind, purchase_id, note, created_at")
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
    }));
}

/** /catalogue/products/<MT-…>: the material line, its brands, packs and every supplier's price. */
export async function loadMaterialPage(session: SessionContext, number: string): Promise<MaterialPageData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const seeCosts = can(session, "costs.view");
  const [{ data: g }, { lines }, { data: suppliers }] = await Promise.all([
    supabase.from("equivalence_groups").select("id, number, thickness_mm, gauge_mm, board_type, sheet_size").eq("organization_id", orgId).eq("number", number).maybeSingle(),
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
      thickness_mm: g.thickness_mm == null ? null : Number(g.thickness_mm),
      gauge_mm: g.gauge_mm == null ? null : Number(g.gauge_mm),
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

/** /catalogue/suppliers/<SU-…>: what he sells and at what price, now and before (costs.view). */
export async function loadSupplierPage(session: SessionContext, number: string): Promise<SupplierPageData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: s } = await supabase
    .from("suppliers")
    .select("id, number, name, contact_name, phone, vat_number, city, notes, is_active")
    .eq("organization_id", orgId)
    .eq("number", number)
    .maybeSingle();
  if (!s) notFound();
  if (!can(session, "costs.view")) return { supplier: s, items: [], history: [], packs: [], canManage: false, canSeeCosts: false };
  const [{ lines }, history, { data: groups }] = await Promise.all([
    loadProductLines(session),
    historyRows(supabase, orgId, { supplier: s.id }),
    supabase.from("equivalence_groups").select("id, number").eq("organization_id", orgId),
  ]);
  const lineNumber = new Map((groups ?? []).map((x) => [x.id, x.number]));
  const items: SupplierPageData["items"] = [];
  const packs: SupplierPageData["packs"] = [];
  for (const l of lines) {
    for (const b of l.brands) {
      for (const k of b.packs) {
        packs.push({ pack_id: k.id, product_id: b.id, line: l.name, brand: b.brand, size: k.size, unit: l.unit, label: k.label });
        const mine = k.prices.find((p) => p.supplier_id === s.id);
        if (!mine) continue;
        items.push({
          pack_id: k.id,
          product_id: b.id,
          line_number: l.id ? (lineNumber.get(l.id) ?? null) : null,
          line: l.name,
          brand: b.brand,
          size: k.size,
          unit: l.unit,
          label: k.label,
          gross: mine.unit_price,
          net: mine.price_net ?? mine.unit_price,
          since: mine.since,
          source: mine.source_kind ?? "manual",
          preferred: k.preferred_supplier_id === s.id,
          cheapest: Math.min(...k.prices.map((p) => p.unit_price)),
        });
      }
    }
  }
  return { supplier: s, items, history, packs, canManage: can(session, "catalogue.manage"), canSeeCosts: true };
}

// --- A purchase invoice → price-update offers (owner, Nov 2026) --------------------------

export type InvoicePriceRow = PriceOffer & {
  description: string;
  /** the product's packs: label / size + unit, to pick one when the line doesn't say */
  packs: { id: string; size: number; label: string | null }[];
  unit: string;
  /** already taken from this invoice */
  applied: boolean;
};
export type InvoicePricesData = { purchaseId: string; supplier: string; vatOnInvoice: boolean; date: string; rows: InvoicePriceRow[] };

/**
 * The new prices a recorded purchase's invoice offers (catalogue.manage + costs.view): lines on a
 * stock item linked to a catalogue product, priced per pack. Nothing is saved here — the owner
 * picks what to take (applyInvoicePrices).
 */
export async function loadInvoicePrices(session: SessionContext, purchaseId: string): Promise<InvoicePricesData | null> {
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: p } = await supabase
    .from("purchases")
    .select("id, status, supplier_id, vat, invoice_date, recorded_at")
    .eq("organization_id", orgId)
    .eq("id", purchaseId)
    .maybeSingle();
  if (!p || p.status !== "recorded" || !p.supplier_id) return null;
  const [{ data: lines }, { data: supplier }, { data: applied }] = await Promise.all([
    supabase.from("purchase_lines").select("id, seq, kind, item_id, description, unit, unit_price").eq("purchase_id", p.id).order("seq"),
    supabase.from("suppliers").select("name").eq("id", p.supplier_id).maybeSingle(),
    supabase.from("product_prices").select("pack_id").eq("purchase_id", p.id).eq("source_kind", "invoice"),
  ]);
  const itemIds = [...new Set((lines ?? []).map((l) => l.item_id).filter((x): x is string => !!x))];
  const { data: items } = itemIds.length ? await supabase.from("inventory_items").select("id, name, product_id").in("id", itemIds) : { data: [] as { id: string; name: string; product_id: string | null }[] };
  const itemOf = new Map((items ?? []).map((i) => [i.id, i]));
  const productIds = [...new Set((items ?? []).map((i) => i.product_id).filter((x): x is string => !!x))];
  if (!productIds.length) return null;
  const [{ data: packs }, { data: current }] = await Promise.all([
    supabase.from("product_packs").select("id, product_id, size, label").in("product_id", productIds).order("size", { ascending: false }),
    supabase.from("product_current_prices").select("pack_id, supplier_id, unit_price, price_net").in("product_id", productIds).eq("supplier_id", p.supplier_id),
  ]);
  const packsOf: Record<string, { id: string; size: number; label: string | null }[]> = {};
  for (const k of packs ?? []) (packsOf[k.product_id] ??= []).push({ id: k.id, size: Number(k.size), label: k.label });
  const ins = (lines ?? [])
    .filter((l) => l.kind === "material" && l.item_id && itemOf.get(l.item_id)?.product_id)
    .map((l) => {
      const it = itemOf.get(l.item_id!)!;
      return { id: l.id, productId: it.product_id, description: `${it.name} ${l.description}`, unitPrice: Number(l.unit_price), unit: l.unit, shown: l.description, lineUnit: l.unit };
    });
  const vatOnInvoice = Number(p.vat) > 0;
  const offers = invoicePriceOffers(ins, {
    supplierId: p.supplier_id,
    vatOnInvoice,
    packs: packsOf,
    current: (current ?? []).filter((c) => c.pack_id).map((c) => ({ packId: c.pack_id!, supplierId: c.supplier_id, gross: Number(c.unit_price), net: Number(c.price_net) })),
  });
  const done = new Set((applied ?? []).map((a) => a.pack_id));
  const byId = new Map(ins.map((l) => [l.id, l]));
  const rows = offers.map<InvoicePriceRow>((o) => ({
    ...o,
    description: byId.get(o.lineId)!.shown,
    unit: byId.get(o.lineId)!.lineUnit,
    packs: packsOf[o.productId] ?? [],
    applied: !!o.packId && done.has(o.packId),
  }));
  if (!rows.length) return null;
  const date = p.invoice_date ?? (p.recorded_at ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(p.recorded_at)) : "");
  return { purchaseId: p.id, supplier: supplier?.name ?? "", vatOnInvoice, date, rows };
}

// --- Comparing suppliers for a purchase list (costs.view) -------------------------------

type Sb = Awaited<ReturnType<typeof createClient>>;

/** every active supplier's current price per pack of these products, with the preferred one */
export async function loadPackOffers(supabase: Sb, orgId: string, productIds: string[]): Promise<Record<string, PackOffers[]>> {
  if (!productIds.length) return {};
  const [{ data: packs }, { data: prices }, { data: suppliers }, { data: preferred }] = await Promise.all([
    supabase.from("product_packs").select("id, product_id, size").eq("organization_id", orgId).in("product_id", productIds),
    supabase.from("product_current_prices").select("pack_id, supplier_id, unit_price, price_net").eq("organization_id", orgId).in("product_id", productIds),
    supabase.from("suppliers").select("id, name, is_active").eq("organization_id", orgId),
    supabase.from("pack_preferred_suppliers").select("pack_id, supplier_id").eq("organization_id", orgId),
  ]);
  const sup = new Map((suppliers ?? []).map((x) => [x.id, x]));
  const pref = new Map((preferred ?? []).map((x) => [x.pack_id, x.supplier_id]));
  const out: Record<string, PackOffers[]> = {};
  for (const k of packs ?? []) {
    const list = (prices ?? [])
      .filter((p) => p.pack_id === k.id && (!p.supplier_id || sup.get(p.supplier_id)?.is_active))
      .map((p) => ({ supplierId: p.supplier_id, supplier: p.supplier_id ? (sup.get(p.supplier_id)?.name ?? null) : null, gross: Number(p.unit_price), net: Number(p.price_net) }));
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
    list.map((it) => ({ key: it.key, label: it.colour ? `${it.label} (${it.colour})` : it.label, productId: it.productId, packs: it.packs })),
    offers,
    vatRegistered,
  );
  return r.items.some((x) => x.cheapest) ? r : null;
}
