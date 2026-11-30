"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

const done = <T,>(data?: T): ActionResult<T> => {
  revalidatePath("/clients", "layout");
  return { ok: true, data };
};

function dbError(error: { code?: string; message: string }): ActionResult<never> {
  if (error.code === "42501" || /not allowed/.test(error.message)) return { ok: false, error: "noAccess" };
  if (/request not new/.test(error.message)) return { ok: false, error: "notNew" };
  if (/invalid date/.test(error.message)) return { ok: false, error: "dateInvalid" };
  console.error("[requests] db error", { code: error.code });
  return { ok: false, error: "error" };
}

const confirmSchema = z
  .object({
    id: z.uuid(),
    visit_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    visit_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  })
  .strict();

/** Confirm a website request: client (existing by number, else new) + survey booked on that day. */
export async function confirmServiceRequest(input: unknown): Promise<ActionResult<{ client: string; survey: string }>> {
  const session = await getSession();
  if (!can(session, "clients.manage")) return { ok: false, error: "noAccess" };
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const { data, error } = await (await createClient()).rpc("confirm_service_request", { p_id: v.id, p_client: null, p_visit_date: v.visit_date, p_visit_time: v.visit_time });
  if (error) return dbError(error);
  const r = data as { client?: string; survey?: string } | null;
  return done({ client: String(r?.client ?? ""), survey: String(r?.survey ?? "") });
}

export async function rejectServiceRequest(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "clients.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid(), reason: z.string().trim().max(500).nullable() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await (await createClient()).rpc("reject_service_request", { p_id: parsed.data.id, p_reason: parsed.data.reason || null });
  return error ? dbError(error) : done();
}

/** The owner removes a request that never became a client (PDPL: deletable on request). */
export async function deleteServiceRequest(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await (await createClient()).from("service_requests").delete().eq("id", parsed.data.id).eq("organization_id", session.organization.id).neq("status", "confirmed").select("id");
  if (error) return dbError(error);
  return data?.length ? done() : { ok: false, error: "notNew" };
}
