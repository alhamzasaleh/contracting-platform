import { loadBoxNow, loadCustody } from "@/lib/data/finance";
import { DEFAULT_SUB_PAYDAY, workRaisesOf, type WorkRaise } from "@/lib/subcontractors/payday";
import { riyadhDay } from "@/lib/inbox";
import { portalVatShown, portalVatWords } from "@/lib/subcontractors/portal";
import type { SubWarrantyRow } from "@/lib/subcontractors/link";
import { termChanges, type AgreementVersion, type SignedTerm, type TermChange } from "@/lib/subcontractors/agreement";
import type { ReceiptAck } from "@/lib/subcontractors/receipt";
import { agreementTotal, type AgreementVat } from "@/lib/subcontractors";
import { dueOfWork } from "@/lib/items/subcontractor";
import "server-only";
import type { SubDue } from "@/components/subcontractors/sub-dues";
import { projectLabel } from "@/lib/project-label";
import { notFound } from "next/navigation";
import { voucherInQoyod } from "@/lib/subcontractors";
import { agreementTaken, subStatement } from "@/lib/subcontractors/statement";
import { aiConfigured } from "@/lib/ai/invoice";
import { can, type SessionContext } from "@/lib/auth/session";
import type { ServiceKind } from "@/lib/pricing";
import { once, rows } from "@/lib/data/query";
import { loadStaffNames } from "@/lib/data/staff";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);
/** area = the accepted quote's measured m² (pre-fills a new agreement) */
type ProjectRef = { id: string; number: string; client: string; area?: number };

async function projects(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, canSee: boolean): Promise<ProjectRef[]> {
  if (!canSee) return [];
  // the list through project_contracts: a field supervisor (projects.view, no contract reads) charges his petty
  // cash to his projects too; the quoted area (pre-fills an agreement) only where the contract can be read
  const [{ data: list }, { data: contracts }] = await Promise.all([
    supabase.rpc("project_contracts", { p_org: orgId }),
    supabase.from("contracts").select("id, quote_id, quote_version").eq("organization_id", orgId).eq("status", "accepted"),
  ]);
  const accepted = (list ?? []).filter((c) => c.status === "accepted").sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const quoteIds = [...new Set((contracts ?? []).map((c) => c.quote_id))];
  const { data: versions } = quoteIds.length
    ? await supabase.from("quote_versions").select("quote_id, version, client_view").eq("organization_id", orgId).in("quote_id", quoteIds)
    : { data: [] as { quote_id: string; version: number; client_view: unknown }[] };
  const quoteOf = new Map((contracts ?? []).map((c) => [c.id, c]));
  const areaOf = (contract: string) => {
    const c = quoteOf.get(contract);
    if (!c) return undefined;
    const v = (versions ?? []).find((x) => x.quote_id === c.quote_id && x.version === c.quote_version)?.client_view as { workTypes?: { area?: number }[] } | null;
    const a = (v?.workTypes ?? []).reduce((s, w) => s + Number(w.area ?? 0), 0);
    return a > 0 ? Math.round(a * 100) / 100 : undefined;
  };
  return accepted.map((c) => ({ id: c.id, number: c.number, client: projectLabel(c.client_name, c.title), area: areaOf(c.id) }));
}

export type SubAgreementView = {
  /** what was taken off him on it (`agreementTaken`, the database's `sub_taken_at`): offsets on it + what its deductions still hold */
  taken_now?: number;
  id: string; subcontractor_id: string; contract_id: string; scope: string; basis: "lump" | "per_m2"; rate: number; quantity_m2: number | null;
  schedule: "weekly" | "progress" | "stages"; status: "active" | "closed";
  /** stages schedule: his payments tied to the order's stages (subcontractor_dues) */
  dues?: SubDue[];
  /** his warranty follows the project's (piece 4c); null = the contract has none */
  warranty?: SubWarrantyRow | null;
  /** recorded automatically from project progress (progress schedule) */
  auto_progress: boolean;
  /** an accepted addendum (number) grew this project: review the agreement (any edit clears it) */
  review?: string | null;
  /** his VAT on it (piece 2a): rate, whether the price includes it, his registration day (null = not registered) */
  vat?: AgreementVat;
  /** confirm whether the price includes VAT (database's mark; any staff save clears it) */
  vat_review?: boolean;
  /** amount = the total (his balance counts it); net + vat its split */
  work: { id: string; work_date: string; /** the Riyadh day it was recorded: due from the later of the two (piece 4d) */ recorded?: string; /** each later increase on its own day (Abdulaziz, Dec 2026) */ raises?: WorkRaise[]; quantity_m2: number | null; percent: number | null; amount: number; net?: number; vat?: number; note: string | null; auto: boolean }[];
  payments: { id: string; number: string; paid_on: string; amount: number; method: string; reference: string | null; /** the bank's transfer proof is attached */ proof?: boolean; /** the file of his tax invoice is attached (Saleh, Dec 2026) */ invoice_file?: boolean;
    /** his VAT within it (database, piece 2b) and his tax invoice number */ vat?: number; invoice_number?: string | null;
    /** the VAT on his invoice (Saleh, «أ»): the voucher carries it; review = the estimate moved since («راجع فاتورته») */
    invoice_vat?: number | null; invoice_review?: boolean; invoice_vat_now?: number | null; /** his invoice's own date */ invoice_date?: string | null;
    /** (owner) it may already be in Qoyod: it can't be cancelled here yet */ inQoyod?: boolean;
    /** a closed VAT quarter covers it (its first day): no cancelling nor changing his invoice until reopened */ closedQuarter?: string | null;
    /** his answer from his page (piece 5أ) and when the voucher was issued («بانتظار تأكيده» only for new ones) */ ack?: ReceiptAck | null; created_at?: string }[];
  /** vouchers the owner cancelled: kept with their number and reason, counted nowhere */
  voids?: SubVoid[];
  /** a repair deduction settling his work on this agreement (4هـ-3 rule 6): no money, no voucher number; it carries
   *  his VAT on the work it settles and takes his tax invoice like a voucher */
  offsets?: (SubAgreementView["payments"][number] & { backcharge_id: string })[];
  /** repair costs taken off his balance (piece 4هـ-2): approved ones count like a payment, the rest are said */
  backcharges?: SubBackcharge[];
  /** money he gave back (piece 5ج-1): live ones are taken off what he was paid; cancelled ones are said */
  receipts?: SubReceipt[];
  /** his credit notes (piece 5ج-2): they lower our input VAT only — his balance never moves */
  credit_notes?: SubCreditNote[];
  /** the VAT a note of his is expected for now (database's rule) and the invoice to name; null = none */
  credit_due?: SubCreditDue | null;
  /** piece 5ب: its SA- number, the materials side, its dates, when it was made */
  number?: string; supplies?: "us" | "sub" | null; starts_on?: string | null; ends_on?: string | null; created_at?: string;
  /** the versions sent for his signature (newest first) and what staff changed after he signed */
  versions?: AgreementVersion[]; changed?: TermChange[];
  /** the project's delivery day (contract start + duration + accepted additional works' days) */
  delivery?: string | null;
  /** made when he accepted an extra-work order on his page (piece 4ز): when he accepted it */
  from_order?: string | null;
};
export type SubBackcharge = {
  id: string; amount: number; status: "pending" | "approved" | "rejected" | "cancelled"; note: string | null;
  /** piece 4هـ-3: our VAT on it (a registered subcontractor) and our tax invoice / the credit note that cancelled it */
  vat?: number; invoice?: string | null; credit_note?: string | null;
  /** the request it is for (staff only) and the Riyadh day it was approved / cancelled */
  request: string | null; on: string | null; /** the day it was recorded (a waiting one has no day of its own yet) */ created_on?: string; cancelled_on: string | null; cancel_reason: string | null; auto: boolean;
};
export type SubReceipt = {
  id: string; number: string; received_on: string; amount: number; method: "cash" | "transfer"; reference: string | null;
  /** what it settled: money paid ahead of his work, or a repair cost taken off him */ about: "refund" | "repair" | "mixed";
  status: "live" | "cancelled"; cancel_reason: string | null; cancelled_on: string | null; /** the bank's proof is attached */ proof?: boolean; created_at: string;
};
export type SubCreditNote = {
  id: string; payment_id: string | null; number: string; date: string; net: number; vat: number; /** his file is attached */ file: boolean;
  /** his invoice it lowers */ invoice_number: string | null;
  removed: boolean; removed_on: string | null; removed_reason: string | null; /** a closed VAT quarter covers it (its first day) */ closedQuarter?: string | null;
};
export type SubCreditDue = { vat: number; net: number; payment_id: string; invoice_number: string; invoice_date: string };
export type SubVoid = { id: string; number: string; paid_on: string; amount: number; method: string; reason: string; cancelled_at: string; /** its transfer proof stays reachable */ proof?: boolean; /** and the file of his invoice */ invoice_file?: boolean; /** he had confirmed it from his page before it was cancelled (piece 5أ) */ received_at?: string | null };
export type SubcontractorsData = {
  /** the viewer decides repair deductions (approvals.decide + costs.view) */
  decideBackcharges?: boolean;
  subs: { id: string; number: string; name: string; phone: string | null; services: ServiceKind[]; iban: string | null; vat_number: string | null; /** the day his VAT registration took effect */ vat_since?: string | null; /** estimated by the database for an existing subcontractor: to confirm from his certificate */ vat_since_estimated?: boolean; /** the buyer's address on our tax invoice for a repair deduction (4هـ-3) */ address?: string | null; city?: string | null; /** his unified number, printed on our invoice to him */ cr_number?: string | null; notes: string | null; is_active: boolean }[];
  /** his page's latest link not revoked (live or expired: «انتهى رابطه») — the token is shown only once (purchases.manage) */
  links?: { subcontractor_id: string; created_at: string; expires_at: string }[];
  /** finance.view: opens the payment vouchers */
  canSeeVouchers?: boolean;
  /** the viewer sees every project (owner or project scope «all»): totals are his whole account and his page link can be issued */
  allProjects?: boolean;
  /** project links: /contracts (quotes.view) else /projects (projects.view) else text */
  projectLinks?: { contracts: boolean; projects: boolean };
  agreements: SubAgreementView[];
  projects: ProjectRef[];
  canManage: boolean;
  canPay: boolean;
  /** their prices on the pricing screen (costs.view only) */
  rates?: { subcontractor_id: string; basis: "external_per_unit" | "external_lump"; rate: number }[];
  /** the days of the bank / box balances typed on the home page (finance.manage): a payment dated before isn't counted in them */
  balanceDays?: { bank: string | null; box: string | null };
  /** who his credit note is made out to (Sara, 5ج-2): our legal name and VAT number */
  buyer?: { legal: string; vat: string | null };
  /** the VAT % of the company's settings: his work carries it from his registration day */
  vatRate?: number;
  /** the owner may cancel a voucher (with a reason) */
  canCancel?: boolean;
  /** the Riyadh day the page was read (the list's «late» flag) */
  today?: string;
  /** the subcontractors' payday: 0 = Sunday … 6 = Saturday (piece 4d, Thursday by default) */
  payday?: number;
};

/** an agreement's versions for the screens, and what staff changed after his latest signature */
function agreementSign(
  g: Partial<Record<SignedTerm, unknown>>, includesVat: boolean | null | undefined, edited: string[] | null | undefined,
  rows: (AgreementVersion & { terms: unknown })[],
): { versions: AgreementVersion[]; changed: TermChange[] } {
  const versions = rows.map(({ terms: _t, ...v }) => v);
  const signed = rows.find((v) => v.status === "signed");
  const changed = termChanges({ ...g, price_includes_vat: includesVat }, (signed?.terms ?? null) as Partial<Record<SignedTerm, unknown>> | null, edited);
  return { versions, changed };
}

export async function loadSubcontractors(session: SessionContext): Promise<SubcontractorsData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const agreementsP = once(supabase.from("subcontractor_agreements").select("id, number, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, status, auto_progress, review_addendum_id, review_measurement_id, price_includes_vat, vat_review, supplies, starts_on, ends_on, created_at, terms_edited").eq("organization_id", orgId).order("created_at", { ascending: false }));
  const [{ data: subs }, { data: agreements }, { data: work }, { data: payments }, projectList, reviewAds, rates, links, { data: me }, dues, balances, voids, qoyodJobs, vatRate, closedVouchers, warranties, payday, backcharges, acks, versions, deliveries, receipts, creditNotes, creditDue, creditClosed, fromOrders, invoiceFiles] = await Promise.all([
    supabase.from("subcontractors").select("id, number, name, phone, services, iban, vat_number, vat_since, vat_since_estimated, address, city, cr_number, notes, is_active").eq("organization_id", orgId).order("name"),
    agreementsP,
    supabase.from("subcontractor_work").select("id, agreement_id, work_date, quantity_m2, percent, amount, net, vat, note, auto, created_at, raises").eq("organization_id", orgId).order("work_date", { ascending: false }).limit(5000),
    // vouchers and the offsets of repair deductions (4هـ-3): split below — an offset is never a payment to him
    supabase.from("subcontractor_payments").select("id, number, agreement_id, paid_on, amount, method, backcharge_id, reference, proof_type, vat, invoice_number, invoice_vat, invoice_review, invoice_vat_now, invoice_date, created_at").in("method", ["transfer", "cash", "cheque", "offset"]).eq("organization_id", orgId).order("paid_on", { ascending: false }).limit(5000),
    projects(supabase, orgId, can(session, "quotes.view")),
    // the addenda an agreement must be reviewed for (chained onto the agreements)
    agreementsP.then(({ data }) => {
      const reviewIds = [...new Set((data ?? []).map((g) => g.review_addendum_id).filter((x): x is string => !!x))];
      const sheetIds = [...new Set((data ?? []).map((g) => g.review_measurement_id).filter((x): x is string => !!x))];
      // an accepted addendum or a signed measurement sheet: either may change the quantity
      return Promise.all([
        reviewIds.length ? rows(supabase.from("addenda").select("id, number").in("id", reviewIds)) : [],
        sheetIds.length ? rows(supabase.from("contract_measurements").select("id, number").in("id", sheetIds)) : [],
      ]).then(([a, m]) => [...a, ...m]);
    }),
    can(session, "costs.view")
      ? rows(supabase.from("labour_rates").select("subcontractor_id, basis, rate").eq("organization_id", orgId).eq("is_active", true).not("subcontractor_id", "is", null))
      : Promise.resolve([]),
    can(session, "purchases.manage")
      ? rows(supabase.from("subcontractor_portal_links").select("subcontractor_id, created_at, expires_at").eq("organization_id", orgId).is("revoked_at", null).order("created_at", { ascending: false }))
      : Promise.resolve([] as { subcontractor_id: string; created_at: string; expires_at: string }[]),
    supabase.from("memberships").select("project_scope").eq("organization_id", orgId).eq("user_id", session.userId).maybeSingle(),
    // his schedule on stages agreements (purchases.view + costs.view — the agreements' own read)
    rows(supabase.from("subcontractor_dues").select("agreement_id, seq, percent, amount, event, stage, due_at").eq("organization_id", orgId).order("seq")),
    can(session, "finance.manage")
      ? rows(supabase.from("finance_settings").select("cash_balance_on, box_balance_on").eq("organization_id", orgId))
      : Promise.resolve([] as { cash_balance_on: string | null; box_balance_on: string | null }[]),
    rows(supabase.from("subcontractor_payments_void").select("id, agreement_id, number, paid_on, amount, method, reason, cancelled_at, proof_type").eq("organization_id", orgId).order("paid_on", { ascending: false }).limit(1000)),
    // the owner cancels vouchers: which ones may already be in Qoyod (same rule as the database)
    session.role === "owner"
      ? rows(supabase.from("qoyod_sync_jobs").select("entity_id, status, first_claimed_at, last_error").eq("organization_id", orgId).eq("entity_type", "subcontractor_payment").limit(20000))
      : Promise.resolve([] as { entity_id: string; status: string; first_claimed_at: string | null; last_error: string | null }[]),
    // his VAT rate (the database's split uses the same; 15 by default)
    loadVatRate(supabase, orgId),
    // vouchers a closed VAT quarter covers (piece 2c-1): cancelling / changing his invoice waits for its reopening
    can(session, "finance.view") || can(session, "costs.view")
      ? supabase.rpc("sub_vouchers_closed", { p_org: orgId }).then(({ data, error }) => {
          if (error) throw error;
          return new Map((data ?? []).map((r) => [r.id, r.period]));
        })
      : Promise.resolve(new Map<string, string>()),
    // his warranty follows the project's (piece 4c; the subcontractors pages' guard purchases.view + costs.view)
    supabase.rpc("sub_agreement_warranties", { p_org: orgId }).then(({ data, error }) => {
      if (error) throw error;
      return new Map((data ?? []).map((r) => [r.agreement_id, { months: r.months, handover_on: r.handover_on, ends_on: r.ends_on }]));
    }),
    // his payday's weekday (any member: finance_settings needs finance.view)
    supabase.rpc("sub_payday", { p_org: orgId }).then(({ data, error }) => {
      if (error) throw error;
      return typeof data === "number" ? data : DEFAULT_SUB_PAYDAY;
    }),
    // repair costs taken off his balance (piece 4هـ-2; read like his vouchers, within the viewer's projects)
    supabase.from("subcontractor_backcharges").select("id, agreement_id, maintenance_id, amount, net, vat, invoice_number, credit_note_number, status, note, auto, created_at, decided_at, cancelled_at, cancel_reason").eq("organization_id", orgId).order("created_at").then(async ({ data, error }) => {
      if (error) throw error;
      const ids = [...new Set((data ?? []).map((b) => b.maintenance_id))];
      // the request's number where the viewer reads requests (projects.view)
      const mr = ids.length ? await rows(supabase.from("maintenance_requests").select("id, number").in("id", ids)) : [];
      const num = new Map(mr.map((m) => [m.id, m.number]));
      return (data ?? []).map((b) => ({ ...b, request: num.get(b.maintenance_id) ?? null }));
    }),
    // his answers on his vouchers from his page (piece 5أ; read like his vouchers, never the IP)
    // a failed read throws: never «بانتظار تأكيده» on a voucher he confirmed (Munira)
    supabase.from("subcontractor_payment_acks").select("payment_id, status, received_at, reported_at, note, user_agent").eq("organization_id", orgId).order("created_at", { ascending: false }).limit(5000).then(({ data, error }) => {
      if (error) throw error;
      return new Map((data ?? []).map(({ payment_id, ...a }) => [payment_id, a as ReceiptAck]));
    }),
    // piece 5ب: his signature on each agreement (a failed read never shows «unsigned» silently)
    supabase.from("subcontractor_agreement_versions").select("agreement_id, version, status, sent_at, signed_at, signed_name, user_agent, remark, remark_at, withdrawn_reason, terms").eq("organization_id", orgId).order("version", { ascending: false }).limit(5000).then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
    // the project's delivery: the send dialog warns when his end date falls after it (piece 5ب, ق2)
    supabase.rpc("sub_agreement_deliveries", { p_org: orgId }).then(({ data, error }) => {
      if (error) console.error("[subcontractors] deliveries failed", { code: error.code });
      return new Map(((data ?? []) as { agreement_id: string; delivery: string }[]).map((d) => [d.agreement_id, d.delivery]));
    }),
    // money he gave back (piece 5ج-1; read like his vouchers, within the viewer's projects) — a failed read throws:
    // never a balance that leaves it out
    supabase.from("subcontractor_receipts").select("id, agreement_id, number, received_on, amount, method, reference, proof_type, about, status, cancel_reason, cancelled_at, created_at").eq("organization_id", orgId).order("received_on", { ascending: false }).limit(5000).then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
    // his credit notes (piece 5ج-2): read like his receipts, removed ones kept with their reason
    supabase.from("subcontractor_credit_notes").select("id, agreement_id, payment_id, invoice_number, note_number, note_date, net, vat, file_type, removed_at, removed_reason, created_at").eq("organization_id", orgId).order("note_date", { ascending: false }).limit(5000).then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
    // the VAT a note is expected for, per agreement (the database's one rule)
    supabase.rpc("sub_credits_expected", { p_org: orgId }).then(({ data, error }) => {
      if (error) throw error;
      return new Map(((data ?? []) as { agreement_id: string; vat: number; net: number; payment_id: string; invoice_number: string; invoice_date: string }[]).map((d) => [d.agreement_id, d]));
    }),
    // notes a closed VAT quarter covers: not removable until it is reopened
    supabase.rpc("sub_credits_closed", { p_org: orgId }).then(({ data, error }) => {
      if (error) throw error;
      return new Map(((data ?? []) as { id: string; period: string }[]).map((d) => [d.id, d.period]));
    }),
    // agreements made when he accepted an extra-work order on his page (piece 4ز): his acceptance is his consent
    supabase.from("subcontractor_orders").select("agreement_id, answered_at").eq("organization_id", orgId).eq("status", "accepted").not("agreement_id", "is", null).then(({ data, error }) => {
      if (error) throw error;
      return new Map((data ?? []).map((o) => [o.agreement_id as string, o.answered_at as string]));
    }),
    // vouchers carrying the file of his tax invoice (Saleh, Dec 2026; read like his vouchers)
    rows(supabase.from("subcontractor_invoice_files").select("payment_id").eq("organization_id", orgId).limit(10000)).then((r) => new Set(r.map((f) => f.payment_id))),
  ]);
  const subOf = new Map((subs ?? []).map((x) => [x.id, x]));
  return {
    subs: subs ?? [],
    links,
    allProjects: session.role === "owner" || (me?.project_scope ?? "all") === "all",
    projectLinks: { contracts: can(session, "quotes.view"), projects: can(session, "projects.view") },
    canSeeVouchers: can(session, "finance.view"),
    agreements: (agreements ?? []).map(({ review_addendum_id, review_measurement_id, price_includes_vat, terms_edited, ...g }) => ({
      ...g,
      ...agreementSign(g, price_includes_vat, terms_edited, versions.filter((v) => v.agreement_id === g.id)),
      delivery: deliveries.get(g.id) ?? null,
      from_order: fromOrders.get(g.id) ?? null,
      vat: agreementVat(subOf.get(g.subcontractor_id), { price_includes_vat }, vatRate),
      review: review_addendum_id || review_measurement_id ? (reviewAds?.find((a) => a.id === (review_addendum_id ?? review_measurement_id))?.number ?? null) : null, rate: n(g.rate), quantity_m2: g.quantity_m2 == null ? null : n(g.quantity_m2),
      work: (work ?? []).filter((w) => w.agreement_id === g.id).map(({ created_at, raises, ...w }) => ({ ...w, recorded: riyadhDay(created_at), raises: workRaisesOf(raises), amount: n(w.amount), net: n(w.net ?? w.amount), vat: n(w.vat ?? 0), quantity_m2: w.quantity_m2 == null ? null : n(w.quantity_m2), percent: w.percent == null ? null : n(w.percent) })),
      payments: (payments ?? []).filter((p) => p.agreement_id === g.id && p.method !== "offset").map(({ proof_type, ...p }) => ({ ...p, amount: n(p.amount), vat: n(p.vat ?? 0), invoice_vat: p.invoice_vat == null ? null : n(p.invoice_vat), invoice_review: !!p.invoice_review, invoice_vat_now: p.invoice_vat_now == null ? null : n(p.invoice_vat_now), proof: proof_type != null, invoice_file: invoiceFiles.has(p.id), inQoyod: voucherInQoyod(qoyodJobs.filter((j) => j.entity_id === p.id)), closedQuarter: closedVouchers.get(p.id) ?? null, ack: acks.get(p.id) ?? null })),
      offsets: (payments ?? []).filter((p) => p.agreement_id === g.id && p.method === "offset").map(({ proof_type, ...p }) => ({ ...p, number: p.number ?? "", backcharge_id: p.backcharge_id ?? "", amount: n(p.amount), vat: n(p.vat ?? 0), invoice_vat: p.invoice_vat == null ? null : n(p.invoice_vat), invoice_review: !!p.invoice_review, invoice_vat_now: p.invoice_vat_now == null ? null : n(p.invoice_vat_now), proof: proof_type != null, inQoyod: voucherInQoyod(qoyodJobs.filter((j) => j.entity_id === p.id)), closedQuarter: closedVouchers.get(p.id) ?? null, ack: acks.get(p.id) ?? null })),
      voids: voids.filter((v) => v.agreement_id === g.id).map(({ agreement_id: _v, proof_type, ...v }) => ({ ...v, amount: n(v.amount), proof: proof_type != null, invoice_file: invoiceFiles.has(v.id), received_at: acks.get(v.id)?.received_at ?? null })),
      dues: dues.filter((d) => d.agreement_id === g.id).map(({ agreement_id: _a, ...d }) => ({ ...d, percent: n(d.percent), amount: n(d.amount) })),
      warranty: warranties.get(g.id) ?? null,
      receipts: receipts.filter((r) => r.agreement_id === g.id).map(({ agreement_id: _r, proof_type, cancelled_at, ...r }) => ({ ...r, amount: n(r.amount), proof: proof_type != null, cancelled_on: cancelled_at ? riyadhDay(cancelled_at) : null })),
      credit_notes: creditNotes.filter((c) => c.agreement_id === g.id).map((c) => ({
        id: c.id, payment_id: c.payment_id, number: c.note_number, date: c.note_date, net: n(c.net), vat: n(c.vat), file: c.file_type != null,
        invoice_number: c.invoice_number ?? null,
        removed: c.removed_at != null, removed_on: c.removed_at ? riyadhDay(c.removed_at) : null, removed_reason: c.removed_reason, closedQuarter: creditClosed.get(c.id) ?? null,
      })),
      credit_due: (() => {
        const d = creditDue.get(g.id);
        return d ? { vat: n(d.vat), net: n(d.net), payment_id: d.payment_id, invoice_number: d.invoice_number, invoice_date: d.invoice_date } : null;
      })(),
      // what was taken off him here: the offsets on it + what its own deductions still hold (= his voucher's, Munira)
      taken_now: agreementTaken(
        g.id,
        backcharges.map((b) => ({ id: b.id, agreement_id: b.agreement_id, amount: n(b.amount), status: b.status })),
        (payments ?? []).filter((p) => p.method === "offset").map((p) => ({ agreement_id: p.agreement_id, on: p.paid_on, amount: n(p.amount), vat: 0, backcharge_id: p.backcharge_id ?? null })),
      ),
      backcharges: backcharges.filter((b) => b.agreement_id === g.id).map((b) => ({
        id: b.id, amount: n(b.amount), vat: n(b.vat), invoice: b.invoice_number ?? null, credit_note: b.credit_note_number ?? null,
        status: b.status as SubBackcharge["status"], note: b.note, auto: b.auto,
        request: b.request,
        on: b.decided_at ? riyadhDay(b.decided_at) : null, created_on: riyadhDay(b.created_at), cancelled_on: b.cancelled_at ? riyadhDay(b.cancelled_at) : null, cancel_reason: b.cancel_reason,
      })),
    })),
    projects: projectList,
    canManage: can(session, "purchases.manage"),
    canPay: can(session, "finance.manage"),
    canCancel: session.role === "owner",
    // a repair deduction waits for whoever decides it: «بانتظار موافقتك» to him, «بانتظار موافقة المالك» to others (Sara)
    decideBackcharges: can(session, "approvals.decide") && can(session, "costs.view"),
    today: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }),
    payday,
    vatRate,
    balanceDays: balances[0] ? { bank: balances[0].cash_balance_on ?? null, box: balances[0].box_balance_on ?? null } : undefined,
    buyer: { legal: session.organization.legal_name || session.organization.name, vat: session.organization.vat_number ?? null },
    rates: (rates as { subcontractor_id: string; basis: "external_per_unit" | "external_lump"; rate: number }[]).map((r) => ({ ...r, rate: n(r.rate) })),
  };
}

export type PettyCashData = {
  accounts: { id: string; name: string; holder_id: string; holder: string; is_active: boolean }[];
  entries: { id: string; account_id: string; kind: "topup" | "expense" | "return"; entry_date: string; amount: number; contract_id: string | null; description: string; supplier_name: string | null; has_receipt: boolean; ai_extracted: boolean; /** where a top-up came from / a return went (cash sheet piece 2) */ cash_side: "bank" | "cash" | null; /** CU voucher (piece 3) */ number: string | null; balance_before: number | null }[];
  /** cancelled custody vouchers (struck, with their reason) */
  voids: { id: string; account_id: string; kind: "topup" | "return"; entry_date: string; amount: number; number: string; reason: string; cancelled_at: string }[];
  /** the bank / box balances' written days (finance.view): a voucher on or before one is inside it */
  written: { bank: string | null; box: string | null };
  /** the owner cancels a custody voucher */
  canCancel: boolean;
  /** the box now (finance.manage; null while its balance was never written): top-ups / returns default to the box
   *  once it is written, else the bank; the dialog says what is left in it */
  boxNow: number | null;
  /** each custody's balance over every project (finance.view, public.cash_custody — Sara: a finance member limited to
   *  some projects reads only part of the ledger); null without it: the ledger above is the holder's own */
  balances: Record<string, number> | null;
  members: { id: string; name: string }[];
  projects: ProjectRef[];
  userId: string;
  canFinance: boolean;
  canManage: boolean;
  aiEnabled: boolean;
};

export async function loadPettyCash(session: SessionContext): Promise<PettyCashData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const membershipsP = once(supabase.from("memberships").select("user_id, status").eq("organization_id", orgId));
  const [{ data: accounts }, { data: entries }, { data: memberships }, projectList, name, boxNow, custody, { data: voids }, written] = await Promise.all([
    supabase.from("petty_cash_accounts").select("id, name, holder_id, is_active").eq("organization_id", orgId).order("name"),
    supabase.from("petty_cash_entries").select("id, account_id, kind, entry_date, amount, contract_id, description, supplier_name, attachment_path, ai_extracted, cash_side, number, balance_before").eq("organization_id", orgId).order("entry_date", { ascending: false }).limit(2000),
    membershipsP,
    projects(supabase, orgId, can(session, "quotes.view") || can(session, "projects.view")),
    // every member's name (a suspended holder keeps his); linked employees: «name · job» (purchases.view) — no hr data
    membershipsP.then(({ data }) => loadStaffNames(supabase, orgId, (data ?? []).map((m) => m.user_id))),
    can(session, "finance.manage")
      ? loadBoxNow(supabase, orgId)
      : Promise.resolve(null),
    can(session, "finance.view") ? loadCustody(supabase, orgId) : Promise.resolve(null),
    supabase.from("petty_cash_entries_void").select("id, account_id, kind, entry_date, amount, number, reason, cancelled_at").eq("organization_id", orgId).order("cancelled_at", { ascending: false }).limit(500),
    can(session, "finance.view")
      ? supabase.from("finance_settings").select("cash_balance_on, box_balance_on").eq("organization_id", orgId).maybeSingle().then(({ data }) => ({ bank: data?.cash_balance_on ?? null, box: data?.box_balance_on ?? null }))
      : Promise.resolve({ bank: null, box: null }),
  ]);
  // a new account goes to an active member only
  const ids = (memberships ?? []).filter((m) => m.status === "active").map((m) => m.user_id);
  return {
    accounts: (accounts ?? []).map((a) => ({ ...a, holder: name.get(a.holder_id) ?? "—" })),
    entries: (entries ?? []).map(({ attachment_path, ...e }) => ({ ...e, amount: n(e.amount), balance_before: e.balance_before == null ? null : n(e.balance_before), has_receipt: !!attachment_path })),
    voids: (voids ?? []).map((v) => ({ ...v, amount: n(v.amount) })),
    written,
    canCancel: session.role === "owner",
    members: ids.map((id) => ({ id, name: name.get(id) ?? "—" })),
    projects: projectList,
    userId: session.userId,
    canFinance: can(session, "finance.manage"),
    canManage: can(session, "purchases.manage"),
    aiEnabled: aiConfigured(),
    boxNow,
    balances: custody ? Object.fromEntries(custody.holders.map((h) => [h.id, h.balance])) : null,
  };
}

export type SubStatementDoc = {
  sub: { number: string; name: string; phone: string | null; iban: string | null; vat_number: string | null };
  statement: ReturnType<typeof subStatement>;
  /** vat = the words under the agreed value for a registered subcontractor (portalVatWords' value) */
  agreements: { contract: string; client: string; scope: string; agreed: number; earned: number; /** his vouchers */ paid: number; /** money he gave back (piece 5ج-1) */ back?: number; /** approved defect-repair deductions (Sara: the table adds up to the balance) */ taken?: number; vat?: "inc" | "mixed" | null }[];
  today: string;
};

/** A subcontractor's statement of account (purchases.view — the subcontractors page's guard; RLS). */
export async function loadSubStatement(session: SessionContext, number: string): Promise<SubStatementDoc> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: s } = await supabase.from("subcontractors").select("id, number, name, phone, iban, vat_number, vat_since").eq("organization_id", orgId).eq("number", number).maybeSingle();
  if (!s) notFound();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  const [{ data: ags }, vatRate] = await Promise.all([
    supabase.from("subcontractor_agreements").select("id, contract_id, scope, basis, rate, quantity_m2, schedule, price_includes_vat, vat_review").eq("subcontractor_id", s.id).order("created_at"),
    loadVatRate(supabase, orgId),
  ]);
  const ids = (ags ?? []).map((g) => g.id);
  const cids = [...new Set((ags ?? []).map((g) => g.contract_id))];
  const [{ data: work }, { data: pays }, { data: cons }, dues, voided, taken, forwards, acks, back, credits, offs] = await Promise.all([
    ids.length ? supabase.from("subcontractor_work").select("agreement_id, work_date, quantity_m2, percent, amount, vat, note").in("agreement_id", ids) : Promise.resolve({ data: [] as never[] }),
    ids.length ? supabase.from("subcontractor_payments").select("id, agreement_id, number, paid_on, amount, method, vat, invoice_number, created_at").neq("method", "offset").in("agreement_id", ids) : Promise.resolve({ data: [] as never[] }),
    cids.length ? supabase.from("contracts").select("id, number, client_id, title").in("id", cids) : Promise.resolve({ data: [] as { id: string; number: string; client_id: string; title: string | null }[] }),
    // his schedule on stages agreements (costs.view too — without it a line says its share only)
    ids.length ? rows(supabase.from("subcontractor_dues").select("agreement_id, seq, amount, event, stage, due_at").in("agreement_id", ids)) : Promise.resolve([]),
    // his cancelled vouchers: listed under their number, counted nowhere (integration review)
    ids.length ? rows(supabase.from("subcontractor_payments_void").select("agreement_id, number, paid_on, cancelled_at").in("agreement_id", ids)) : Promise.resolve([]),
    // repair costs taken off his balance (piece 4هـ-2): approved, and those cancelled after approval
    ids.length ? rows(supabase.from("subcontractor_backcharges").select("id, agreement_id, maintenance_id, amount, vat, invoice_number, credit_note_number, status, decided_at, cancelled_at").in("agreement_id", ids).in("status", ["approved", "cancelled"])) : Promise.resolve([]),
    // which defect each deduction was for: his own words on the request he declined (Sara, 4هـ-2) — projects.view, else none
    ids.length ? supabase.rpc("maintenance_forward_list", { p_org: orgId }).then(({ data }) => (data ?? []).filter((f) => f.subcontractor_id === s.id && f.status === "declined")) : Promise.resolve([]),
    // the vouchers he confirmed from his page (piece 5أ): «استُلم …» under each
    ids.length ? rows(supabase.from("subcontractor_payment_acks").select("payment_id, received_at").in("agreement_id", ids).eq("status", "received")) : Promise.resolve([]),
    // money he gave back (piece 5ج-1): a failed read throws — never a statement that leaves it out
    ids.length
      ? supabase.from("subcontractor_receipts").select("agreement_id, number, received_on, amount, method, status, created_at").in("agreement_id", ids).then(({ data, error }) => {
          if (error) throw error;
          return data ?? [];
        })
      : Promise.resolve([]),
    // his live credit notes (piece 5ج-2): VAT down, no money — a failed read throws too
    ids.length
      ? supabase.from("subcontractor_credit_notes").select("agreement_id, payment_id, invoice_number, note_number, note_date, vat, recorded_at").in("agreement_id", ids).is("removed_at", null).then(({ data, error }) => {
          if (error) throw error;
          return data ?? [];
        })
      : Promise.resolve([]),
    // offsets (4هـ-3 stage B, rule 9): a deduction settling his work, with his VAT and invoice — a failed read throws
    ids.length
      ? supabase.from("subcontractor_payments").select("agreement_id, paid_on, amount, vat, invoice_number, backcharge_id, created_at").eq("method", "offset").in("agreement_id", ids).then(({ data, error }) => {
          if (error) throw error;
          return data ?? [];
        })
      : Promise.resolve([]),
  ]);
  const receivedOf = new Map(acks.map((a) => [a.payment_id, a.received_at]));
  const aboutOf = new Map<string, string>();
  for (const f of forwards) aboutOf.set(f.maintenance_id, f.body.slice(0, 80));
  const clientIds = [...new Set((cons ?? []).map((c) => c.client_id))];
  const { data: clients } = clientIds.length ? await supabase.from("clients").select("id, name").in("id", clientIds) : { data: [] as { id: string; name: string }[] };
  const con = new Map((cons ?? []).map((c) => [c.id, c]));
  const cname = new Map((clients ?? []).map((c) => [c.id, c.name]));
  const refs = (ags ?? []).map((g) => {
    const c = con.get(g.contract_id);
    return { id: g.id, contract: c?.number ?? "—", client: projectLabel((c && cname.get(c.client_id)) ?? "—", c?.title), scope: g.scope, stages: g.schedule === "stages" };
  });
  // the statement is sent to him: VAT as he may see it (portalVatShown — none the owner hasn't settled)
  const inReview = new Set((ags ?? []).filter((g) => g.vat_review).map((g) => g.id));
  const w0 = (work ?? []).map((x) => ({ ...x, amount: n(x.amount), vat: portalVatShown({ vat_review: inReview.has(x.agreement_id) }, { kind: "work", vat: n(x.vat ?? 0) }).vat, quantity_m2: x.quantity_m2 == null ? null : n(x.quantity_m2), percent: x.percent == null ? null : n(x.percent) }));
  // a work line of a stages agreement names the payment that fell due (Sara, Dec 2026)
  const dueRows = dues.map((d) => ({ ...d, amount: n(d.amount) }));
  const dueOf = new Map<(typeof w0)[number], (typeof dueRows)[number] | null>();
  for (const id of ids) {
    const mine = w0.filter((x) => x.agreement_id === id);
    const ds = dueRows.filter((d) => d.agreement_id === id);
    const seq = ds.length ? dueOfWork(ds, mine) : [];
    mine.forEach((x, i) => dueOf.set(x, ds.find((d) => d.seq === seq[i]) ?? null));
  }
  const w = w0.map((x) => ({ ...x, due: dueOf.get(x) ?? null }));
  // his VAT as stored (piece 2d): estimated while his tax invoice isn't in
  const p = (pays ?? []).map(({ invoice_number, created_at, id, ...x }) => ({ ...x, at: created_at, received_at: receivedOf.get(id) ?? null, invoice_number: invoice_number ?? null, amount: n(x.amount), ...portalVatShown({ vat_review: inReview.has(x.agreement_id) }, { kind: "payment", vat: n(x.vat ?? 0), invoice_number: invoice_number ?? null }) }));
  const o = offs.map((x) => ({
    agreement_id: x.agreement_id, on: x.paid_on, amount: n(x.amount), at: x.created_at, backcharge_id: x.backcharge_id, invoice_number: x.invoice_number ?? null,
    ...portalVatShown({ vat_review: inReview.has(x.agreement_id) }, { kind: "payment", vat: n(x.vat ?? 0), invoice_number: x.invoice_number ?? null }),
  }));
  return {
    sub: { number: s.number, name: s.name, phone: s.phone, iban: s.iban, vat_number: s.vat_number },
    statement: subStatement(refs, w, p, voided, taken.filter((b) => b.decided_at != null).map((b) => ({ agreement_id: b.agreement_id, amount: n(b.amount), status: b.status as "approved" | "cancelled", on: riyadhDay(b.decided_at!), at: b.decided_at, cancelled_on: b.cancelled_at ? riyadhDay(b.cancelled_at) : null, about: aboutOf.get(b.maintenance_id) ?? null, vat: n(b.vat), invoice: b.invoice_number ?? null, credit_note: b.credit_note_number ?? null })),
      back.map((r) => ({ agreement_id: r.agreement_id, number: r.number, on: r.received_on, amount: n(r.amount), status: r.status as "live" | "cancelled", at: r.created_at, method: r.method })),
      credits.map((c) => ({ agreement_id: c.agreement_id, number: c.note_number, on: c.note_date, vat: n(c.vat), at: c.recorded_at, invoice_number: c.invoice_number ?? null })),
      o),
    agreements: (ags ?? []).map((g, i) => ({
      contract: refs[i].contract, client: refs[i].client, scope: g.scope,
      // the same value as his card: recorded work as recorded + what is left at today's VAT
      agreed: agreementTotal(
        { basis: g.basis, rate: n(g.rate), quantity_m2: g.quantity_m2 == null ? null : n(g.quantity_m2), vat: agreementVat(s, g, vatRate) },
        w.filter((x) => x.agreement_id === g.id),
      ),
      earned: Math.round(w.filter((x) => x.agreement_id === g.id).reduce((a, x) => a + x.amount, 0) * 100) / 100,
      // his vouchers; what he gave back in its own column (piece 5ج-1, Sara)
      paid: Math.round(p.filter((x) => x.agreement_id === g.id).reduce((a, x) => a + x.amount, 0) * 100) / 100,
      back: Math.round(back.filter((r) => r.agreement_id === g.id && r.status === "live").reduce((a, r) => a + n(r.amount), 0) * 100) / 100,
      // the offsets on it + what its own deductions still hold (= his voucher's «taken», Munira)
      taken: agreementTaken(g.id, taken.map((b) => ({ id: b.id, agreement_id: b.agreement_id, amount: n(b.amount), status: b.status })), o),
      vat: portalVatWords({ basis: g.basis, schedule: g.schedule, price_includes_vat: !!g.price_includes_vat, vat_review: !!g.vat_review, work: w.filter((x) => x.agreement_id === g.id) }, { vat_number: s.vat_number, vat_since: s.vat_since ?? null }, today).value,
    })),
    today,
  };
}

export type SubVoucherDoc = {
  voucher: { number: string; paid_on: string; amount: number; method: string; reference: string | null; note: string | null;
    /** his account on that project when it was paid (null on a voucher the database couldn't place) */
    earned_then?: number | null; paid_before?: number | null;
    /** repair costs taken off him on that project by its day (database only, piece 4هـ-2) */
    taken_then?: number;
    /** his VAT within the amount (piece 2b), the part carrying it, the company's rate and his tax invoice number */
    vat?: number; taxable?: number; rate?: number; invoice_number?: string | null; invoice_date?: string | null;
    /** the work done to its day carries VAT: «(شامل الضريبة)» on that line only then (Sara, round 3) */
    earned_vat?: boolean;
    /** the owner cancelled it: printed «ملغى» with the reason, counted nowhere */
    cancelled?: { on: string; /** staff copy only — his copy never carries the owner's reason */ reason?: string } | null;
    /** he confirmed it from his page (piece 5أ): printed near the signatures, never on a cancelled copy */
    received_at?: string | null };
  sub: { number: string; name: string; iban: string | null; vat_number?: string | null };
  agreement: { contract: string; client: string; scope: string; /** stages: his account line reads «الدفعات المستحقة» */ schedule?: string };
};

/** One subcontractor payment voucher (SP-) — finance.view (money documents) + RLS. */
export async function loadSubVoucher(session: SessionContext, number: string): Promise<SubVoucherDoc> {
  const supabase = await createClient();
  const cols = "id, number, paid_on, amount, method, reference, note, agreement_id, earned_then, paid_before, vat, taxable, invoice_number, invoice_date";
  const [{ data: live }, { data: gone }] = await Promise.all([
    supabase.from("subcontractor_payments").select(`${cols}, earned_vat, taken_then`).neq("method", "offset").eq("organization_id", session.organization.id).eq("number", number).maybeSingle(),
    supabase.from("subcontractor_payments_void").select(`${cols}, cancelled_at, reason`).eq("organization_id", session.organization.id).eq("number", number).maybeSingle(),
  ]);
  const p = live ?? gone;
  if (!p) notFound();
  const cancelled = !live && gone ? { on: new Date(gone.cancelled_at).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }), reason: gone.reason } : null;
  const [{ data: g }, ack] = await Promise.all([
    supabase.from("subcontractor_agreements").select("subcontractor_id, contract_id, scope, schedule").eq("id", p.agreement_id).maybeSingle(),
    // a failed read never prints the voucher as if he hadn't confirmed it (Munira, 5أ)
    supabase.from("subcontractor_payment_acks").select("received_at").eq("payment_id", p.id).maybeSingle().then(({ data, error }) => {
      if (error) throw error;
      return data;
    }),
  ]);
  const [{ data: s }, { data: c }] = await Promise.all([
    g ? supabase.from("subcontractors").select("number, name, iban, vat_number").eq("id", g.subcontractor_id).maybeSingle() : Promise.resolve({ data: null }),
    g ? supabase.from("contracts").select("number, client_id, title").eq("id", g.contract_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const { data: cl } = c ? await supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle() : { data: null };
  return {
    voucher: { number: p.number, paid_on: p.paid_on, amount: n(p.amount), method: p.method, reference: p.reference, note: p.note,
      earned_then: p.earned_then == null ? null : n(p.earned_then), paid_before: p.paid_before == null ? null : n(p.paid_before), taken_then: n((live as { taken_then?: number } | null)?.taken_then ?? 0), cancelled,
      vat: n(p.vat ?? 0), taxable: n(p.taxable ?? 0), rate: await loadVatRate(supabase, session.organization.id), invoice_number: p.invoice_number ?? null, invoice_date: (p as { invoice_date?: string | null }).invoice_date ?? null, earned_vat: !cancelled && !!(live as { earned_vat?: boolean } | null)?.earned_vat,
      received_at: cancelled ? null : (ack?.received_at ?? null) },
    sub: { number: s?.number ?? "—", name: s?.name ?? "—", iban: s?.iban ?? null, vat_number: s?.vat_number ?? null },
    agreement: { contract: c?.number ?? "—", client: projectLabel(cl?.name ?? "—", c?.title), scope: g?.scope ?? "", schedule: g?.schedule },
  };
}

/** A receipt voucher (SR-, piece 5ج-1): money he gave back, his account on its day (fixed when entered). */
export type SubReceiptDoc = {
  receipt: { number: string; received_on: string; amount: number; method: "cash" | "transfer"; reference: string | null; about: "refund" | "repair" | "mixed";
    earned_then: number; paid_before: number; received_before: number; taken_then: number;
    /** the owner cancelled it: printed «ملغى» (the reason on the staff copy only) */ cancelled?: { on: string; reason?: string } | null };
  sub: { number: string; name: string; vat_number?: string | null };
  agreement: { contract: string; client: string; scope: string; schedule?: string };
};

/** One receipt voucher (SR-) — finance.view + purchases.view (the print page's guard) and RLS. */
export async function loadSubReceiptDoc(session: SessionContext, number: string): Promise<SubReceiptDoc> {
  const supabase = await createClient();
  const { data: r, error } = await supabase.from("subcontractor_receipts")
    .select("number, received_on, amount, method, reference, about, earned_then, paid_before, received_before, taken_then, status, cancel_reason, cancelled_at, agreement_id, subcontractor_id, contract_id")
    .eq("organization_id", session.organization.id).eq("number", number).maybeSingle();
  if (error) throw error;
  if (!r) notFound();
  const [{ data: g }, { data: s }, { data: c }] = await Promise.all([
    supabase.from("subcontractor_agreements").select("scope, schedule").eq("id", r.agreement_id).maybeSingle(),
    supabase.from("subcontractors").select("number, name, vat_number").eq("id", r.subcontractor_id).maybeSingle(),
    supabase.from("contracts").select("number, client_id, title").eq("id", r.contract_id).maybeSingle(),
  ]);
  const { data: cl } = c ? await supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle() : { data: null };
  return {
    receipt: {
      number: r.number, received_on: r.received_on, amount: n(r.amount), method: r.method, reference: r.reference, about: r.about,
      earned_then: n(r.earned_then), paid_before: n(r.paid_before), received_before: n(r.received_before), taken_then: n(r.taken_then),
      cancelled: r.status === "cancelled" && r.cancelled_at ? { on: riyadhDay(r.cancelled_at), reason: r.cancel_reason ?? undefined } : null,
    },
    sub: { number: s?.number ?? "—", name: s?.name ?? "—", vat_number: s?.vat_number ?? null },
    agreement: { contract: c?.number ?? "—", client: projectLabel(cl?.name ?? "—", c?.title), scope: g?.scope ?? "", schedule: g?.schedule },
  };
}

/** The company's VAT % (pricing settings, 15 by default): his work carries it from his registration day. */
export const loadVatRate = (supabase: Awaited<ReturnType<typeof createClient>>, orgId: string) =>
  rows(supabase.from("pricing_settings").select("vat_percent").eq("organization_id", orgId)).then((r) => (r[0] ? n(r[0].vat_percent) : 15));

/** An agreement's VAT for the screen rules (= private.sub_work_split): none before his registration. */
export const agreementVat = (
  sub: { vat_number: string | null; vat_since?: string | null } | undefined,
  g: { price_includes_vat?: boolean | null },
  rate: number,
): AgreementVat => ({ rate, inclusive: !!g.price_includes_vat, since: sub?.vat_number ? (sub.vat_since ?? null) : null });

/** One custody voucher (CU-, cash sheet piece 3) for its print page: RLS decides who reads it (finance, purchases with
 *  costs, or the holder himself); a cancelled one from its own table. Null when not seen. */
export async function loadCustodyVoucher(session: SessionContext, number: string): Promise<import("@/components/finance/custody-voucher").CustodyVoucherDoc | null> {
  if (!/^CU-\d{4}-\d{3,6}$/.test(number)) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const cols = "account_id, kind, entry_date, amount, description, cash_side, balance_before, number";
  const [{ data: live, error: e1 }, { data: dead, error: e2 }] = await Promise.all([
    supabase.from("petty_cash_entries").select(cols).eq("organization_id", orgId).eq("number", number).maybeSingle(),
    supabase.from("petty_cash_entries_void").select(`${cols}, reason, cancelled_at`).eq("organization_id", orgId).eq("number", number).maybeSingle(),
  ]);
  if (e1 || e2) throw new Error("custody voucher failed");
  const row = live ?? dead;
  if (!row || row.kind === "expense" || !row.number) return null;
  const { data: acc } = await supabase.from("petty_cash_accounts").select("holder_id, name").eq("id", row.account_id).maybeSingle();
  const names = await loadStaffNames(supabase, orgId, [acc?.holder_id]);
  return {
    number: row.number,
    kind: row.kind,
    entry_date: row.entry_date,
    amount: n(row.amount),
    description: row.description,
    cash_side: row.cash_side,
    balance_before: row.balance_before == null ? null : n(row.balance_before),
    holder: (acc?.holder_id && names.get(acc.holder_id)) || acc?.name || "—",
    cancelled: dead ? { on: riyadhDay(dead.cancelled_at), reason: dead.reason } : null,
  };
}
