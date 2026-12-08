import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Staff notifications name the project next to its number (owner, Dec 2026: one client with two
 * projects read the same). The database keeps only the number in a notification's params; the
 * name (contracts.title / quotes.title) is read when the notification is shown or sent, so a
 * renamed project reads by its current name. A maintenance request's project is its contract.
 */
type WithParams = { kind: string; params: Record<string, unknown> };

const key = (n: WithParams) => {
  const v = n.kind === "maintenance_request" ? n.params.contract : n.params.number;
  return typeof v === "string" && v ? v : null;
};

/** The document numbers whose project name is wanted. */
export function projectNumbers(items: WithParams[]): Set<string> {
  const out = new Set<string>();
  for (const n of items) {
    const k = key(n);
    if (k) out.add(k);
    // a maintenance request's own number never names a project, but harmless to look up
    if (n.kind === "maintenance_request" && typeof n.params.number === "string") out.add(n.params.number);
  }
  return out;
}

/** Each notification with `params.project` = its project's name, when it has one. */
export function withProjects<T extends WithParams>(items: T[], titles: Map<string, string>): T[] {
  return items.map((n) => {
    const k = key(n);
    const title = k ? titles.get(k)?.trim() : undefined;
    return title ? { ...n, params: { ...n.params, project: title } } : n;
  });
}

/** «C-2026-004 · فلة الدكتور خالد», or the number alone. */
export const numberWithProject = (number: string, project: unknown) =>
  (typeof project === "string" && project.trim() ? `${number} · ${project.trim()}` : number);

type Db = SupabaseClient<Database>;

/** The names of these contracts / quotes in one organization (the reader's RLS applies; a failed read names nothing). */
export async function loadProjectTitles(db: Db, orgId: string, numbers: Set<string>): Promise<Map<string, string>> {
  const list = [...numbers];
  const out = new Map<string, string>();
  if (!list.length) return out;
  const [c, q] = await Promise.all([
    db.from("contracts").select("number, title").eq("organization_id", orgId).in("number", list),
    db.from("quotes").select("number, title").eq("organization_id", orgId).in("number", list),
  ]);
  for (const r of [...(q.data ?? []), ...(c.data ?? [])]) if (r.title?.trim()) out.set(r.number, r.title.trim());
  return out;
}

/** One notification's params with its project's name (push / WhatsApp senders, service role — filtered by its org). */
export async function paramsWithProject(db: Db, orgId: string, kind: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const item = { kind, params };
  try {
    const titles = await loadProjectTitles(db, orgId, projectNumbers([item]));
    return withProjects([item], titles)[0].params;
  } catch {
    return params; // the message goes out with the number alone
  }
}
