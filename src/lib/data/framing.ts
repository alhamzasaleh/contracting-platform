import "server-only";
import { notFound } from "next/navigation";
import type { SessionContext } from "@/lib/auth/session";
import type { GypsumFraming } from "@/lib/engine";
import type { ServiceKind } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";

/**
 * The technician's framing document (owner, Nov 2026) for a quote (its current version) or a project
 * (its contract's agreed version): read from the version's frozen quantities — never re-priced, no
 * price at all (quotes.view, like the bill of quantities). Versions saved before the framing was
 * frozen have none: the page says to price the quote again.
 */
export type FramingDoc = {
  kind: "quote" | "project";
  number: string;
  quoteNumber: string;
  version: number;
  option: string | null;
  date: string;
  client: { name: string; city: string | null };
  service: ServiceKind;
  framing: GypsumFraming | null;
  /** why there is no framing: the survey has totals only, or the version was saved before framing existed */
  missing: "total" | "old" | null;
};

type Option = { version: number; label: string };
const optionLabel = (options: unknown, version: number) => (Array.isArray(options) ? ((options as Option[]).find((o) => o.version === version)?.label ?? null) : null);
const framingOf = (quantities: unknown): Pick<FramingDoc, "framing" | "missing"> => {
  const q = quantities as { framing?: GypsumFraming; gypsumRooms?: unknown[] } | null;
  const f = q?.framing;
  if (f && Array.isArray(f.rooms) && f.rooms.length > 0) return { framing: { ...f, listed: f.listed ?? { c: true, omega: true, angle: true, hanger: true } }, missing: null };
  return { framing: null, missing: q?.gypsumRooms?.length ? "old" : "total" };
};

export async function loadQuoteFraming(session: SessionContext, number: string): Promise<FramingDoc> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: q } = await supabase.from("quotes").select("id, number, service, client_id, current_version, options").eq("organization_id", orgId).eq("number", number).maybeSingle();
  if (!q) notFound();
  const [{ data: client }, { data: v }] = await Promise.all([
    supabase.from("clients").select("name, city").eq("id", q.client_id).maybeSingle(),
    supabase.from("quote_versions").select("version, created_at, quantities").eq("quote_id", q.id).eq("version", q.current_version).maybeSingle(),
  ]);
  if (!v || q.service === "items") notFound();
  return {
    kind: "quote", number: q.number, quoteNumber: q.number, version: v.version, option: optionLabel(q.options, v.version), date: v.created_at,
    client: client ?? { name: "—", city: null }, service: q.service, ...framingOf(v.quantities),
  };
}

export async function loadProjectFraming(session: SessionContext, number: string): Promise<FramingDoc> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  // through the functions (owner, Dec 2026): a field supervisor (projects.quantities) opens the plan of his
  // accepted projects; quotes.view any contract — per-project access is checked by the database
  const pc = (await supabase.rpc("project_contracts", { p_org: orgId, p_number: number })).data?.[0];
  // a supply-and-install order (items) has no framing plan
  if (!pc || pc.service === "items") notFound();
  const { data: q, error } = await supabase.rpc("project_quantities", { p_contract: pc.id });
  if (error || !q) notFound();
  return {
    kind: "project", number: pc.number, quoteNumber: q.quote_number ?? "—", version: q.version, option: optionLabel(q.options as never, q.version), date: q.created_at,
    client: { name: pc.client_name, city: pc.client_city }, service: pc.service as ServiceKind, ...framingOf({ framing: q.framing, gypsumRooms: q.has_rooms ? [true] : [] }),
  };
}
