"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrors, type ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import type { Permission } from "@/lib/auth/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { familyOf, PRODUCT_CATEGORIES, PURCHASE_UNITS, type EquivalenceGroupRow, type ProductCategory, type ProductRow } from "@/lib/supabase/database.types";
import { withoutBuyer } from "@/lib/catalogue/supplier-details";
import { fillSupplierDetails, orgDetails } from "@/lib/data/supplier-details";
import { CATEGORY_SPEC, DEFAULT_ROLE, rolesFor, firstPackSize, missingFields, normaliseProductFields } from "@/lib/catalogue/product-kinds";
import { num, optionalNum, optionalText } from "@/lib/validation/numbers";
import { readDatasheet } from "@/lib/ai/datasheet";
import { cleanDatasheet } from "@/lib/catalogue/datasheet";
import { rateLimit } from "@/lib/rate-limit";
import { readSupplierQuote } from "@/lib/ai/supplier-quote";
import { aliasKey, brandWords, catalogueForAi, cleanBrandName, cleanQuoteDraft, cleanTradeName, existingSupplier, matchQuoteLines, optionGroupKey, optionOf, planSpecLines, type OptionSpecs, type ReadSpecs, type SpecPlan, vatDigits, type PackRef, type QuoteMatch, type SupplierQuoteDraft, withoutServiceItems } from "@/lib/catalogue/supplier-quote";
import { orderItemsServices, serviceItemsVerdict, type ItemsServiceChoice } from "@/lib/items/catalogue-read";
import { nameKey } from "@/lib/purchases";
import { optionKey } from "@/lib/catalogue/product-lines";

/** Server actions for the pricing-engine catalogue (Appendix A). */

type Ctx = { orgId: string; userId: string; supabase: Awaited<ReturnType<typeof createClient>> };

async function authorize(...perms: Permission[]): Promise<Ctx | ActionResult> {
  const session = await getSession();
  if (!perms.every((p) => can(session, p))) return { ok: false, error: "noAccess" };
  return { orgId: session.organization.id, userId: session.userId, supabase: await createClient() };
}
const isCtx = (x: Ctx | ActionResult): x is Ctx => "orgId" in x;

function dbError(error: { code?: string; message: string } | null): ActionResult | null {
  if (!error) return null;
  if (error.code === "23505") return { ok: false, error: /products_one_active_brand_row/.test(error.message) ? "brandAlreadyActive" : "duplicate" };
  if (error.code === "42501") return { ok: false, error: "noAccess" };
  if (error.code === "23503")
    return { ok: false, error: /product has purchases/.test(error.message) ? "materialBought" : /product in a contract/.test(error.message) ? "materialInContract" : "inUse" };
  console.error("[engine-catalogue] db error", { code: error.code, message: error.message });
  return { ok: false, error: "error" };
}

function done(): ActionResult {
  revalidatePath("/catalogue", "layout");
  return { ok: true };
}

const id = z.uuid();
const numOpt = (r: { gauge_mm?: unknown; width_mm?: unknown; thickness_mm?: unknown }) => ({
  gauge_mm: r.gauge_mm == null ? null : Number(r.gauge_mm),
  width_mm: r.width_mm == null ? null : Number(r.width_mm),
  thickness_mm: r.thickness_mm == null ? null : Number(r.thickness_mm),
});
const optionalId = z.preprocess((v) => (v === "" || v === undefined ? null : v), id.nullable());

export async function seedPricingEngine(): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  // Services first so systems can link to them (both are idempotent).
  const s = await ctx.supabase.rpc("seed_starter_catalogue", { p_org: ctx.orgId });
  if (s.error) return dbError(s.error)!;
  const { error } = await ctx.supabase.rpc("seed_pricing_engine", { p_org: ctx.orgId });
  return dbError(error) ?? done();
}

// --- Products -------------------------------------------------------------------

const productSchema = z
  .object({
    id: id.optional(),
    name: z.string().trim().min(2, "required").max(160),
    brand_id: optionalId,
    new_brand: optionalText(80),
    equivalence_group_id: optionalId,
    category: z.enum(PRODUCT_CATEGORIES),
    // Derived from the category on save; accepted for compatibility.
    purchase_unit: z.enum(PURCHASE_UNITS).optional().default("piece"),
    ref_pack_size: optionalNum({ min: 0.0001, max: 100000 }),
    coverage_per_pack: optionalNum({ min: 0.0001, max: 100000 }),
    surface_factor: num({ min: 0.1, max: 2 }),
    length_m: optionalNum({ min: 0.01, max: 100 }),
    contents_per_pack: optionalNum({ min: 0.001, max: 1000000 }),
    area_m2: optionalNum({ min: 0.01, max: 100 }),
    colour_specific: z.boolean(),
    application: z.enum(["interior", "exterior", "both"]),
    waste_percent: optionalNum({ min: 0, max: 100 }),
    notes: optionalText(1000),
    is_active: z.boolean(),
    // first pack + price when creating
    initial_pack_size: optionalNum({ min: 0.0001, max: 100000 }),
    initial_pack_label: optionalText(40),
    initial_price: optionalNum({ min: 0, max: 10_000_000 }),
    initial_supplier_id: optionalId,
  })
  .strict()
  .superRefine((v, c) => {
    // The engine needs these to price the product (pack size + coverage for paint, length for bars…).
    for (const k of missingFields(v.category, normaliseProductFields(v.category, v))) c.addIssue({ code: "custom", path: [k], message: "required" });
  });

export async function saveProduct(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: productId, new_brand, initial_pack_size, initial_pack_label, initial_price, initial_supplier_id, ...raw } = parsed.data;
  // Only the fields that belong to this kind of product are kept.
  const data = normaliseProductFields(raw.category, raw);
  // Without a role the calculation can't use the product — fill the category's default.
  if (!data.equivalence_group_id && DEFAULT_ROLE[data.category]) {
    const { data: g } = await ctx.supabase
      .from("equivalence_groups")
      .select("id")
      .eq("organization_id", ctx.orgId)
      .eq("role", DEFAULT_ROLE[data.category]!)
      .maybeSingle();
    data.equivalence_group_id = g?.id ?? null;
  }

  if (new_brand) {
    // A new brand supplies this product's family (paint / gypsum / other) — not everything.
    const fam = familyOf(data.category);
    const { data: existing } = await ctx.supabase
      .from("brands")
      .select("id, families")
      .eq("organization_id", ctx.orgId)
      .eq("name", new_brand)
      .maybeSingle();
    if (existing) {
      if (!existing.families.includes(fam)) {
        const { error } = await ctx.supabase.from("brands").update({ families: [...existing.families, fam] }).eq("id", existing.id);
        if (error) return dbError(error)!;
      }
      data.brand_id = existing.id;
    } else {
      const { data: b, error } = await ctx.supabase
        .from("brands")
        .insert({ organization_id: ctx.orgId, name: new_brand, families: [fam] })
        .select("id")
        .single();
      if (error) return dbError(error)!;
      data.brand_id = b.id;
    }
  }

  if (productId) {
    const { error } = await ctx.supabase.from("products").update(data).eq("id", productId).eq("organization_id", ctx.orgId);
    return dbError(error) ?? done();
  }

  const { data: row, error } = await ctx.supabase.from("products").insert({ ...data, organization_id: ctx.orgId }).select("id").single();
  if (error) return dbError(error)!;
  const size = initial_pack_size ?? firstPackSize(data.category, data);
  if (size) {
    const { data: pack, error: e2 } = await ctx.supabase
      .from("product_packs")
      .insert({ organization_id: ctx.orgId, product_id: row.id, size, label: initial_pack_label ?? null })
      .select("id")
      .single();
    if (e2) return dbError(e2)!;
    if (initial_price != null) {
      const session = await getSession();
      if (can(session, "costs.view")) {
        const { error: e3 } = await ctx.supabase.from("product_prices").insert({
          organization_id: ctx.orgId,
          product_id: row.id,
          pack_id: pack.id,
          supplier_id: initial_supplier_id,
          unit_price: initial_price,
        });
        if (e3) return dbError(e3)!;
      }
    }
  }
  return done();
}

// --- Product lines (owner's model: product once → brands → packs & prices) --------

const lineSchema = z
  .object({
    id: id.optional(),
    name: z.string().trim().min(2, "required").max(120),
    category: z.enum(PRODUCT_CATEGORIES),
    coverage_per_unit: optionalNum({ min: 0.0001, max: 100000 }),
    length_m: optionalNum({ min: 0.01, max: 100 }),
    contents_per_pack: optionalNum({ min: 0.001, max: 1000000 }),
    area_m2: optionalNum({ min: 0.01, max: 100 }),
    colour_specific: z.boolean(),
    waste_percent: optionalNum({ min: 0, max: 100 }),
    role: z.string().regex(/^[a-z0-9_]{2,40}$/).nullable().optional(),
    // the material's own specs: board type and sheet size (gauge / width / thickness are its options — the brand rows)
    board_type: z.enum(["normal", "moisture", "fire"]).nullable().optional(),
    sheet_size: z.string().regex(/^[0-9]{2,3}x[0-9]{2,3}$/).nullable().optional(),
  })
  .strict()
  .superRefine((v, c) => {
    const kind = CATEGORY_SPEC[v.category].kind;
    const need = kind === "coverage" ? "coverage_per_unit" : kind === "bar" ? "length_m" : kind === "contents" ? "contents_per_pack" : kind === "board" ? "area_m2" : null;
    if (need && v[need] == null) c.addIssue({ code: "custom", path: [need], message: "required" });
  });

/** Creates or edits a product (its type and coverage — shared by all its brands). */
export async function saveLine(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = lineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: lineId, role: chosenRole, ...v } = parsed.data;
  const kind = CATEGORY_SPEC[v.category].kind;
  const data = {
    name: v.name,
    category: v.category,
    purchase_unit: CATEGORY_SPEC[v.category].unit,
    coverage_per_unit: kind === "coverage" ? v.coverage_per_unit : null,
    length_m: kind === "bar" ? v.length_m : null,
    contents_per_pack: kind === "contents" ? v.contents_per_pack : null,
    area_m2: kind === "board" ? v.area_m2 : null,
    colour_specific: kind === "coverage" ? v.colour_specific : false,
    waste_percent: v.waste_percent,
    // a spec only where it means something: board type / size for boards
    ...(v.board_type !== undefined ? { board_type: kind === "board" ? v.board_type : null } : {}),
    ...(v.sheet_size !== undefined ? { sheet_size: kind === "board" ? v.sheet_size : null } : {}),
  };
  if (lineId) {
    const { error } = await ctx.supabase.from("equivalence_groups").update(data).eq("id", lineId).eq("organization_id", ctx.orgId);
    return dbError(error) ?? done();
  }
  // The pricing line it serves: the owner's pick when the category has several (board type…).
  const allowed = rolesFor(v.category);
  const role = chosenRole && allowed.includes(chosenRole) ? chosenRole : allowed[0];
  const { error } = await ctx.supabase.from("equivalence_groups").insert({
    ...data,
    organization_id: ctx.orgId,
    role: role ?? `custom_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
  });
  return dbError(error) ?? done();
}

/** The option a brand row is (owner, Dec 2026: one material, its thicknesses underneath). */
const OPTION_FIELDS = {
  gauge_mm: optionalNum({ min: 0.1, max: 10 }).optional(),
  width_mm: optionalNum({ min: 10, max: 300 }).optional(),
  thickness_mm: optionalNum({ min: 0.1, max: 100 }).optional(),
};

/** Only the specs that mean something for the material (gauge for bars, width for studs / tracks, thickness for boards). */
function optionOfCategory(category: ProductCategory, v: { gauge_mm?: number | null; width_mm?: number | null; thickness_mm?: number | null }) {
  const kind = CATEGORY_SPEC[category].kind;
  return {
    gauge_mm: kind === "bar" ? (v.gauge_mm ?? null) : null,
    width_mm: category === "stud" || category === "track" ? (v.width_mm ?? null) : null,
    thickness_mm: kind === "board" ? (v.thickness_mm ?? null) : null,
  };
}

const addBrandSchema = z
  .object({
    line_id: id,
    brand_id: optionalId,
    new_brand: optionalText(80),
    pack_size: optionalNum({ min: 0.0001, max: 100000 }),
    pack_label: optionalText(40),
    unit_price: optionalNum({ min: 0, max: 10_000_000 }),
    supplier_id: optionalId,
    coverage_per_unit: optionalNum({ min: 0.0001, max: 100000 }),
    trade_name: z.string().trim().max(120).refine((v) => v === "" || v.length >= 3, "min").transform((v) => v || null).optional(),
    ...OPTION_FIELDS,
  })
  .strict();

/** Adds a brand (or another option of a brand: 0.5 mm next to its 0.6 mm) under a product, with its first pack size and price. */
export async function addBrandToLine(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = addBrandSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const { data: line } = await ctx.supabase.from("equivalence_groups").select("*").eq("id", v.line_id).eq("organization_id", ctx.orgId).maybeSingle();
  if (!line || !line.category) return { ok: false, error: "invalid" };
  const spec = CATEGORY_SPEC[line.category];
  // Pack size: entered for paint (18 L, 4 L…); for bars/boards/boxes it is the product's own size.
  const size = spec.kind === "coverage" ? v.pack_size : spec.kind === "bar" ? line.length_m : spec.kind === "board" ? line.area_m2 : spec.kind === "contents" ? line.contents_per_pack : 1;
  if (!size) return { ok: false, error: "invalid", fieldErrors: { pack_size: "required" } };

  let brandId = v.brand_id;
  if (v.new_brand) {
    const fam = familyOf(line.category);
    const { data: b } = await ctx.supabase.from("brands").select("id, families").eq("organization_id", ctx.orgId).eq("name", v.new_brand).maybeSingle();
    if (b) {
      if (!b.families.includes(fam)) await ctx.supabase.from("brands").update({ families: [...b.families, fam] }).eq("id", b.id);
      brandId = b.id;
    } else {
      const { data: nb, error } = await ctx.supabase.from("brands").insert({ organization_id: ctx.orgId, name: v.new_brand, families: [fam] }).select("id").single();
      if (error) return dbError(error)!;
      brandId = nb.id;
    }
  }

  // one row per brand and option: a hidden one comes back with «إظهار», never a second copy
  const option = optionOfCategory(line.category, v);
  const { data: same } = await ctx.supabase.from("products").select("id, brand_id, gauge_mm, width_mm, thickness_mm").eq("organization_id", ctx.orgId).eq("equivalence_group_id", line.id);
  if ((same ?? []).some((r) => r.brand_id === (brandId ?? null) && optionKey(numOpt(r)) === optionKey(option))) return { ok: false, error: "brandOptionExists" };

  const { data: product, error } = await ctx.supabase
    .from("products")
    .insert({
      organization_id: ctx.orgId,
      equivalence_group_id: line.id,
      brand_id: brandId,
      ...option,
      name: line.name,
      category: line.category,
      purchase_unit: line.purchase_unit ?? spec.unit,
      colour_specific: line.colour_specific,
      coverage_per_unit: spec.kind === "coverage" ? v.coverage_per_unit : null,
      trade_name: v.trade_name ?? null,
      length_m: line.length_m,
      contents_per_pack: line.contents_per_pack,
      area_m2: line.area_m2,
    })
    .select("id")
    .single();
  if (error) return dbError(error)!;
  const { data: pack, error: e2 } = await ctx.supabase
    .from("product_packs")
    .insert({ organization_id: ctx.orgId, product_id: product.id, size, label: v.pack_label ?? null })
    .select("id")
    .single();
  if (e2) return dbError(e2)!;
  if (v.unit_price != null) {
    const session = await getSession();
    if (can(session, "costs.view")) {
      const { error: e3 } = await ctx.supabase
        .from("product_prices")
        .insert({ organization_id: ctx.orgId, product_id: product.id, pack_id: pack.id, supplier_id: v.supplier_id, unit_price: v.unit_price });
      if (e3) return dbError(e3)!;
    }
  }
  return done();
}

const brandEditSchema = z
  .object({
    id,
    coverage_per_unit: optionalNum({ min: 0.0001, max: 100000 }).optional(),
    is_active: z.boolean().optional(),
    line_id: id.optional(),
    /** the maker's own name for this material; "" = none */
    trade_name: z.string().trim().max(120).refine((v) => v === "" || v.length >= 3, "min").transform((v) => v || null).optional(),
    /** its option (sent together: all three, "" = none) */
    option: z.object(OPTION_FIELDS).strict().optional(),
  })
  .strict();

/** Brand under a product: own coverage (or the product's), hide it, or attach it to a product. */
export async function updateBrandRow(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = brandEditSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: productId, line_id, option, ...rest } = parsed.data;
  const patch: Partial<ProductRow> = { ...rest };
  if (option) {
    const { data: row } = await ctx.supabase.from("products").select("id, category, brand_id, equivalence_group_id").eq("id", productId).eq("organization_id", ctx.orgId).maybeSingle();
    if (!row) return { ok: false, error: "invalid" };
    const next = optionOfCategory(row.category, option);
    if (row.equivalence_group_id) {
      const { data: same } = await ctx.supabase.from("products").select("id, brand_id, gauge_mm, width_mm, thickness_mm").eq("organization_id", ctx.orgId).eq("equivalence_group_id", row.equivalence_group_id).neq("id", row.id);
      if ((same ?? []).some((r) => r.brand_id === row.brand_id && optionKey(numOpt(r)) === optionKey(next))) return { ok: false, error: "brandOptionExists" };
    }
    Object.assign(patch, next);
  }
  if (line_id) {
    const { data: line } = await ctx.supabase.from("equivalence_groups").select("id, category, name").eq("id", line_id).eq("organization_id", ctx.orgId).maybeSingle();
    if (!line) return { ok: false, error: "invalid" };
    patch.equivalence_group_id = line.id;
    if (line.category) patch.category = line.category;
  }
  const { error } = await ctx.supabase.from("products").update(patch).eq("id", productId).eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

// --- Packs & prices -------------------------------------------------------------

const packSchema = z
  .object({
    product_id: id,
    size: num({ min: 0.0001, max: 100000 }),
    label: optionalText(40),
    unit_price: optionalNum({ min: 0, max: 10_000_000 }),
    supplier_id: optionalId,
  })
  .strict();

export async function addProductPack(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = packSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { unit_price, supplier_id, ...pack } = parsed.data;
  const { data: row, error } = await ctx.supabase.from("product_packs").insert({ ...pack, organization_id: ctx.orgId }).select("id").single();
  if (error) return dbError(error)!;
  if (unit_price != null) {
    const session = await getSession();
    if (!can(session, "costs.view")) return { ok: false, error: "noAccess" };
    const { error: e2 } = await ctx.supabase
      .from("product_prices")
      .insert({ organization_id: ctx.orgId, product_id: pack.product_id, pack_id: row.id, supplier_id, unit_price });
    if (e2) return dbError(e2)!;
  }
  return done();
}

export async function deleteProductPack(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.delete");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("product_packs").delete().eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

const priceSchema = z
  .object({
    product_id: id,
    pack_id: id,
    unit_price: num({ min: 0, max: 10_000_000 }),
    supplier_id: optionalId,
    source: optionalText(160),
  })
  .strict();

export async function addProductPrice(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { error } = await ctx.supabase.from("product_prices").insert({ ...parsed.data, organization_id: ctx.orgId });
  return dbError(error) ?? done();
}

// --- Consumption rates (engine parameters) ----------------------------------------

const rateSchema = z.object({ id, value: num({ min: 0, max: 1_000_000 }) }).strict();

export async function saveRate(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const today = new Date().toISOString().slice(0, 10);
  const { error } = await ctx.supabase
    .from("consumption_rates")
    .update({ value: parsed.data.value, last_reviewed_at: today })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

// --- Systems ----------------------------------------------------------------------

const inclusionSchema = z.object({ id, inclusion: z.enum(["always", "on", "off"]) }).strict();

/** Always priced, or optional (included / excluded by default) for each quote. */
export async function saveComponentInclusion(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = inclusionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase
    .from("system_components")
    .update({ inclusion: parsed.data.inclusion })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

const variantsSchema = z
  .object({ id, variant_codes: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)).min(1).max(10).nullable() })
  .strict();

/** Which variants (roller / profile / spray…) a component is used with; null = all. */
export async function saveComponentVariants(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = variantsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data: comp } = await ctx.supabase
    .from("system_components")
    .select("system_id")
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId)
    .maybeSingle();
  if (!comp) return { ok: false, error: "invalid" };
  if (parsed.data.variant_codes) {
    const { data: variants } = await ctx.supabase.from("system_variants").select("code").eq("system_id", comp.system_id);
    const known = new Set((variants ?? []).map((v) => v.code));
    if (!parsed.data.variant_codes.every((c) => known.has(c))) return { ok: false, error: "invalid" };
  }
  const { error } = await ctx.supabase
    .from("system_components")
    .update({ variant_codes: parsed.data.variant_codes })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

const specSchema = z.object({ id, kind: z.enum(["system", "variant"]), spec_text: optionalText(4000) }).strict();

export async function saveSystemSpec(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage");
  if (!isCtx(ctx)) return ctx;
  const parsed = specSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const table = parsed.data.kind === "system" ? "systems" : "system_variants";
  const { error } = await ctx.supabase
    .from(table)
    .update({ spec_text: parsed.data.spec_text ?? null })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}

// --- Datasheet import (Appendix A.1, AI) ------------------------------------------------

/**
 * A product's technical datasheet (PDF or photo, ≤ 5 MB) → a draft (coverage, packs,
 * coats, drying time). Nothing is saved: the owner reviews it and creates the product.
 * The file is read once and never stored or logged; 30 per hour per user.
 */
export async function readDatasheetAi(fd: FormData): Promise<ActionResult<ReturnType<typeof cleanDatasheet>>> {
  const session = await getSession();
  if (!can(session, "catalogue.manage")) return { ok: false, error: "noAccess" };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > 5 * 1024 * 1024) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const at = (sig: number[], o = 0) => sig.every((x, i) => bytes[o + i] === x);
  const type = at([0x25, 0x50, 0x44, 0x46]) ? "application/pdf"
    : at([0xff, 0xd8, 0xff]) ? "image/jpeg"
    : at([0x89, 0x50, 0x4e, 0x47]) ? "image/png"
    : at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8) ? "image/webp"
    : null;
  if (!type) return { ok: false, error: "fileType" };
  const limit = await rateLimit(`ai:datasheet:${session.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "aiFailed" };
  const r = await readDatasheet(bytes, type);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, data: cleanDatasheet(r.draft) };
}

const calibrationSchema = z.object({ group_id: z.uuid(), coverage_per_unit: z.number().positive().max(1000) }).strict();

/**
 * A.8: the owner approves a suggested coverage for a product line (learned from
 * handed-over projects). Only the owner's click changes it — never automatic.
 * The change is recorded in the audit log like any other edit.
 */
export async function applyCalibration(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = calibrationSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase
    .from("equivalence_groups")
    .update({ coverage_per_unit: Math.round(parsed.data.coverage_per_unit * 10000) / 10000 })
    .eq("id", parsed.data.group_id)
    .eq("organization_id", ctx.orgId);
  const bad = dbError(error);
  if (bad) return bad;
  revalidatePath("/catalogue", "layout");
  return { ok: true };
}

// --- Supplier prices (owner, Nov 2026) ------------------------------------------------------

const packPriceSchema = z
  .object({
    pack_id: id,
    supplier_id: optionalId,
    price: num({ min: 0, max: 10_000_000 }),
    /** typed with VAT (the database keeps both values) */
    vat_included: z.boolean(),
    effective_from: z.iso.date().optional(),
    note: optionalText(500),
    /** a price a supplier quoted (by message / phone) with how long it holds */
    from_quote: z.boolean().optional(),
    valid_until: z.iso.date().nullable().optional(),
  })
  .strict();

/** A supplier's new price for a pack — a new row; the old one stays in the history. */
export async function addPackPrice(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = packPriceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  if (v.effective_from && v.effective_from > today) return { ok: false, error: "invalid", fieldErrors: { effective_from: "futureDate" } };
  if (v.from_quote && v.valid_until && v.valid_until < (v.effective_from ?? today)) return { ok: false, error: "invalid", fieldErrors: { valid_until: "beforeQuote" } };
  const { data: pack } = await ctx.supabase.from("product_packs").select("id, product_id").eq("id", v.pack_id).eq("organization_id", ctx.orgId).maybeSingle();
  if (!pack) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("product_prices").insert({
    organization_id: ctx.orgId,
    product_id: pack.product_id,
    pack_id: pack.id,
    supplier_id: v.supplier_id,
    unit_price: v.price,
    vat_included: v.vat_included,
    effective_from: v.effective_from ?? today,
    source_kind: v.from_quote && v.supplier_id ? "supplier_quote" : "manual",
    valid_until: v.from_quote && v.supplier_id ? (v.valid_until ?? null) : null,
    note: v.note ?? null,
  });
  return dbError(error) ?? done();
}

/** The supplier pricing uses for a pack (null = the cheapest). */
export async function setPreferredSupplier(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ pack_id: id, supplier_id: optionalId }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { pack_id, supplier_id } = parsed.data;
  if (!supplier_id) {
    const { error } = await ctx.supabase.from("pack_preferred_suppliers").delete().eq("pack_id", pack_id).eq("organization_id", ctx.orgId);
    return dbError(error) ?? done();
  }
  const { error } = await ctx.supabase
    .from("pack_preferred_suppliers")
    .upsert({ organization_id: ctx.orgId, pack_id, supplier_id }, { onConflict: "pack_id" });
  return dbError(error) ?? done();
}

/** Deletes a product line with its brands, packs and prices (catalogue.delete; refused once bought). */
export async function deleteLine(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.delete");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await ctx.supabase.from("equivalence_groups").delete().eq("id", parsed.data.id).eq("organization_id", ctx.orgId).select("id");
  if (error) return dbError(error)!;
  if (!data?.length) return { ok: false, error: "noAccess" };
  revalidatePath("/catalogue", "layout");
  return { ok: true };
}

/** Deletes one brand under a product with its packs and prices (catalogue.delete; refused once bought). */
export async function deleteBrandRow(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.delete");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await ctx.supabase.from("products").delete().eq("id", parsed.data.id).eq("organization_id", ctx.orgId).select("id");
  if (error) return dbError(error)!;
  if (!data?.length) return { ok: false, error: "noAccess" };
  return done();
}

// --- Supplier quotes read by AI, and the supplier's saved names (batch 3) --------------------

/** `supplier`: the one on file (his page, or found by the VAT number / name on the document), else null = a new supplier made on approval */
export type SupplierQuoteRead = {
  path: string;
  draft: SupplierQuoteDraft;
  matches: QuoteMatch[];
  supplier: { id: string; name: string; number: string | null; vat: string | null; active: boolean } | null;
  /** the document holds service items (cameras, recorders, installation…) — their place is a service's items */
  serviceItems?: { verdict: "mixed" | "items"; services: ItemsServiceChoice[]; lines?: string[] };
};

/**
 * A supplier's price quote (PDF / photo, ≤ 4 MB): kept in the private supplier-docs folder and
 * read into a draft with each line matched to one of our packs (catalogue.manage + costs.view).
 * Nothing becomes a price here.
 */
export async function readSupplierQuoteAi(fd: FormData): Promise<ActionResult<SupplierQuoteRead>> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  // from his page (his id), or from the suppliers list (none: found on the document, else a new one)
  const rawSupplier = fd.get("supplier_id");
  const supplierId = rawSupplier == null || rawSupplier === "" ? { success: true as const, data: null } : z.uuid().safeParse(rawSupplier);
  if (!supplierId.success) return { ok: false, error: "invalid" };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > 4 * 1024 * 1024) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const at = (sig: number[], o = 0) => sig.every((x, i) => bytes[o + i] === x);
  const type = at([0x25, 0x50, 0x44, 0x46]) ? "application/pdf"
    : at([0xff, 0xd8, 0xff]) ? "image/jpeg"
    : at([0x89, 0x50, 0x4e, 0x47]) ? "image/png"
    : at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8) ? "image/webp"
    : null;
  if (!type) return { ok: false, error: "fileType" };
  if (supplierId.data) {
    const { data: own } = await ctx.supabase.from("suppliers").select("id").eq("organization_id", ctx.orgId).eq("id", supplierId.data).maybeSingle();
    if (!own) return { ok: false, error: "invalid" };
  }
  const limit = await rateLimit(`ai:supplier-quote:${ctx.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "aiFailed" };
  const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
  const path = `${ctx.orgId}/${crypto.randomUUID()}.${ext}`;
  const { error: upErr } = await ctx.supabase.storage.from("supplier-docs").upload(path, bytes, { contentType: type, upsert: false });
  if (upErr) {
    console.error("[catalogue] supplier quote upload failed");
    return { ok: false, error: "error" };
  }
  // our materials (names, brands, specs — never prices) so the AI can say which one each line is
  const [packs, { data: brands }] = await Promise.all([loadPackRefs(ctx.supabase, ctx.orgId), ctx.supabase.from("brands").select("id, name").eq("organization_id", ctx.orgId)]);
  const r = await readSupplierQuote(bytes, type, catalogueForAi(packs));
  if (!r.ok) {
    // nothing will point at a file the AI couldn't read: take it away again
    await ctx.supabase.storage.from("supplier-docs").remove([path]);
    return { ok: false, error: r.error };
  }
  const read = cleanQuoteDraft(r.draft);
  const verdict = serviceItemsVerdict(read.lines.map((l) => !!l.service_item));
  const serviceItems = verdict === "none" ? undefined : {
    verdict, services: orderItemsServices(await loadItemsServices(ctx.orgId), read.supplier_name),
    // a mixed quote names the device lines left out of its review
    lines: verdict === "mixed" ? read.lines.filter((l) => l.service_item).slice(0, 12).map((l) => l.description.slice(0, 80)) : undefined,
  };
  if (serviceItems?.verdict === "items") {
    // nothing here to save: no supplier, no prices — the file isn't kept
    await ctx.supabase.storage.from("supplier-docs").remove([path]);
    return { ok: true, data: { path: "", draft: { ...read, lines: [] }, matches: [], supplier: null, serviceItems } };
  }
  const draft = serviceItems ? withoutServiceItems(read) : read;
  const supplier = await findQuoteSupplier(ctx.supabase, ctx.orgId, supplierId.data, draft);
  const { data: aliases } = supplier ? await ctx.supabase.from("supplier_aliases").select("alias_key, pack_id").eq("supplier_id", supplier.id) : { data: [] };
  const lines = draft.lines.map((l) => ({
    ...l,
    ai: { ref: l.catalogue_ref ?? null, confidence: l.catalogue_confidence ?? null, lineRef: l.line_ref ?? null, size: l.pack_size ?? null, sizeUnit: l.pack_unit ?? null, brand: l.line_brand ?? null, label: l.pack_label ?? null, specs: { gauge_mm: l.gauge_mm ?? null, width_mm: l.width_mm ?? null, thickness_mm: l.thickness_mm ?? null, board_type: l.board_type ?? null } },
  }));
  const matches = matchQuoteLines(lines, { aliases: aliases ?? [], packs, brands: brands ?? [], documentBrand: draft.document_brand ?? null, supplierName: supplier?.name ?? draft.supplier_name ?? null });
  return { ok: true, data: { path, draft, matches, supplier, serviceItems } };
}

/** the services priced by items, with their subcontractor's name (read by the server: subcontractors' RLS is purchases.view) */
async function loadItemsServices(orgId: string): Promise<ItemsServiceChoice[]> {
  const admin = createAdminClient();
  const { data } = await admin.from("services").select("code, name_ar, is_active, subcontractor_id").eq("organization_id", orgId).eq("pricing", "items");
  const ids = (data ?? []).flatMap((x) => (x.subcontractor_id ? [x.subcontractor_id] : []));
  const { data: subs } = ids.length ? await admin.from("subcontractors").select("id, name").eq("organization_id", orgId).in("id", ids) : { data: [] };
  const name = new Map((subs ?? []).map((x) => [x.id, x.name]));
  return (data ?? []).map((x) => ({ code: x.code, name: x.name_ar, active: x.is_active, subcontractor: x.subcontractor_id ? (name.get(x.subcontractor_id) ?? null) : null }));
}

/** the supplier a quote is from: the one asked for, else the one with the VAT number on the document, else the same name */
async function findQuoteSupplier(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, id: string | null, draft: SupplierQuoteDraft) {
  const { data } = await supabase.from("suppliers").select("id, name, number, vat_number, is_active").eq("organization_id", orgId);
  const all = data ?? [];
  const hit = id ? all.find((x) => x.id === id) : existingSupplier(all, { vat: draft.supplier_vat ? vatDigits(draft.supplier_vat) : null, name: draft.supplier_name });
  return hit ? { id: hit.id, name: hit.name, number: hit.number ?? null, vat: hit.vat_number ?? null, active: hit.is_active } : null;
}

/** what a fixed pack's size measures (a roll's metres, a bar's length, a board's m², a box's pieces); null = not a physical size */
function fixedSizeMeasure(spec: (typeof CATEGORY_SPEC)[keyof typeof CATEGORY_SPEC] | undefined): PackRef["sizeMeasure"] {
  if (!spec) return null;
  if (spec.kind === "bar") return "m";
  if (spec.kind === "board") return "m2";
  if (spec.kind === "unit") return "pcs";
  if (spec.kind === "contents") return spec.contents === "pieces" ? "pcs" : spec.contents === "metres" ? "m" : spec.contents === "kg" ? "kg" : null;
  return null;
}

/** every pack with its line / brand names (matching and the review's pick list) */
async function loadPackRefs(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string): Promise<PackRef[]> {
  const [{ data: packs }, { data: products }, { data: groups }, { data: brands }] = await Promise.all([
    supabase.from("product_packs").select("id, product_id, size, label").eq("organization_id", orgId),
    // only products under a product line — the review's pick list holds exactly these
    supabase.from("products").select("id, name, equivalence_group_id, brand_id, purchase_unit, trade_name, gauge_mm, width_mm, thickness_mm").eq("organization_id", orgId).not("equivalence_group_id", "is", null),
    supabase.from("equivalence_groups").select("id, name, category, purchase_unit, board_type").eq("organization_id", orgId),
    supabase.from("brands").select("id, name").eq("organization_id", orgId),
  ]);
  const product = new Map((products ?? []).map((p) => [p.id, p]));
  const group = new Map((groups ?? []).map((g) => [g.id, g]));
  const brand = new Map((brands ?? []).map((b) => [b.id, b.name]));
  return (packs ?? []).flatMap((k) => {
    const p = product.get(k.product_id);
    if (!p) return [];
    const g = p.equivalence_group_id ? group.get(p.equivalence_group_id) : undefined;
    return [{
      id: k.id, line: g?.name || p.name, brand: p.brand_id ? (brand.get(p.brand_id) ?? null) : null, size: Number(k.size), label: k.label,
      groupId: g?.id, productId: p.id, brandId: p.brand_id ?? null, tradeName: p.trade_name ?? null,
      // paint, putty, primer…: sold by coverage, so a new pack size can be added; bars / boards / boxes keep the line's size
      freeSize: !!g?.category && CATEGORY_SPEC[g.category as keyof typeof CATEGORY_SPEC]?.kind === "coverage",
      sizeMeasure: g?.category ? fixedSizeMeasure(CATEGORY_SPEC[g.category as keyof typeof CATEGORY_SPEC]) : null,
      unit: g?.purchase_unit ?? p.purchase_unit ?? null,
      // the option is the row's (owner, Dec 2026: one material, its thicknesses underneath); the board type the material's
      specs: g ? { ...numOpt(p), board_type: g.board_type ?? null } : null,
      category: g?.category ?? null,
    }];
  });
}

const supplierDetailsShape = {
  cr_number: z.string().regex(/^\d{10}$/).nullable().optional(),
  address: z.string().trim().min(4).max(300).nullable().optional(),
  city: z.string().trim().min(2).max(80).nullable().optional(),
};

const quoteApplySchema = z
  .object({
    /** null = a new supplier, made from the document (`new_supplier`) — or the one with that VAT number when he exists */
    supplier_id: z.uuid().nullable(),
    new_supplier: z
      .object({ name: z.string().trim().min(2).max(160), vat_number: z.string().regex(/^3\d{13}3$/).nullable(), ...supplierDetailsShape })
      .strict()
      .nullable()
      .optional(),
    /** his unified number / address read from the quote: fill only what his record lacks (owner, Dec 2026) */
    details: z
      .object({ ...supplierDetailsShape, doc_name: z.string().max(300).nullable(), doc_vat: z.string().max(30).nullable() })
      .strict()
      .nullable()
      .optional(),
    path: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/).nullable(),
    quote_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    vat_included: z.boolean(),
    /** the VAT number read from his quote, saved on his record when it had none (so his prices carry VAT) */
    set_vat_number: z.string().regex(/^3\d{13}3$/).nullable().optional(),
    lines: z
      .array(
        z
          .object({
            /** one of our packs, or a pack added on approval (`new_pack`) */
            pack_id: z.uuid().nullable(),
            new_pack: z
              .object({
                group_id: z.uuid(),
                brand_id: z.uuid().nullable(),
                /** a brand we don't carry yet (BLUE BIRD): found by name or added */
                new_brand: z.string().trim().min(2).max(80).nullable().optional(),
                size: z.number().positive().max(100_000),
                /** the pack as bought, in metric units («لفة 18.3 م × 5 سم») */
                label: z.string().trim().min(1).max(40).nullable().optional(),
                /** the option its brand row is (none = the plain row) */
                option: z
                  .object({
                    gauge_mm: z.number().min(0.1).max(10).nullable(),
                    width_mm: z.number().min(10).max(300).nullable(),
                    thickness_mm: z.number().min(0.1).max(100).nullable(),
                  })
                  .strict()
                  .optional(),
              })
              .strict()
              .refine((n) => !(n.brand_id && n.new_brand))
              .nullable()
              .optional(),
            /** a gauge / width / thickness we don't have (owner, Dec 2026): set on our option that lacks it, or a new option of the material */
            spec: z
              .object({
                mode: z.enum(["set", "new"]),
                base_group_id: z.uuid(),
                base_option: z
                  .object({
                    gauge_mm: z.number().min(0.1).max(10).nullable(),
                    width_mm: z.number().min(10).max(300).nullable(),
                    thickness_mm: z.number().min(0.1).max(100).nullable(),
                  })
                  .strict(),
                gauge_mm: z.number().min(0.2).max(2).nullable().optional(),
                width_mm: z.number().min(20).max(200).nullable().optional(),
                thickness_mm: z.number().min(6).max(30).nullable().optional(),
                board_type: z.enum(["normal", "moisture", "fire"]).nullable().optional(),
                brand_id: z.uuid().nullable(),
                new_brand: z.string().trim().min(2).max(80).nullable().optional(),
              })
              .strict()
              .refine((n) => !(n.brand_id && n.new_brand))
              .nullable()
              .optional(),
            price: z.number().positive().max(1_000_000),
            /** this line's own basis (its total with VAT); null / absent = the document's switch */
            vat_included: z.boolean().nullable().optional(),
            /** the maker's own name read on the line: saved on that brand row when it has none yet */
            trade_name: z.string().trim().min(3).max(120).nullable().optional(),
            alias: z.string().trim().min(1).max(2000).nullable(),
          })
          .strict()
          .refine((l) => [l.pack_id, l.new_pack, l.spec].filter(Boolean).length === 1),
      )
      .min(1)
      .max(200),
  })
  .strict()
  .refine((v) => !!v.supplier_id || !!v.new_supplier);

/**
 * The ticked lines of a supplier's quote become his prices (source «عرض سعر مورد», with the
 * document and validity), and each line's name is remembered for this supplier when asked.
 */
export async function applySupplierQuote(input: unknown): Promise<ActionResult<{ count: number; supplier: string | null }>> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = quoteApplySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  if (v.quote_date > today) return { ok: false, error: "invalid", fieldErrors: { quote_date: "futureDate" } };
  if (v.valid_until && v.valid_until < v.quote_date) return { ok: false, error: "invalid", fieldErrors: { valid_until: "beforeQuote" } };
  if (v.path && !v.path.startsWith(`${ctx.orgId}/`)) return { ok: false, error: "invalid" };
  // before anything is written: the same new pack twice (a fixed-size material's pack is one, whatever size was read),
  // and never a new brand named like the supplier himself
  const specOf = (sp: NonNullable<(typeof v.lines)[number]["spec"]>): ReadSpecs =>
    Object.fromEntries((["gauge_mm", "width_mm", "thickness_mm", "board_type"] as const).flatMap((k) => (sp[k] != null ? [[k, sp[k]]] : []))) as ReadSpecs;
  const groupIds = [...new Set(v.lines.flatMap((l) => (l.new_pack ? [l.new_pack.group_id] : l.spec ? [l.spec.base_group_id] : [])))];
  const [{ data: groupRows }, { data: supplierRow }] = await Promise.all([
    groupIds.length ? ctx.supabase.from("equivalence_groups").select("id, category").eq("organization_id", ctx.orgId).in("id", groupIds) : Promise.resolve({ data: [] as { id: string; category: string | null }[] }),
    v.supplier_id ? ctx.supabase.from("suppliers").select("name").eq("organization_id", ctx.orgId).eq("id", v.supplier_id).maybeSingle() : Promise.resolve({ data: null as { name: string } | null }),
  ]);
  const coverage = new Set((groupRows ?? []).filter((g) => g.category && CATEGORY_SPEC[g.category as keyof typeof CATEGORY_SPEC]?.kind === "coverage").map((g) => g.id));
  const supplierKey = nameKey(supplierRow?.name ?? v.new_supplier?.name ?? "");
  const brandOfLine = (l: (typeof v.lines)[number]) => l.new_pack?.new_brand ?? l.spec?.new_brand ?? null;
  if (v.lines.some((l) => { const b = brandOfLine(l); return b && supplierKey && (supplierKey.includes(nameKey(b)) || nameKey(b).includes(supplierKey)); })) return { ok: false, error: "invalid" };
  // lines naming a spec: which material each becomes, checked against every material of those categories
  let specPlans: (SpecPlan | null)[] = v.lines.map(() => null);
  const specLines = v.lines.some((l) => l.spec);
  // every option of the materials of those categories (rows: their option; materials: their board type)
  const cats = [...new Set((groupRows ?? []).map((g) => g.category).filter((c): c is ProductCategory => !!c))];
  const [{ data: catGroups }, { data: catRows }] = specLines
    ? await Promise.all([
        ctx.supabase.from("equivalence_groups").select("id, category, board_type").eq("organization_id", ctx.orgId).in("category", cats),
        ctx.supabase.from("products").select("equivalence_group_id, gauge_mm, width_mm, thickness_mm").eq("organization_id", ctx.orgId).in("category", cats).not("equivalence_group_id", "is", null),
      ])
    : [{ data: [] as { id: string; category: string | null; board_type: string | null }[] }, { data: [] as { equivalence_group_id: string | null; gauge_mm: number | null; width_mm: number | null; thickness_mm: number | null }[] }];
  if (specLines) {
    const material = new Map((catGroups ?? []).map((g) => [g.id, g]));
    const options = [
      // a material with no row yet still counts (its plain option)
      ...(catGroups ?? []).map((g) => ({ materialId: g.id, category: g.category, specs: { gauge_mm: null, width_mm: null, thickness_mm: null, board_type: g.board_type } })),
      ...(catRows ?? []).flatMap((r) => {
        const g = r.equivalence_group_id ? material.get(r.equivalence_group_id) : undefined;
        return g ? [{ materialId: g.id, category: g.category, specs: { ...numOpt(r), board_type: g.board_type } }] : [];
      }),
    ];
    const planned = planSpecLines(
      v.lines.map((l) => (l.spec ? { mode: l.spec.mode, baseGroupId: l.spec.base_group_id, baseOption: l.spec.base_option, specs: specOf(l.spec) } : null)),
      options,
    );
    if ("error" in planned) return { ok: false, error: planned.error === "specTwice" ? "quoteSpecTwice" : "invalid" };
    specPlans = planned.plans;
  }
  const newKey = (n: { group_id: string; brand_id: string | null; new_brand?: string | null; size: number }) =>
    `${n.group_id}:${n.brand_id ?? (n.new_brand ? `new:${nameKey(n.new_brand)}` : "")}:${coverage.has(n.group_id) ? n.size : "fixed"}`;
  const specLineKey = (l: (typeof v.lines)[number], i: number) => {
    const p = specPlans[i]!;
    const brand = l.spec!.brand_id ?? (l.spec!.new_brand ? `new:${nameKey(l.spec!.new_brand)}` : "");
    return `spec:${p.kind === "set" ? optionGroupKey(p.groupId, { ...p.option, ...p.specs }) : p.key}:${brand}`;
  };
  const keys = v.lines.map((l, i) => l.pack_id ?? (l.spec ? specLineKey(l, i) : `new:${newKey(l.new_pack!)}`));
  if (new Set(keys).size !== keys.length) return { ok: false, error: "quotePackTwice" };
  const packIds = v.lines.flatMap((l) => (l.pack_id ? [l.pack_id] : []));
  const [{ data: packs }, made] = await Promise.all([
    packIds.length ? ctx.supabase.from("product_packs").select("id, product_id").eq("organization_id", ctx.orgId).in("id", packIds) : Promise.resolve({ data: [] as { id: string; product_id: string }[] }),
    quoteSupplier(ctx, v.supplier_id, v.new_supplier ?? null),
  ]);
  if ("error" in made) return made.error;
  const supplier = made.supplier;
  if ((packs ?? []).length !== packIds.length) return { ok: false, error: "invalid" };
  const productOf = new Map((packs ?? []).map((k) => [k.id, k.product_id]));
  // sizes we didn't stock yet: the pack (and the brand row on that material when missing) is added now
  const packOf = new Map<string, string>();
  for (const l of v.lines) {
    if (!l.new_pack) continue;
    const r = await addQuotePack(ctx, l.new_pack);
    if ("error" in r) return r.error;
    packOf.set(newKey(l.new_pack), r.packId);
    productOf.set(r.packId, r.productId);
  }
  // «set»: our option takes the spec — written after every check below passed (a refused approval leaves it as it was)
  const specWrites: { groupId: string; option: OptionSpecs; specs: ReadSpecs; brandId: string | null }[] = [];
  const setDone = new Set<string>();
  for (const [i, l] of v.lines.entries()) {
    const plan = specPlans[i];
    if (!plan || !l.spec) continue;
    let option: OptionSpecs;
    if (plan.kind === "set") {
      // the spec goes on the quoting brand's row only — another brand's unspecced row isn't his
      const k = `${optionGroupKey(plan.groupId, plan.option)}@${l.spec.brand_id ?? ""}`;
      if (!setDone.has(k)) {
        setDone.add(k);
        specWrites.push({ groupId: plan.groupId, option: plan.option, specs: specOf(l.spec), brandId: l.spec.brand_id ?? null });
      }
      // the brand's row of the option as it will be (its pack, or one added on it)
      option = optionOf({ ...plan.option, ...specOf(l.spec) });
    } else option = plan.option;
    // «set» adds nothing: the row (and its pack) of the option is found after the spec is written, below
    if (plan.kind === "set") continue;
    const r = await addQuotePack(ctx, { group_id: plan.groupId, brand_id: l.spec.brand_id, new_brand: l.spec.new_brand ?? null, size: 1, option });
    if ("error" in r) return r.error;
    packOf.set(specLineKey(l, i), r.packId);
    productOf.set(r.packId, r.productId);
  }
  // our option takes the spec: only columns still empty — a spec given since the reading refuses
  for (const w of specWrites) {
    const { board_type, ...rowSpecs } = w.specs;
    if (board_type) {
      const { data: upd, error } = await ctx.supabase.from("equivalence_groups").update({ board_type } as Partial<EquivalenceGroupRow>).eq("id", w.groupId).eq("organization_id", ctx.orgId).is("board_type", null).select("id");
      const e = dbError(error);
      if (e) return e;
      if (!upd?.length) return { ok: false, error: "quoteSpecChanged" };
    }
    const cols = Object.entries(rowSpecs).filter(([, val]) => val != null);
    if (!cols.length) continue;
    // a new brand (no row yet) gets its row with the spec below, through addQuotePack
    if (!w.brandId) continue;
    let q = ctx.supabase.from("products").update(Object.fromEntries(cols) as Partial<ProductRow>).eq("organization_id", ctx.orgId).eq("equivalence_group_id", w.groupId).eq("brand_id", w.brandId);
    for (const k of ["gauge_mm", "width_mm", "thickness_mm"] as const) q = w.option[k] == null ? q.is(k, null) : q.eq(k, w.option[k]!);
    // no such row of his (or its spec was given since the reading): addQuotePack finds / adds the row of that option
    const { error } = await q.select("id");
    const e = dbError(error);
    if (e) return e;
  }
  // the «set» lines' packs: the brand's row of the option now holding the spec
  for (const [i, l] of v.lines.entries()) {
    const plan = specPlans[i];
    if (!plan || plan.kind !== "set" || !l.spec) continue;
    const r = await addQuotePack(ctx, { group_id: plan.groupId, brand_id: l.spec.brand_id, new_brand: l.spec.new_brand ?? null, size: 1, option: optionOf({ ...plan.option, ...specOf(l.spec) }) });
    if ("error" in r) return r.error;
    packOf.set(specLineKey(l, i), r.packId);
    productOf.set(r.packId, r.productId);
  }
  const lines = v.lines.map((l, i) => ({ ...l, pack_id: l.pack_id ?? packOf.get(l.spec ? specLineKey(l, i) : newKey(l.new_pack!))! }));
  if (new Set(lines.map((l) => l.pack_id)).size !== lines.length) return { ok: false, error: "quotePackTwice" };
  if (v.details) {
    // only from his own document, never our company's details, each column only while empty
    const d = v.details;
    const r = await fillSupplierDetails(ctx.supabase, ctx.orgId, supplier.id, { cr_number: d.cr_number ?? null, address: d.address ?? null, city: d.city ?? null, doc_name: d.doc_name, doc_vat: d.doc_vat });
    if (r.error) console.error("[supplier quote] details not filled", r.error);
  }
  if (v.set_vat_number && !supplier.vat_number) {
    const { error: vErr } = await ctx.supabase.from("suppliers").update({ vat_number: v.set_vat_number }).eq("id", supplier.id).eq("organization_id", ctx.orgId);
    const vBad = dbError(vErr);
    if (vBad) return vBad;
  }
  const { error } = await ctx.supabase.from("product_prices").insert(
    lines.map((l) => ({
      organization_id: ctx.orgId,
      product_id: productOf.get(l.pack_id)!,
      pack_id: l.pack_id,
      supplier_id: supplier.id,
      unit_price: l.price,
      vat_included: l.vat_included ?? v.vat_included,
      effective_from: v.quote_date,
      source_kind: "supplier_quote" as const,
      document_path: v.path,
      valid_until: v.valid_until,
    })),
  );
  if (error?.code === "23505") return { ok: false, error: "quoteAlreadyTaken" };
  const bad = dbError(error);
  if (bad) return bad;
  // each maker's own name for the material, learnt from his quote where the brand row had none (never overwritten);
  // never a brand or kind-of-paint words, and one name per row (the first line's)
  const { data: brandRows } = lines.some((l) => l.trade_name) ? await ctx.supabase.from("brands").select("name").eq("organization_id", ctx.orgId) : { data: [] };
  const named = new Set<string>();
  for (const l of lines) {
    const name = cleanTradeName(l.trade_name, brandRows ?? []);
    const row = productOf.get(l.pack_id)!;
    if (!name || named.has(row)) continue;
    named.add(row);
    l.trade_name = name;
    const { error: tErr } = await ctx.supabase.from("products").update({ trade_name: l.trade_name }).eq("id", productOf.get(l.pack_id)!).eq("organization_id", ctx.orgId).is("trade_name", null);
    if (tErr) console.error("[catalogue] trade name not saved", { code: tErr.code });
  }
  // the key comes from the whole name (as matching reads it); the shown name is kept short
  const aliases = lines.filter((l) => l.alias).map((l) => ({ organization_id: ctx.orgId, supplier_id: supplier.id, alias: l.alias!.slice(0, 300), alias_key: aliasKey(l.alias!), pack_id: l.pack_id }));
  const unique = [...new Map(aliases.filter((a) => a.alias_key).map((a) => [a.alias_key, a])).values()];
  if (unique.length) {
    const { error: aErr } = await ctx.supabase.from("supplier_aliases").upsert(unique, { onConflict: "supplier_id,alias_key" });
    if (aErr) console.error("[catalogue] supplier aliases failed", { code: aErr.code });
  }
  revalidatePath("/catalogue", "layout");
  return { ok: true, data: { count: lines.length, supplier: supplier.number } };
}

type QuoteCtx = Ctx;

/**
 * The quote's supplier: the one asked for; else the one with the document's VAT number (never a
 * second record of him); else a new supplier with the name and VAT number read from the document.
 */
async function quoteSupplier(ctx: QuoteCtx, id: string | null, add: { name: string; vat_number: string | null; cr_number?: string | null; address?: string | null; city?: string | null } | null): Promise<{ supplier: { id: string; vat_number: string | null; number: string | null } } | { error: ActionResult<never> }> {
  const { data: all } = await ctx.supabase.from("suppliers").select("id, name, vat_number, number, is_active").eq("organization_id", ctx.orgId);
  // his page's id; else the one on file with that VAT number / name — approving again after a failure never adds him twice
  const hit = id ? (all ?? []).find((x) => x.id === id) : add ? existingSupplier(all ?? [], { vat: add.vat_number, name: add.name }) : null;
  if (id && !hit) return { error: { ok: false, error: "invalid" } };
  // a stopped supplier's prices are never used in pricing: say so instead of saving them
  if (hit && !hit.is_active) return { error: { ok: false, error: "supplierInactive" } };
  if (hit) return { supplier: { id: hit.id, vat_number: hit.vat_number, number: hit.number } };
  if (!add) return { error: { ok: false, error: "invalid" } };
  // never our company's own unified number / address (the AI may read the buyer's block)
  const own = withoutBuyer({ cr_number: add.cr_number ?? null, address: add.address ?? null, city: add.city ?? null }, await orgDetails(ctx.supabase, ctx.orgId));
  const { data, error } = await ctx.supabase.from("suppliers").insert({ organization_id: ctx.orgId, name: add.name, vat_number: add.vat_number, ...own }).select("id, vat_number, number").single();
  if (error || !data) return { error: dbError(error) ?? { ok: false, error: "error" } };
  return { supplier: data };
}

/**
 * A pack size read from a supplier's quote, added to a material sold by coverage (owner, Dec 2026:
 * «the same material, not a new one»): under its brand row on that material — made when the brand
 * isn't on it yet, as «add a brand» does — reusing a pack of that size when one exists.
 */
async function addQuotePack(ctx: QuoteCtx, n: { group_id: string; brand_id: string | null; new_brand?: string | null; size: number; label?: string | null; option?: OptionSpecs }): Promise<{ packId: string; productId: string } | { error: ActionResult<never> }> {
  const bad = { error: { ok: false as const, error: "invalid" } };
  const { data: line } = await ctx.supabase.from("equivalence_groups").select("*").eq("id", n.group_id).eq("organization_id", ctx.orgId).maybeSingle();
  if (!line?.category) return bad;
  const spec = CATEGORY_SPEC[line.category];
  // a material sold by coverage takes the size read; a roll / bar / board / box keeps its material's own size (as «add a brand»)
  const size = spec.kind === "coverage" ? n.size : spec.kind === "bar" ? line.length_m : spec.kind === "board" ? line.area_m2 : spec.kind === "contents" ? line.contents_per_pack : 1;
  if (!size || !(Number(size) > 0)) return bad;
  n = { ...n, size: Number(size) };
  const fam = familyOf(line.category);
  // a brand we don't carry yet (owner, Dec 2026: «BLUE BIRD» was ignored): the one of that name, else added
  if (!n.brand_id && n.new_brand) {
    const name = cleanBrandName(n.new_brand);
    if (!name) return bad;
    const { data: all } = await ctx.supabase.from("brands").select("id, name").eq("organization_id", ctx.orgId);
    // the brand we already have under any of its names («جوتن Jotun» for «Jotun», «BlueBird» for «BLUE BIRD»)
    const key = nameKey(name);
    const found = (all ?? []).find((b) => nameKey(b.name) === key || brandWords(b.name).some((w) => w === key) || nameKey(b.name).replace(/\s/g, "") === key.replace(/\s/g, ""));
    if (found) n = { ...n, brand_id: found.id };
    else {
      const { data: nb, error } = await ctx.supabase.from("brands").insert({ organization_id: ctx.orgId, name: n.new_brand, families: [fam] }).select("id").single();
      if (error || !nb) return { error: dbError(error) ?? { ok: false, error: "error" } };
      n = { ...n, brand_id: nb.id };
    }
  }
  if (n.brand_id) {
    const { data: brand } = await ctx.supabase.from("brands").select("id, families").eq("id", n.brand_id).eq("organization_id", ctx.orgId).maybeSingle();
    if (!brand) return bad;
    if (!brand.families.includes(fam)) {
      const { error } = await ctx.supabase.from("brands").update({ families: [...brand.families, fam] }).eq("id", brand.id);
      if (error) return { error: dbError(error)! };
    }
  }
  // the brand's row of that option (a 0.5 mm row is another row than its 0.6 mm one)
  const option = optionOfCategory(line.category, n.option ?? { gauge_mm: null, width_mm: null, thickness_mm: null });
  let rows = ctx.supabase.from("products").select("id").eq("organization_id", ctx.orgId).eq("equivalence_group_id", line.id);
  rows = n.brand_id ? rows.eq("brand_id", n.brand_id) : rows.is("brand_id", null);
  for (const k of ["gauge_mm", "width_mm", "thickness_mm"] as const) rows = option[k] == null ? rows.is(k, null) : rows.eq(k, option[k]!);
  // a visible row first (a hidden copy of it is never used for a new price)
  const { data: found } = await rows.order("is_active", { ascending: false }).order("created_at").limit(1).maybeSingle();
  let productId = found?.id;
  if (!productId) {
    const { data: product, error } = await ctx.supabase
      .from("products")
      .insert({
        organization_id: ctx.orgId,
        equivalence_group_id: line.id,
        brand_id: n.brand_id,
        ...option,
        name: line.name,
        category: line.category,
        purchase_unit: line.purchase_unit ?? CATEGORY_SPEC[line.category].unit,
        colour_specific: line.colour_specific,
        length_m: line.length_m,
        contents_per_pack: line.contents_per_pack,
        area_m2: line.area_m2,
      })
      .select("id")
      .single();
    if (error || !product) return { error: dbError(error) ?? { ok: false, error: "error" } };
    productId = product.id;
  }
  const { data: packs } = await ctx.supabase.from("product_packs").select("id, size").eq("organization_id", ctx.orgId).eq("product_id", productId);
  const same = (packs ?? []).find((k) => Math.abs(Number(k.size) - n.size) < 1e-6);
  if (same) return { packId: same.id, productId };
  const { data: pack, error } = await ctx.supabase.from("product_packs").insert({ organization_id: ctx.orgId, product_id: productId, size: n.size, label: n.label ?? null }).select("id").single();
  if (error || !pack) return { error: dbError(error) ?? { ok: false, error: "error" } };
  return { packId: pack.id, productId };
}

/** Forgets one of the supplier's saved names. */
export async function deleteSupplierAlias(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("catalogue.manage", "costs.view");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("supplier_aliases").delete().eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  return dbError(error) ?? done();
}
