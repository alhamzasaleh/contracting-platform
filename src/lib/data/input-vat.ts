import "server-only";
import { projectLabel } from "@/lib/project-label";
import { can, type SessionContext } from "@/lib/auth/session";
import { projectHref } from "@/lib/finance";
import { inputVatSummary, type VatCredit, type VatPeriod, type VatSummary, type VatSummaryPeriod, type VatVoucher } from "@/lib/finance/input-vat";
import { createClient } from "@/lib/supabase/server";

export type InputVatProject = { key: string; number: string | null; client: string | null; href: string | null; open: number; recovered: number };
export type InputVatData = {
  open: number;
  recovered: number;
  noNumber: number;
  /** subcontractors' vouchers without his tax invoice; `href` to his page when the viewer may open it */
  noInvoice: Omit<VatSummary["noInvoice"], "subs"> & { subs: { number: string; name: string; href: string | null }[] };
  /** subcontractors' VAT on invoices before the company's VAT registration */
  beforeReg: number;
  periods: VatSummaryPeriod[];
  projects: InputVatProject[];
  canManage: boolean;
  today: string;
  /** subcontractors' credit notes expected and not in (piece 5ج-2): the closing dialog warns */
  creditsDue?: { vat: number; subs: { number: string; name: string; href: string | null }[] };
};

/**
 * The «ضريبة المشتريات» tab of the finance page (owner, Dec 2026): finance.view + purchases.view (the
 * purchases' own read permission — RLS and the member's projects apply). null without them.
 */
export async function loadInputVat(session: SessionContext, today: string): Promise<InputVatData | null> {
  if (!can(session, "finance.view") || !can(session, "purchases.view")) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: purchases, error }, { data: periods, error: pErr }, { data: me }, vouchers, vatSince] = await Promise.all([
    supabase.from("purchases").select("id, number, contract_id, supplier_vat, invoice_date, recorded_at, vat, vat_in_cost").eq("organization_id", orgId).eq("status", "recorded").gt("vat", 0).limit(20000),
    supabase.from("input_vat_periods").select("id, period, expected, expected_subs, vat_since, recovered, recovered_on, closed_at, note").eq("organization_id", orgId),
    // closing covers every project (the database refuses a member limited to some): offered only then
    supabase.from("memberships").select("role, project_scope").eq("organization_id", orgId).eq("user_id", session.userId).maybeSingle(),
    loadVatVouchers(supabase, orgId),
    loadVatSince(supabase, orgId),
  ]);
  const [credits, due] = await Promise.all([
    loadVatCredits(supabase, orgId),
    // what is expected now (the database's rule) with the subcontractors' names
    supabase.rpc("sub_credits_expected", { p_org: orgId }).then(async ({ data, error }) => {
      if (error) throw error;
      const rows = (data ?? []) as { subcontractor_id: string; vat: number }[];
      const ids = [...new Set(rows.map((r) => r.subcontractor_id))];
      const { data: subs, error: sErr } = ids.length ? await supabase.from("subcontractors").select("id, number, name").in("id", ids) : { data: [], error: null };
      if (sErr) throw sErr;
      return { vat: Math.round(rows.reduce((a, r) => a + Number(r.vat), 0) * 100) / 100, subs: (subs ?? []).map((x) => ({ number: x.number, name: x.name })) };
    }),
  ]);
  if (error) throw error;
  if (pErr) throw pErr;
  const rows = (purchases ?? []).filter((p) => p.recorded_at).map((p) => ({ ...p, recorded_at: p.recorded_at!, vat: Number(p.vat), vat_in_cost: p.vat_in_cost ?? null }));
  const closed: VatPeriod[] = (periods ?? []).map((q) => ({ ...q, expected: Number(q.expected), expected_subs: Number(q.expected_subs ?? 0), recovered: Number(q.recovered) }));
  const s = inputVatSummary(rows, closed, today, vouchers, vatSince, credits);
  // his page: purchases.view (the tab's guard) + costs.view
  const subLink = can(session, "costs.view");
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
    .filter((p) => Math.abs(p.open) > 0.005 || Math.abs(p.recovered) > 0.005)
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : b.open + b.recovered - (a.open + a.recovered)));
  const subHref = (number: string) => (subLink ? `/projects/subcontractors/${encodeURIComponent(number)}` : null);
  const noInvoice = { ...s.noInvoice, subs: s.noInvoice.subs.map((x) => ({ ...x, href: subHref(x.number) })) };
  const periodsOut = s.periods.map((x) => ({ ...x, reviewSubs: x.reviewSubs.map((r) => ({ ...r, href: subHref(r.number) })), creditSubs: x.creditSubs.map((r) => ({ ...r, href: subHref(r.number) })) }));
  const creditsDue = { vat: due.vat, subs: due.subs.map((x) => ({ ...x, href: subHref(x.number) })) };
  return { open: s.open, recovered: s.recovered, noNumber: s.noNumber, noInvoice, beforeReg: s.beforeReg, periods: periodsOut, projects, canManage: can(session, "finance.manage") && (me?.role === "owner" || me?.project_scope === "all"), today, creditsDue };
}

type Client = Awaited<ReturnType<typeof createClient>>;

/** subcontractors' vouchers carrying VAT (piece 2c-1), through the database (agreements' RLS asks costs.view) */
export async function loadVatVouchers(supabase: Client, orgId: string): Promise<(VatVoucher & { sub_vat: string | null; taxable: number })[]> {
  const { data, error } = await supabase.rpc("input_vat_vouchers", { p_org: orgId });
  if (error) throw error;
  return (data ?? []).map((v) => ({
    // an offset of a repair deduction (4هـ-3) has no voucher number: "" (said «تسوية بالمقاصة» where shown)
    id: v.id, number: v.number ?? "", contract_id: v.contract_id, sub: { number: v.sub_number, name: v.sub_name }, sub_vat: v.sub_vat,
    invoice_number: v.invoice_number, invoice_date: v.invoice_date, paid_on: v.paid_on, invoice_set_at: v.invoice_set_at,
    taxable: Number(v.taxable), vat: Number(v.vat), invoice_review: v.invoice_review,
  }));
}

/** the company's VAT registration day (Riyadh), null while it has no VAT number */
export async function loadVatSince(supabase: Client, orgId: string): Promise<string | null> {
  const { data, error } = await supabase.from("organizations").select("vat_since").eq("id", orgId).maybeSingle();
  if (error) throw error;
  const at = (data as { vat_since?: string | null } | null)?.vat_since;
  return at ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(at)) : null;
}

/** subcontractors' credit notes (piece 5ج-2), through the database (finance.view + purchases.view, project scope) */
export async function loadVatCredits(supabase: Client, orgId: string): Promise<VatCredit[]> {
  const { data, error } = await supabase.rpc("input_vat_sub_credits", { p_org: orgId });
  if (error) throw error;
  return (data ?? []).map((n) => ({
    id: n.id, note_number: n.note_number, note_date: n.note_date, recorded_at: n.recorded_at, net: Number(n.net), vat: Number(n.vat), contract_id: n.contract_id,
    sub: { number: n.sub_number, name: n.sub_name }, sub_vat: n.sub_vat, invoice_number: n.invoice_number, payment_number: n.payment_number,
  }));
}
