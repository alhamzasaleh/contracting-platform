import "server-only";
import type { ProductItem } from "@/components/catalogue/products-view";
import type { RateItem } from "@/components/catalogue/rates-view";
import type { SystemItem } from "@/components/catalogue/systems-view";
import { can, type SessionContext } from "@/lib/auth/session";
import type { CatalogueData } from "@/lib/engine";
import { CATEGORY_SPEC } from "@/lib/catalogue/product-kinds";
import { linesToCatalogue, type LineBrand, type PackPrice, type ProductLine } from "@/lib/catalogue/product-lines";
import { pickPrice } from "@/lib/catalogue/supplier-price";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => (v == null ? null : Number(v));

type CurrentPriceRow = {
  id: string | null;
  product_id: string;
  pack_id: string | null;
  valid_until?: string | null;
  document_path?: string | null;
  supplier_id: string | null;
  unit_price: number;
  price_net: number | null;
  vat_included: boolean | null;
  source_kind: PackPrice["source_kind"] | null;
  effective_from: string;
};

export async function loadProducts(session: SessionContext) {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const seeCosts = can(session, "costs.view");
  const vatRegistered = !!session.organization.vat_number;
  const [{ data: products }, { data: packs }, { data: brands }, { data: groups }, { data: suppliers }, { data: prices }, { data: preferred }] = await Promise.all([
    supabase.from("products").select("*").eq("organization_id", orgId).order("is_active", { ascending: false }).order("name"),
    supabase.from("product_packs").select("id, product_id, size, label").eq("organization_id", orgId).order("size", { ascending: false }),
    supabase.from("brands").select("id, name, is_active, families").eq("organization_id", orgId).order("name"),
    supabase.from("equivalence_groups").select("id, role, name").eq("organization_id", orgId).order("name"),
    supabase.from("suppliers").select("id, name, is_active").eq("organization_id", orgId).order("name"),
    seeCosts
      ? supabase.from("product_current_prices").select("id, product_id, pack_id, supplier_id, unit_price, price_net, vat_included, source_kind, effective_from, valid_until, document_path").eq("organization_id", orgId)
      : Promise.resolve({ data: [] as CurrentPriceRow[] }),
    seeCosts
      ? supabase.from("pack_preferred_suppliers").select("pack_id, supplier_id").eq("organization_id", orgId)
      : Promise.resolve({ data: [] as { pack_id: string; supplier_id: string }[] }),
  ]);
  const preferredOf = new Map((preferred ?? []).map((x) => [x.pack_id, x.supplier_id]));
  const brandName = new Map((brands ?? []).map((b) => [b.id, b.name]));
  const group = new Map((groups ?? []).map((g) => [g.id, g]));
  const supplierName = new Map((suppliers ?? []).map((s) => [s.id, s.name]));
  const activeSupplier = new Set((suppliers ?? []).filter((s) => s.is_active).map((s) => s.id));

  const items: ProductItem[] = (products ?? []).map((p) => {
    const g = p.equivalence_group_id ? group.get(p.equivalence_group_id) : undefined;
    return {
      id: p.id,
      name: p.name,
      brand_id: p.brand_id,
      brand: p.brand_id ? (brandName.get(p.brand_id) ?? null) : null,
      group_id: p.equivalence_group_id,
      group_name: g?.name ?? null,
      role: g?.role ?? null,
      category: p.category,
      purchase_unit: p.purchase_unit,
      ref_pack_size: n(p.ref_pack_size),
      coverage_per_pack: n(p.coverage_per_pack),
      surface_factor: Number(p.surface_factor),
      length_m: n(p.length_m),
      contents_per_pack: n(p.contents_per_pack),
      area_m2: n(p.area_m2),
      colour_specific: p.colour_specific,
      application: p.application,
      waste_percent: n(p.waste_percent),
      notes: p.notes,
      trade_name: p.trade_name ?? null,
      is_active: p.is_active,
      packs: (packs ?? [])
        .filter((k) => k.product_id === p.id)
        .map((k) => {
          const list: PackPrice[] = (prices ?? [])
            .filter((x) => x.pack_id === k.id)
            .map((x) => ({
              id: x.id ?? undefined,
              supplier_id: x.supplier_id,
              supplier_name: x.supplier_id ? (supplierName.get(x.supplier_id) ?? "—") : null,
              unit_price: Number(x.unit_price),
              price_net: Number(x.price_net ?? x.unit_price),
              vat_included: x.vat_included ?? true,
              source_kind: x.source_kind ?? "manual",
              since: x.effective_from,
              valid_until: x.valid_until ?? null,
              has_doc: !!x.document_path,
            }))
            .sort((a, b) => a.unit_price - b.unit_price);
          const preferredId = preferredOf.get(k.id) ?? null;
          // a supplier the owner stopped (inactive) is listed but never used for pricing
          const pick = pickPrice(
            list.filter((x) => !x.supplier_id || activeSupplier.has(x.supplier_id)).map((x) => ({ supplierId: x.supplier_id, supplierName: x.supplier_name, gross: x.unit_price, net: x.price_net ?? x.unit_price, since: x.since, validUntil: x.valid_until ?? null })),
            preferredId,
            vatRegistered,
          );
          return { id: k.id, size: Number(k.size), label: k.label, prices: list, best: pick.price, pick, preferred_supplier_id: preferredId };
        }),
    };
  });

  return {
    products: items,
    brands: (brands ?? []).filter((b) => b.is_active).map((b) => ({ id: b.id, name: b.name, families: b.families })),
    groups: (groups ?? []).map((g) => ({ id: g.id, role: g.role, name: g.name })),
    suppliers: (suppliers ?? []).filter((s) => s.is_active).map((s) => ({ id: s.id, name: s.name })),
  };
}

/** Products as the owner sees them: product (coverage once) → brands → packs & prices. */
export async function loadProductLines(session: SessionContext) {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ products, brands, suppliers }, { data: groups }, { data: rows }] = await Promise.all([
    loadProducts(session),
    supabase.from("equivalence_groups").select("*").eq("organization_id", orgId).order("name"),
    supabase.from("products").select("id, coverage_per_unit, gauge_mm, width_mm, thickness_mm").eq("organization_id", orgId),
  ]);
  const own = new Map((rows ?? []).map((r) => [r.id, r]));
  const brandOf = (p: (typeof products)[number]): LineBrand => ({
    id: p.id,
    brand_id: p.brand_id,
    brand: p.brand,
    name: p.name,
    coverage_per_unit: n(own.get(p.id)?.coverage_per_unit) ?? null,
    trade_name: p.trade_name ?? null,
    gauge_mm: n(own.get(p.id)?.gauge_mm) ?? null,
    width_mm: n(own.get(p.id)?.width_mm) ?? null,
    thickness_mm: n(own.get(p.id)?.thickness_mm) ?? null,
    is_active: p.is_active,
    packs: p.packs,
  });
  const lines: ProductLine[] = (groups ?? []).map((g) => {
    const first = products.find((p) => p.group_id === g.id);
    const category = g.category ?? first?.category ?? "other";
    return {
      id: g.id,
      number: g.number ?? null,
      role: g.role,
      name: g.name,
      category,
      unit: g.purchase_unit ?? CATEGORY_SPEC[category].unit,
      coverage_per_unit: n(g.coverage_per_unit),
      length_m: n(g.length_m),
      contents_per_pack: n(g.contents_per_pack),
      area_m2: n(g.area_m2),
      colour_specific: g.colour_specific,
      waste_percent: n(g.waste_percent),
      board_type: g.board_type ?? null,
      sheet_size: g.sheet_size ?? null,
      brands: products.filter((p) => p.group_id === g.id).map(brandOf),
    };
  });
  // Brand rows not linked to any product: shown apart so the owner can attach them.
  const unlinked = products.filter((p) => !p.group_id).map((p) => ({ ...brandOf(p), category: p.category }));
  return { lines, unlinked, brands, suppliers };
}

export async function loadRates(session: SessionContext): Promise<RateItem[]> {
  if (!can(session, "costs.view")) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("consumption_rates")
    .select("id, key, value, unit, label, section, sort_order, last_reviewed_at, updated_at")
    .eq("organization_id", session.organization.id)
    // no longer read: C channels use the grid (omega) spacing; double boarding isn't fitted (owner, Dec 2026: «طبقتين» = levels)
    .not("key", "in", "(gypsum.cSpacing,labour.gypsum.extraLayer)")
    .order("section")
    .order("sort_order");
  return (data ?? []).map((r) => ({ ...r, value: Number(r.value) }));
}

export async function loadSystems(session: SessionContext): Promise<SystemItem[]> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: systems }, { data: variants }, { data: components }, { data: groups }] = await Promise.all([
    supabase.from("systems").select("id, code, kind, name, spec_text, is_active").eq("organization_id", orgId).order("sort_order").order("created_at"),
    supabase.from("system_variants").select("id, system_id, code, name, spec_text, is_default").eq("organization_id", orgId).order("sort_order"),
    supabase.from("system_components").select("id, system_id, role, equivalence_group_id, inclusion, variant_codes").eq("organization_id", orgId).order("sort_order"),
    supabase.from("equivalence_groups").select("id, name").eq("organization_id", orgId),
  ]);
  const groupName = new Map((groups ?? []).map((g) => [g.id, g.name]));
  return (systems ?? []).map((s) => ({
    ...s,
    variants: (variants ?? []).filter((v) => v.system_id === s.id).map(({ id, code, name, spec_text, is_default }) => ({ id, code, name, spec_text, is_default })),
    components: (components ?? [])
      .filter((c) => c.system_id === s.id)
      .map((c) => ({ id: c.id, role: c.role, group: c.equivalence_group_id ? (groupName.get(c.equivalence_group_id) ?? c.role) : c.role, inclusion: c.inclusion, variants: c.variant_codes })),
  }));
}

/** Everything the pricing engine needs (requires costs.view). */
export async function loadEngineData(session: SessionContext): Promise<CatalogueData> {
  const [{ lines, unlinked }, rates, systems] = await Promise.all([loadProductLines(session), loadRates(session), loadSystems(session)]);
  const rules = systems.flatMap((s) => s.components.map((c) => ({ kind: s.kind, role: c.role, inclusion: c.inclusion, variants: c.variants })));
  return {
    products: [
      ...linesToCatalogue(lines),
      // unlinked brand rows: not priced, only listed so the calculator can explain them
      ...unlinked.map((b) => ({
        id: b.id, role: null, brand: b.brand, name: b.name, category: b.category, unit: "piece", refPackSize: null, coveragePerPack: null, surfaceFactor: 1,
        lengthM: null, contentsPerPack: null, areaM2: null, colourSpecific: false, wastePercent: null, packs: [],
      })),
    ],
    rates: Object.fromEntries(rates.map((r) => [r.key, r.value])),
    rules,
  };
}
