import "server-only";
import { projectLabel } from "@/lib/project-label";
import { can, type SessionContext } from "@/lib/auth/session";
import { projectHref } from "@/lib/finance";
import { inputVatSummary, type VatPeriod, type VatSummaryPeriod } from "@/lib/finance/input-vat";
import { createClient } from "@/lib/supabase/server";

export type InputVatProject = { key: string; number: string | null; client: string | null; href: string | null; open: number; recovered: number };
export type InputVatData = {
  open: number;
  recovered: number;
  noNumber: number;
  periods: VatSummaryPeriod[];
  projects: InputVatProject[];
  canManage: boolean;
  today: string;
};

/**
 * The «ضريبة المشتريات» tab of the finance page (owner, Dec 2026): finance.view + purchases.view (the
 * purchases' own read permission — RLS and the member's projects apply). null without them.
 */
export async function loadInputVat(session: SessionContext, today: string): Promise<InputVatData | null> {
  if (!can(session, "finance.view") || !can(session, "purchases.view")) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: purchases, error }, { data: periods, error: pErr }, { data: me }] = await Promise.all([
    supabase.from("purchases").select("id, number, contract_id, supplier_vat, invoice_date, recorded_at, vat, vat_in_cost").eq("organization_id", orgId).eq("status", "recorded").gt("vat", 0).limit(20000),
    supabase.from("input_vat_periods").select("id, period, expected, recovered, recovered_on, closed_at, note").eq("organization_id", orgId),
    // closing covers every project (the database refuses a member limited to some): offered only then
    supabase.from("memberships").select("role, project_scope").eq("organization_id", orgId).eq("user_id", session.userId).maybeSingle(),
  ]);
  if (error) throw error;
  if (pErr) throw pErr;
  const rows = (purchases ?? []).filter((p) => p.recorded_at).map((p) => ({ ...p, recorded_at: p.recorded_at!, vat: Number(p.vat), vat_in_cost: p.vat_in_cost ?? null }));
  const closed: VatPeriod[] = (periods ?? []).map((q) => ({ ...q, expected: Number(q.expected), recovered: Number(q.recovered) }));
  const s = inputVatSummary(rows, closed, today);
  const ids = [...s.projects.keys()].filter(Boolean);
  const { data: contracts } = ids.length ? await supabase.from("contracts").select("id, number, title, clients(name)").in("id", ids) : { data: [] };
  const byId = new Map((contracts ?? []).map((c) => [c.id, c]));
  const links = { contracts: can(session, "quotes.view"), projects: can(session, "projects.view") };
  const projects: InputVatProject[] = [...s.projects.entries()]
    .map(([key, v]) => {
      const c = key ? byId.get(key) : null;
      const name = c ? ((c as unknown as { clients: { name: string } | null }).clients?.name ?? null) : null;
      const client = name ? projectLabel(name, (c as unknown as { title: string | null }).title) : null;
      return { key, number: c?.number ?? null, client, href: c ? projectHref(c.number, links) : null, ...v };
    })
    .filter((p) => p.open > 0 || p.recovered > 0)
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : b.open + b.recovered - (a.open + a.recovered)));
  return { open: s.open, recovered: s.recovered, noNumber: s.noNumber, periods: s.periods, projects, canManage: can(session, "finance.manage") && (me?.role === "owner" || me?.project_scope === "all"), today };
}
