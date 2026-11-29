import "server-only";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import type { ProductLine } from "@/lib/catalogue/product-lines";
import { loadProductLines } from "@/lib/data/engine";
import { createClient } from "@/lib/supabase/server";
import type { PriceSourceKind } from "@/lib/supabase/database.types";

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
