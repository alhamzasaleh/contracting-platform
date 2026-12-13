"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { z } from "zod";
import { loadEngineData } from "@/lib/data/engine";
import { defaultSelection, extraUnits, stepRoles, type Selection } from "@/lib/pricing";
import { selectionSchema } from "@/lib/pricing/schema";
import { createClient } from "@/lib/supabase/server";

export async function savePricingTemplate(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  // the template carries the target margin and risk reserve (costs.view)
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = selectionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("pricing_templates")
    .upsert({ organization_id: session.organization.id, service: parsed.data.kind, data: parsed.data }, { onConflict: "organization_id,service" });
  if (error) {
    console.error("[pricing] template save failed", { code: error.code });
    return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  }
  revalidatePath("/catalogue", "layout");
  return { ok: true };
}

const extraInput = z
  .object({
    contract_id: z.uuid(),
    product_id: z.uuid(),
    quantity: z.number().positive().max(1_000_000),
    unit: z.string().trim().max(40),
  })
  .strict();

/**
 * «أضفها لقالب الخدمة» (owner, Dec 2026): a material bought for a project outside its bill of
 * quantities joins its service's pricing template — quantity per m² = what the project bought of it
 * (its recorded purchases + this line) ÷ the project's agreed area — so every new quote for that
 * service includes it (editable in Pricing). A step's material (primer, putty…) is refused: it is
 * chosen in its step, adding it would count it twice.
 */
export async function addTemplateExtra(input: unknown): Promise<ActionResult<{ perM2: number; before: number | null }>> {
  const session = await getSession();
  // the same gates as the pricing screen (costs.view) and the contract's quote (quotes.view)
  if (!can(session, "catalogue.manage") || !can(session, "costs.view") || !can(session, "quotes.view")) return { ok: false, error: "noAccess" };
  const parsed = extraInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const x = parsed.data;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: c } = await supabase.from("contracts").select("service, quote_id, quote_version").eq("organization_id", orgId).eq("id", x.contract_id).maybeSingle();
  if (!c) return { ok: false, error: "notFound" };
  // an items order has no pricing template (its items are on the service)
  if (c.service === "items") return { ok: false, error: "invalid" };
  const service = c.service;
  const [catalogue, { data: version }, { data: row, error: rowErr }, { data: bought, error: boughtErr }] = await Promise.all([
    loadEngineData(session),
    supabase.from("quote_versions").select("client_view").eq("quote_id", c.quote_id).eq("version", c.quote_version).maybeSingle(),
    supabase.from("pricing_templates").select("data").eq("organization_id", orgId).eq("service", service).maybeSingle(),
    // what the project already bought of it (recorded purchases, through the stock item's product)
    supabase
      .from("purchase_lines")
      .select("quantity, unit, inventory_items!inner(product_id), purchases!inner(contract_id, status)")
      .eq("organization_id", orgId)
      .eq("kind", "material")
      .eq("inventory_items.product_id", x.product_id)
      .eq("purchases.contract_id", x.contract_id)
      .eq("purchases.status", "recorded"),
  ]);
  if (rowErr || boughtErr) return { ok: false, error: "error" };
  const product = catalogue.products.find((p) => p.id === x.product_id);
  if (!product?.lineId) return { ok: false, error: "extraNoProduct" };
  if (product.role && stepRoles(service).has(product.role)) return { ok: false, error: "extraIsStep" };
  const area = ((version?.client_view as { workTypes?: { area?: number }[] } | null)?.workTypes ?? []).reduce((s, w) => s + Number(w.area ?? 0), 0);
  const sizes = product.packs.map((k) => k.size);
  let units = extraUnits({ quantity: x.quantity, unit: x.unit, packs: sizes, productUnit: product.unit });
  for (const b of bought ?? []) {
    const u = extraUnits({ quantity: Number(b.quantity), unit: b.unit ?? "", packs: sizes, productUnit: product.unit });
    if (u != null && units != null) units += u;
  }
  const perM2 = units != null && area > 0 ? Math.round((units / area) * 10000) / 10000 : null;
  if (perM2 == null || perM2 <= 0 || perM2 > 100) return { ok: false, error: "extraNoRate" };
  const base = defaultSelection(service, catalogue, (row?.data as Partial<Selection> | null) ?? null);
  const before = base.extras?.find((e) => e.productId === product.id)?.perM2 ?? null;
  const extras = [...(base.extras ?? []).filter((e) => e.productId !== product.id), { productId: product.id, perM2 }];
  const sel = selectionSchema.safeParse({ ...base, extras });
  if (!sel.success) return { ok: false, error: "invalid" };
  const { error } = await supabase
    .from("pricing_templates")
    .upsert({ organization_id: orgId, service, data: sel.data }, { onConflict: "organization_id,service" });
  if (error) {
    console.error("[pricing] template extra failed", { code: error.code });
    return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  }
  revalidatePath("/catalogue", "layout");
  return { ok: true, data: { perM2, before } };
}
