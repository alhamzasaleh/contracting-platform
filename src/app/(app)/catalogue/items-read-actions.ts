"use server";
/**
 * A subcontractor's quote read into a service's saved items (owner, Dec 2026): read the file
 * (nothing stored), review, then save the ticked lines — a known item gets its new cost, a new
 * one is added. The server matches the lines again itself; saving twice never doubles an item.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { readItemsQuote, type ItemsQuoteMedia } from "@/lib/ai/items-quote";
import { loadItemsService, loadItemsSubs, loadServiceItems } from "@/lib/data/items";
import { cleanSubDetails, issuerToLink, matchSubcontractor } from "@/lib/items/subcontractor";
import { ITEM_UNITS } from "@/lib/items";
import { itemUpdate, otherIssuer, planItemsRead, type PlannedItem } from "@/lib/items/catalogue-read";
import { cleanItemsQuote, type ItemsQuoteDraft } from "@/lib/items/read";
import { rateLimit } from "@/lib/rate-limit";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { optionalText } from "@/lib/validation/numbers";

const n = (v: unknown) => Number(v ?? 0);

export type ServiceItemsRead = {
  draft: Omit<ItemsQuoteDraft, "lines">;
  rows: PlannedItem[];
  /** the document's issuer isn't the service's subcontractor */
  otherIssuer: boolean;
  /** the service has no subcontractor */
  noSubcontractor: boolean;
  /** saving adds / links the issuer to the service even with no line ticked (new, or not one of the service's) */
  linkIssuer: boolean;
  /** what his VAT does to our cost: counted in pricing (company not registered) | added to his agreement (registered) */
  vatNote: "counted" | "agreement" | null;
  /** the configured VAT rate (for the note) */
  vatRate: number;
  /** who issued it (never our own numbers) and whether he is on file */
  issuer: { name: string | null; vat: string | null; cr: string | null; id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | "crTaken" | "nameTwice" | null };
};

function fileType(bytes: Uint8Array): ItemsQuoteMedia | null {
  const at = (sig: number[], o = 0) => sig.every((x, i) => bytes[o + i] === x);
  return at([0x25, 0x50, 0x44, 0x46]) ? "application/pdf"
    : at([0xff, 0xd8, 0xff]) ? "image/jpeg"
    : at([0x89, 0x50, 0x4e, 0x47]) ? "image/png"
    : at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8) ? "image/webp"
    : null;
}

/** Read the subcontractor's quote for a service's items — a draft to review, nothing saved. */
export async function readServiceItemsAi(fd: FormData): Promise<ActionResult<ServiceItemsRead>> {
  const session = await getSession();
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const serviceId = z.uuid().safeParse(fd.get("service_id"));
  if (!serviceId.success) return { ok: false, error: "invalid" };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > 4 * 1024 * 1024) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = fileType(bytes);
  if (!type) return { ok: false, error: "fileType" };
  const supabase = await createClient();
  const orgId = session.organization.id;
  const service = await loadItemsService(supabase, orgId, { id: serviceId.data }, { paused: true });
  if (!service) return { ok: false, error: "invalid" };
  const limit = await rateLimit(`ai:items-quote:${session.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "aiFailed" };
  const r = await readItemsQuote(bytes, type);
  if (!r.ok) return { ok: false, error: r.error };
  const { data: settings } = await supabase.from("pricing_settings").select("vat_percent").eq("organization_id", orgId).maybeSingle();
  const vat = n(settings?.vat_percent ?? 15);
  // costs before VAT, each line marked when the subcontractor adds VAT (`chargesVat`) — pricing adds it back where it is our cost
  const draft = cleanItemsQuote(r.read, vat);
  if (!draft) return { ok: false, error: "notAQuote" };
  const [items, subs] = await Promise.all([loadServiceItems(supabase, service.id), loadItemsSubs(orgId, service.id)]);
  const details = cleanSubDetails({ supplier_name: draft.supplierName ?? "", supplier_vat: draft.supplierVat, supplier_cr: draft.supplierCr }, { vat: session.organization.vat_number ?? null, cr: session.organization.cr_number ?? null });
  const { lines, ...rest } = draft;
  const issuer = { ...details, ...matchSubcontractor(details, subs.onFile) };
  const own = subs.choices.filter((c) => c.onService);
  return {
    ok: true,
    data: {
      draft: rest,
      rows: planItemsRead(lines, items),
      // «another subcontractor's quote»: one not among the service's own (a service may have several)
      otherIssuer: issuer.id ? !own.some((c) => c.id === issuer.id) : own.length > 0 && own.every((c) => otherIssuer(draft.supplierName, c.name)),
      noSubcontractor: !service.subcontractor,
      linkIssuer: issuerToLink(issuer, own.map((c) => c.id)),
      vatNote: draft.chargesVat ? (session.organization.vat_number ? "agreement" : "counted") : null,
      vatRate: vat,
      issuer,
    },
  };
}

const lineSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    model: optionalText(80),
    brand: optionalText(80),
    unit: z.enum(ITEM_UNITS),
    cost: z.number().finite().gt(0).max(10_000_000),
    sub_vat: z.boolean().optional(),
  })
  .strict();
const applySchema = z
  .object({
    service_id: z.uuid(),
    lines: z.array(lineSchema).max(200),
    /** the quote's issuer: matched or added, linked to the service; each cost keeps his name and the day */
    issuer: z.object({ name: z.string().trim().min(2).max(160), vat: z.string().regex(/^3\d{13}3$/).nullable(), cr: z.string().regex(/^\d{10}$/).nullable() }).strict().nullable().optional(),
  })
  .strict()
  // nothing to save without a line or his name (his quote at the same costs still adds him)
  .refine((x) => x.lines.length > 0 || !!x.issuer);

/** Save the ticked lines: a known item (paused too) gets the new cost, a new one is added. */
export async function applyServiceItems(input: unknown): Promise<ActionResult<{ added: number; updated: number }>> {
  const session = await getSession();
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.some((i) => i.path.includes("cost")) ? "itemsNoCost" : "invalid" };
  const supabase = await createClient();
  const orgId = session.organization.id;
  const service = await loadItemsService(supabase, orgId, { id: parsed.data.service_id }, { paused: true });
  if (!service) return { ok: false, error: "invalid" };
  // whose quote it is: matched (VAT number → unified number → name) or added, and linked to the service —
  // only once the plan holds (a refused save adds no subcontractor); a name that clashes with another
  // card's numbers, or a stopped subcontractor, saves the costs without his name
  let costFrom: string | null = null;
  const issuer = parsed.data.issuer;
  let issuerDone = !issuer;
  const lines = parsed.data.lines.map((l) => ({ itemId: null, name: l.name, model: l.model ?? null, brand: l.brand ?? null, unit: l.unit, qty: 1, cost: Math.round(l.cost * 10000) / 10000, subVat: !!l.sub_vat, unclear: false }));
  // planned here (the browser's choice of item is never trusted), written in one locked transaction;
  // if the items changed meanwhile (another save at the same moment) it plans once more
  for (let attempt = 0; attempt < 2; attempt++) {
    const items = await loadServiceItems(supabase, service.id);
    const plan = planItemsRead(lines, items);
    if (plan.some((p) => p.flags.includes("twice"))) return { ok: false, error: "itemsTwice" };
    if (plan.some((p) => p.flags.includes("ambiguous"))) return { ok: false, error: "itemsAmbiguous" };
    if (plan.some((p) => p.flags.includes("unitDiffers"))) return { ok: false, error: "itemsUnitDiffers" };
    if (!issuerDone && issuer) {
      const { data: made, error } = await supabase.rpc("ensure_subcontractor", { p_org: orgId, p_name: issuer.name, p_vat: issuer.vat, p_cr: issuer.cr, p_id: null, p_service: service.id });
      if (error && !/name taken|number taken|inactive/.test(error.message)) return fail(error);
      // only him to save: say why he wasn't added, never «saved»
      if (error && !lines.length) return { ok: false, error: /number taken/.test(error.message) ? "subNumberTaken" : /inactive/.test(error.message) ? "subInactive" : "subNameTaken" };
      costFrom = made?.[0]?.id ?? null;
      issuerDone = true;
    }
    if (!lines.length) {
      revalidatePath("/catalogue", "layout");
      // a subcontractor added from his quote joins the list under «المشاريع»
      if (issuer) revalidatePath("/projects/subcontractors", "layout");
      return { ok: true, data: { added: 0, updated: 0 } };
    }
    const ops = plan.flatMap((p): Record<string, unknown>[] =>
      p.action === "same" ? [] : p.item
        ? [{ id: p.item.id, ...itemUpdate(p.item, p.line), sub_vat: !!p.line.subVat, ...(costFrom ? { cost_from: costFrom } : {}) }]
        : [{ name: p.line.name, model: p.line.model, brand: p.line.brand, unit: p.line.unit, cost: p.line.cost, sub_vat: !!p.line.subVat, ...(costFrom ? { cost_from: costFrom } : {}) }],
    );
    const { data, error } = await supabase.rpc("apply_service_items", { p_service: service.id, p_seen: items.length, p_ops: ops as unknown as Json });
    if (error?.code === "40001" && attempt === 0) continue;
    if (error) return fail(error);
    revalidatePath("/catalogue", "layout");
    // a subcontractor added from his quote joins the list under «المشاريع»
    if (issuer) revalidatePath("/projects/subcontractors", "layout");
    return { ok: true, data: { added: data?.added ?? 0, updated: data?.updated ?? 0 } };
  }
  return { ok: false, error: "error" };
}

function fail(error: { code?: string; message: string }): ActionResult<never> {
  if (error.code === "42501") return { ok: false, error: "noAccess" };
  console.error("[service-items] save failed", { code: error.code });
  return { ok: false, error: "error" };
}
