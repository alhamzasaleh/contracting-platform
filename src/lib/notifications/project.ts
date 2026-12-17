import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Staff notifications name the project next to its number (owner, Dec 2026: one client with two
 * projects read the same). The database keeps only the number; the name is read when the
 * notification is shown or sent by ONE rule, `private.notification_project` (C- / Q- → its title,
 * AD- / PO- → its contract's, a maintenance request → its contract): the bell through
 * `notification_feed`, push / WhatsApp through `notification_project_of` (service role).
 */

/** «C-2026-004 · فلة الدكتور خالد», or the number alone. */
export const numberWithProject = (number: string, project: unknown) =>
  (typeof project === "string" && project.trim() ? `${number} · ${project.trim()}` : number);

/** One notification's params with its project's name, for push / WhatsApp; a failed read sends the number alone. */
export async function paramsWithProject(db: SupabaseClient<Database>, notificationId: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const { data, error } = await db.rpc("notification_project_of", { p_id: notificationId });
    const project = !error && typeof data === "string" && data.trim() ? data.trim() : null;
    return project ? { ...params, project } : params;
  } catch {
    return params;
  }
}

/**
 * A queued client / partner / subcontractor message with its project (owner, Dec 2026: «they don't
 * know our numbering»): `project_title` / `project_service` / `project_client` read when it is sent
 * (`public.client_message_project`). A failed read sends the message with the number as before.
 */
export async function clientMessageWithProject(db: SupabaseClient<Database>, messageId: string, params: Record<string, unknown>) {
  try {
    const { data, error } = await db.rpc("client_message_project", { p_id: messageId });
    if (error || !data || typeof data !== "object") return params;
    const d = data as { title?: unknown; service?: unknown; client?: unknown; supply?: unknown };
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return { ...params, project_title: str(d.title), project_service: str(d.service), project_client: str(d.client), ...(d.supply === true ? { project_supply: true } : {}) };
  } catch {
    return params;
  }
}

const SUB_LINK_KINDS = new Set(["sub_paid", "sub_agreement", "sub_warranty", "sub_agreement_sign", "sub_refund", "sub_order"]);

/**
 * Piece 4ح: a subcontractor's message says until when his page opens — read when it is SENT
 * (`public.client_message_sub_link`): `link_until` = the last day his live link opens, absent when none is
 * live (or the read failed) → the template that never names his page.
 */
export async function clientMessageWithSubLink(db: SupabaseClient<Database>, kind: string, messageId: string, params: Record<string, unknown>) {
  if (!SUB_LINK_KINDS.has(kind)) return params;
  const rest = { ...params };
  delete rest.link_until;
  try {
    const { data, error } = await db.rpc("client_message_sub_link", { p_message: messageId });
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row?.until) return rest;
    return { ...rest, link_until: row.until };
  } catch {
    return rest;
  }
}
