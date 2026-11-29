import "server-only";
import type { SessionContext } from "@/lib/auth/session";
import type { ServiceRequestRow } from "@/components/clients/requests-view";
import { sortRequests } from "@/lib/site";
import { createClient } from "@/lib/supabase/server";

/** «طلبات الموقع» (clients.view, RLS): every request of the organization + service names. */
export async function loadServiceRequests(session: SessionContext): Promise<{ rows: ServiceRequestRow[]; serviceNames: Record<string, string> }> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const en = session.profile.locale === "en";
  const [{ data: rows, error }, { data: services }] = await Promise.all([
    supabase
      .from("service_requests")
      .select("id, number, name, phone, city, district, services, latitude, longitude, visit_date, visit_time, notes, status, reject_reason, created_at, decided_at, client_id, survey_id")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("services").select("code, name_ar, name_en").eq("organization_id", orgId),
  ]);
  if (error) throw new Error("service requests");
  const clientIds = [...new Set((rows ?? []).map((r) => r.client_id).filter((x): x is string => !!x))];
  const surveyIds = [...new Set((rows ?? []).map((r) => r.survey_id).filter((x): x is string => !!x))];
  const [{ data: clients }, { data: surveys }] = await Promise.all([
    clientIds.length ? supabase.from("clients").select("id, number, name").in("id", clientIds) : Promise.resolve({ data: [] as { id: string; number: string; name: string }[] }),
    surveyIds.length ? supabase.from("surveys").select("id, number").in("id", surveyIds) : Promise.resolve({ data: [] as { id: string; number: string }[] }),
  ]);
  const clientById = new Map((clients ?? []).map((c) => [c.id, { number: c.number, name: c.name }]));
  const surveyById = new Map((surveys ?? []).map((v) => [v.id, { number: v.number }]));
  const serviceNames = Object.fromEntries((services ?? []).map((s) => [s.code, (en && s.name_en) || s.name_ar]));
  const list: ServiceRequestRow[] = (rows ?? []).map(({ client_id, survey_id, ...r }) => ({
    ...r,
    visit_time: r.visit_time ? r.visit_time.slice(0, 5) : null,
    latitude: r.latitude == null ? null : Number(r.latitude),
    longitude: r.longitude == null ? null : Number(r.longitude),
    client: (client_id && clientById.get(client_id)) || null,
    survey: (survey_id && surveyById.get(survey_id)) || null,
  }));
  return { rows: sortRequests(list), serviceNames };
}

/** How many requests wait for a decision (the clients page's «طلبات الموقع» badge). */
export async function countNewRequests(session: SessionContext): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from("service_requests").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id).eq("status", "new");
  return count ?? 0;
}
