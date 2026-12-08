"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { z } from "zod";
import { loadEngineData } from "@/lib/data/engine";
import { defaultSelection, extraPerM2, type Selection } from "@/lib/pricing";
import { selectionSchema } from "@/lib/pricing/schema";
import { createClient } from "@/lib/supabase/server";

export async function savePricingTemplate(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "catalogue.manage")) return { ok: false, error: "noAccess" };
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
 * quantities joins its service's pricing template — quantity per m² = what was bought ÷ the
 * project's agreed area — so every new quote for that service includes it (editable in Pricing).
 */
export async function addTemplateExtra(input: unknown): Promise<ActionResult<{ perM2: number }>> {
  const session = await getSession();
  if (!can(session, "catalogue.manage")) return { ok: false, error: "noAccess" };
  const parsed = extraInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const x = parsed.data;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: c } = await supabase.from("contracts").select("service, quote_id, quote_version").eq("organization_id", orgId).eq("id", x.contract_id).maybeSingle();
  if (!c) return { ok: false, error: "notFound" };
  const [catalogue, { data: version }, { data: row, error: rowErr }] = await Promise.all([
    loadEngineData(session),
    supabase.from("quote_versions").select("client_view").eq("quote_id", c.quote_id).eq("version", c.quote_version).maybeSingle(),
    supabase.from("pricing_templates").select("data").eq("organization_id", orgId).eq("service", c.service).maybeSingle(),
  ]);
  if (rowErr) return { ok: false, error: "error" };
  const product = catalogue.products.find((p) => p.id === x.product_id);
  if (!product?.lineId) return { ok: false, error: "extraNoProduct" };
  const area = ((version?.client_view as { workTypes?: { area?: number }[] } | null)?.workTypes ?? []).reduce((s, w) => s + Number(w.area ?? 0), 0);
  const perM2 = extraPerM2({ quantity: x.quantity, unit: x.unit, packs: product.packs.map((k) => k.size), productUnit: product.unit, area });
  if (perM2 == null || perM2 <= 0 || perM2 > 100) return { ok: false, error: "extraNoRate" };
  const base = defaultSelection(c.service, catalogue, (row?.data as Partial<Selection> | null) ?? null);
  const extras = [...(base.extras ?? []).filter((e) => e.productId !== product.id), { productId: product.id, perM2 }];
  const sel = selectionSchema.safeParse({ ...base, extras });
  if (!sel.success) return { ok: false, error: "invalid" };
  const { error } = await supabase
    .from("pricing_templates")
    .upsert({ organization_id: orgId, service: c.service, data: sel.data }, { onConflict: "organization_id,service" });
  if (error) {
    console.error("[pricing] template extra failed", { code: error.code });
    return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  }
  revalidatePath("/catalogue", "layout");
  return { ok: true, data: { perM2 } };
}
