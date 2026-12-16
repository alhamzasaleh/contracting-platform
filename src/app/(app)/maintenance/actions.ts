"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { runBackground } from "@/lib/background";
import { forwardError } from "@/lib/maintenance-forward";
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
