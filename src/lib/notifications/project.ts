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
