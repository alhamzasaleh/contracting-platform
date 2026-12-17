"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { runBackground } from "@/lib/background";
import { backchargeError } from "@/lib/maintenance-backcharge";
import { forwardError } from "@/lib/maintenance-forward";
import { orderError } from "@/lib/maintenance-order";
import { saveAddendum, saveAddendumCost, sendAddendum } from "@/app/(app)/contracts/actions";
import { NUMBER_RE } from "@/lib/portal";
import { createClient } from "@/lib/supabase/server";

const updateSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["open", "in_progress", "resolved", "closed", "rejected"]),
    assigned_to: z.uuid().nullable(),
    // who pays and the cost: costs.view only (the database refuses them otherwise)
    covered: z.boolean().optional(),
    cost: z.number().min(0).max(1_000_000).optional(),
    reply: z.string().trim().max(1000).nullable(),
    internal_note: z.string().trim().max(2000).nullable(),
  })
  .strict();

/** Staff update a maintenance request (status, assignee, cost, reply to the client, internal note). */
export async function updateMaintenance(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "projects.manage")) return { ok: false, error: "noAccess" };
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { id, ...v } = parsed.data;
  if ((v.covered !== undefined || v.cost !== undefined) && !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("maintenance_requests")
    .update({ ...v, reply: v.reply || null, internal_note: v.internal_note || null })
    .eq("id", id)
    .eq("organization_id", session.organization.id);
  if (error) {
    console.error("[maintenance] update failed", { code: error.code });
    // the cost can't go under what was taken off a subcontractor for it (piece 4هـ-2)
    if (error.message?.includes("cost below the deduction")) return { ok: false, error: "backchargeCostBelow" };
    return { ok: false, error: error.code === "22023" ? "invalid" : "error" };
  }
  after(runBackground);
  revalidatePath("/maintenance");
  return { ok: true };
}

/** Staff log a request on the client's behalf (e.g. a phone call). */
export async function createMaintenance(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "projects.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ contract: z.string().regex(NUMBER_RE), body: z.string().trim().min(1).max(2000) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: found } = await supabase.rpc("project_contracts", { p_org: session.organization.id, p_number: parsed.data.contract });
  const c = found?.[0];
  if (!c) return { ok: false, error: "invalid" };
  const { error } = await supabase.from("maintenance_requests").insert({ organization_id: session.organization.id, contract_id: c.id, body: parsed.data.body });
  if (error) {
    console.error("[maintenance] create failed", { code: error.code });
    return { ok: false, error: "error" };
  }
  revalidatePath("/maintenance");
  return { ok: true };
}

const forwardSchema = z
  .object({
    request: z.uuid(),
    sub: z.uuid(),
    body: z.string().trim().min(5).max(1000),
    photos: z.array(z.string().min(1).max(300)).max(6),
  })
  .strict();

/** Forward a warranty request to the subcontractor who did the works (projects.manage; the database checks the rest). */
export async function forwardMaintenance(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "projects.manage")) return { ok: false, error: "noAccess" };
  const parsed = forwardSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("forward_maintenance", { p_request: v.request, p_sub: v.sub, p_body: v.body, p_photos: v.photos });
  if (error) {
    console.error("[maintenance] forward failed", { code: error.code });
    return { ok: false, error: forwardError(error.message) };
  }
  after(runBackground);
  revalidatePath("/maintenance");
  return { ok: true };
}

/** Take a forward back (he didn't answer, or the company will do it itself). */
export async function withdrawForward(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "projects.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid(), reason: z.string().trim().min(3).max(500) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_maintenance_forward", { p_forward: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    console.error("[maintenance] withdraw failed", { code: error.code });
    return { ok: false, error: error.message?.includes("not allowed") ? "noAccess" : "invalid" };
  }
  revalidatePath("/maintenance");
  return { ok: true };
}

/** money paths of piece 4هـ-2: they move a subcontractor's balance, so every page showing it is refreshed */
function refreshBackcharge() {
  revalidatePath("/maintenance");
  revalidatePath("/projects/subcontractors", "layout");
  revalidatePath("/dashboard");
}

/**
 * Take a repair's cost off the subcontractor who declined it (finance.manage + costs.view). The owner's own
 * is approved with the save; anyone else's waits for him. The database checks every rule again.
 */
export async function recordBackcharge(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ request: z.uuid(), sub: z.uuid(), amount: z.number().positive().max(1_000_000).multipleOf(0.01), note: z.string().trim().max(500).nullable() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_sub_backcharge", { p_request: v.request, p_sub: v.sub, p_amount: v.amount, p_note: v.note ?? "" });
  if (error) {
    console.error("[maintenance] backcharge failed", { code: error.code });
    return { ok: false, error: backchargeError(error.message) };
  }
  after(runBackground);
  refreshBackcharge();
  return { ok: true };
}

/** The owner approves or refuses a deduction waiting for him (approvals.decide + costs.view). */
export async function decideBackcharge(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "approvals.decide") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid(), approve: z.boolean() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_sub_backcharge", { p_id: parsed.data.id, p_approve: parsed.data.approve });
  if (error) {
    console.error("[maintenance] backcharge decide failed", { code: error.code });
    return { ok: false, error: backchargeError(error.message) };
  }
  refreshBackcharge();
  return { ok: true };
}

/** Withdraw one waiting (finance.manage + costs.view) or cancel an approved one (the owner), with a reason. */
export async function cancelBackcharge(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  const parsed = z.object({ id: z.uuid(), reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  if (!(session.role === "owner" || (can(session, "finance.manage") && can(session, "costs.view")))) return { ok: false, error: "noAccess" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_sub_backcharge", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    console.error("[maintenance] backcharge cancel failed", { code: error.code });
    return { ok: false, error: backchargeError(error.message) };
  }
  refreshBackcharge();
  return { ok: true };
}

// --- piece 4ز: a request the warranty doesn't cover → additional works to the client, a work order to a subcontractor ---

function refreshExtraWork() {
  revalidatePath("/maintenance");
  revalidatePath("/projects", "layout");
  revalidatePath("/dashboard");
}

const priceSchema = z
  .object({
    request: z.uuid(),
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().min(2).max(4000),
    amount: z.number().positive().max(100_000_000),
    /** the subcontractor's expected cost before the VAT we recover (costs.view) */
    cost: z.number().min(0).max(100_000_000).nullable(),
  })
  .strict();

/** Price the request to the client as additional works on its contract (quotes.manage); the owner's own is approved at once. */
export async function priceExtraWork(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { data: r, error } = await supabase.from("maintenance_requests").select("id, contract_id, covered").eq("id", v.request).eq("organization_id", session.organization.id).maybeSingle();
  if (error) return { ok: false, error: "invalid" };
  if (!r) return { ok: false, error: "noAccess" };
  if (r.covered) return { ok: false, error: "orderCovered" };
  const saved = await saveAddendum({ contract_id: r.contract_id, title: v.title, description: v.description, amount: v.amount, extra_days: 0, maintenance_request_id: r.id, submit: true });
  // a live addendum already on the request: the unique index answers 23505 (saveAddendum reads it as contractExists — Munira)
  if (!saved.ok) return { ok: false, error: saved.error === "invalid" || saved.error === "contractExists" ? "orderAddendumLive" : saved.error };
  if (v.cost != null && can(session, "costs.view")) {
    const { data: ad } = await supabase.from("addenda").select("id").eq("maintenance_request_id", r.id).not("status", "in", "(rejected,cancelled)").maybeSingle();
    if (ad) await saveAddendumCost({ addendum_id: ad.id, material_cost: 0, other_cost: v.cost });
  }
  refreshExtraWork();
  return { ok: true };
}

/** The approved additional works go to the client's page. */
export async function sendExtraWork(input: unknown): Promise<ActionResult> {
  const res = await sendAddendum(input);
  if (res.ok) refreshExtraWork();
  return res;
}

const orderSchema = z
  .object({
    addendum: z.uuid(),
    sub: z.uuid(),
    scope: z.string().trim().min(5).max(1000),
    amount: z.number().positive().max(100_000_000),
    includes_vat: z.boolean(),
  })
  .strict();

/** Offer the work to a subcontractor once the client accepted it (quotes.manage + costs.view); he answers from his page. */
export async function offerSubOrder(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view") || !can(session, "purchases.view")) return { ok: false, error: "noAccess" };
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("offer_sub_order", { p_addendum: v.addendum, p_sub: v.sub, p_scope: v.scope, p_amount: v.amount, p_includes_vat: v.includes_vat });
  if (error) {
    console.error("[maintenance] order failed", { code: error.code });
    return { ok: false, error: orderError(error.message) };
  }
  after(runBackground);
  refreshExtraWork();
  return { ok: true };
}

/** Take an offer back before he answered (a reason). */
export async function withdrawSubOrder(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view") || !can(session, "purchases.view")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid(), reason: z.string().trim().min(3).max(500) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_sub_order", { p_order: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    console.error("[maintenance] order withdraw failed", { code: error.code });
    return { ok: false, error: orderError(error.message) };
  }
  refreshExtraWork();
  return { ok: true };
}
