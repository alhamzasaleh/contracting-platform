import { loadOrderLink, type OrderLink } from "@/lib/data/items";
import { createAdminClient } from "@/lib/supabase/admin";
import { autoConfirmStages } from "@/lib/background";
import { loadQuoteFacts } from "@/lib/data/quote-facts";
import { pricedBeforeVat, addendumBeforeVat } from "@/lib/quotes/before-vat";
import { termsSchema, type ContractTermsConfig } from "@/lib/contracts/terms";
import { loadTransferProofs } from "@/lib/data/transfers";
import type { TransferProofItem } from "@/lib/transfers";
import "server-only";
import { receiptParts } from "@/lib/data/receipts";
import type { ReceiptItem } from "@/lib/receipts";
import { loadShareLink, type ShareLinkState } from "./share-link";
import { getTranslations } from "next-intl/server";
import { measurementTotals } from "@/lib/measurements";
import { loadContractCommission, type ContractCommission } from "@/lib/data/marketers";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import { materialCostOnPaymentBasis, pageEnd, suggestedDays, type DueEvent } from "@/lib/contracts";
import { loadPricingSettings } from "@/lib/data/catalogue";
import type { Line } from "@/lib/engine";
import type { QuoteService } from "@/lib/pricing";
import type { ClientView } from "@/lib/quotes";
import { effectiveVatPercent } from "@/lib/costing";
import { lateDays } from "@/lib/finance";
import { bookingTeam } from "@/lib/schedule";
import type { AddendumStatus, ContractStatus, QuoteRow } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);
type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Material cost of a quote version (for the 75 % first-payment warning) — costs.view only — on the same
 * basis as the payment it is compared with: payments include the version's VAT, so the cost is grossed up
 * by it (عبدالعزيز, Dec 2026: once registered, a VAT-inclusive payment against a net cost hid the warning).
 */
async function materialCost(supabase: Supabase, quoteId: string, version: number): Promise<number | null> {
  const { data: v } = await supabase.from("quote_versions").select("id, vat_percent").eq("quote_id", quoteId).eq("version", version).maybeSingle();
  if (!v) return null;
  const { data: c } = await supabase.from("quote_version_costs").select("lines").eq("quote_version_id", v.id).maybeSingle();
  if (!c) return null;
  return materialCostOnPaymentBasis((c.lines as unknown as Line[]).filter((l) => l.group === "material").reduce((s, l) => s + l.cost, 0), Number(v.vat_percent ?? 0));
}

export type ContractListItem = { id: string; number: string; client: string; /** the project's name */ title?: string | null; service: QuoteService; status: ContractStatus; total: number; start_date: string; created_at: string; /** an items order supplied only */ supply?: boolean };

export async function loadContracts(session: SessionContext): Promise<ContractListItem[]> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: contracts }, { data: clients }] = await Promise.all([
    supabase.from("contracts").select("id, number, client_id, service, status, total, start_date, created_at, title, supply_only").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("clients").select("id, name").eq("organization_id", orgId),
  ]);
  const name = new Map((clients ?? []).map((c) => [c.id, c.name]));
  return (contracts ?? []).map(({ supply_only, ...c }) => ({ ...c, supply: !!supply_only, client: name.get(c.client_id) ?? "—", total: n(c.total) }));
}

export type ContractDraft = {
  quote: { id: string; number: string; service: QuoteService; version: number; total: number; projectType: "full" | "labour" | "supply" };
  client: { name: string };
  contract: { id: string; number: string; start_date: string; duration_days: number; warranty_months: number; notes: string | null } | null;
  payments: { label: string; percent: number; due_event: DueEvent }[];
  /** the stages a contract of this service will have (names + the payment event each carried) — «تستحق عند» */
  stages: { name: string; event: string | null }[];
  suggestedDays: number;
  defaultWarranty: number;
  materialCost: number | null;
  /** the team priced on the quote (G1) — the earliest-start suggestion uses it when known */
  bookTeam?: string | null;
  /** the client accepted the quote on his page (his option, when several were offered); null = not on the page (verbal) */
  quoteAccepted?: { at: string; name: string | null; label: string | null } | null;
};

/** Data for creating a contract from a quote, or editing a draft/sent one. */
export async function loadContractDraft(session: SessionContext, by: { quoteNumber?: string; contractNumber?: string }): Promise<ContractDraft> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  let contract: ContractDraft["contract"] = null;
  let payments: ContractDraft["payments"] = [];
  let contractVersion: number | null = null;
  const quoteCols = "id, number, service, current_version, client_id, options, client_decision, client_version, client_decided_at, client_name";
  const settingsP = loadPricingSettings(session);
  settingsP.catch(() => {}); // awaited below; never an unhandled rejection if notFound() comes first
  let q: Pick<QuoteRow, "id" | "number" | "service" | "current_version" | "client_id" | "options" | "client_decision" | "client_version" | "client_decided_at" | "client_name"> | null;
  if (by.contractNumber) {
    const { data: c } = await supabase.from("contracts").select("id, number, start_date, duration_days, warranty_months, notes, quote_id, quote_version").eq("organization_id", orgId).eq("number", by.contractNumber).maybeSingle();
    if (!c) notFound();
    contract = { id: c.id, number: c.number, start_date: c.start_date, duration_days: c.duration_days, warranty_months: c.warranty_months, notes: c.notes };
    contractVersion = c.quote_version;
    const [{ data: p }, { data: quote }] = await Promise.all([
      supabase.from("contract_payments").select("label, percent, due_event").eq("contract_id", c.id).order("seq"),
      supabase.from("quotes").select(quoteCols).eq("id", c.quote_id).maybeSingle(),
    ]);
    payments = (p ?? []).map((x) => ({ ...x, percent: n(x.percent) }));
    q = quote;
  } else {
    const { data: quote } = await supabase.from("quotes").select(quoteCols).eq("organization_id", orgId).eq("number", by.quoteNumber!).maybeSingle();
    q = quote;
  }
  // an items quote has no contract: the client's acceptance opens its order
  if (!q || q.service === "items") notFound();
  // a new contract from a quote the client accepted on his page = the version (option) he accepted
  const accepted = q.client_decision === "accepted" && q.client_version != null && q.client_decided_at ? q : null;
  // editing: the contract's own version (its option); new: the accepted one, else the current one
  const version = contractVersion ?? (accepted ? accepted.client_version! : q.current_version);
  const verP = Promise.resolve(supabase.from("quote_versions").select("total, client_view").eq("quote_id", q.id).eq("version", version).maybeSingle());
  // project type + labour choice only (the margin and costs need costs.view)
  const factsP = loadQuoteFacts(supabase, q.id, [version]).then((f) => f[0] ?? null);
  const [{ data: ver }, { data: client }, settings, { data: rate }, materialCostValue, bookTeam, { data: stageChoices }] = await Promise.all([
    verP,
    supabase.from("clients").select("name").eq("id", q.client_id).maybeSingle(),
    settingsP,
    supabase.from("consumption_rates").select("value").eq("organization_id", orgId).eq("key", `${q.service}.productivity`).maybeSingle(),
    can(session, "costs.view") ? materialCost(supabase, q.id, version) : Promise.resolve(null),
    factsP.then((f) => loadBookingTeam(session, f)),
    supabase.rpc("service_stage_names", { p_org: orgId, p_service: q.service }),
  ]);
  const facts = await factsP;
  const view = ver?.client_view as unknown as ClientView | undefined;
  const area = (view?.workTypes ?? []).reduce((s, w) => s + w.area, 0);
  // each payment falls due on signing or on one of these stages (owner, Dec 2026)
  const stages = Array.isArray(stageChoices) ? (stageChoices as { name: string; event: string | null }[]) : [];
  return {
    quote: {
      id: q.id, number: q.number, service: q.service, version, total: n(ver?.total),
      projectType: facts?.projectType ?? "full",
    },
    client: { name: client?.name ?? "—" },
    contract,
    payments,
    stages,
    suggestedDays: suggestedDays(area, n(rate?.value) || (q.service === "gypsum" ? 40 : q.service === "interior" ? 120 : 100)),
    defaultWarranty: Number(settings?.default_warranty_months ?? 6),
    materialCost: materialCostValue,
    bookTeam,
    quoteAccepted: accepted
      ? { at: accepted.client_decided_at!, name: accepted.client_name ?? null, label: accepted.options?.find((o) => o.version === accepted.client_version)?.label ?? null }
      : null,
  };
}

export type ContractDetail = {
  /** made from a version priced without VAT before the company registered: cancel, new version, new contract */
  beforeVat?: boolean;
  /** an accepted items order with no subcontractor agreement (Q-2026-005): the quote's number, where he is linked (quotes.manage + costs.view) */
  orderNoSub?: string | null;
  /** linking him from the project file itself (Sara, Dec 2026) */
  orderLink?: OrderLink | null;
  contract: {
    id: string; number: string; status: ContractStatus; service: QuoteService; project_type: "full" | "labour" | "supply";
    start_date: string; duration_days: number; warranty_months: number; total: number; notes: string | null; created_at: string;
    accepted_at: string | null; accepted_name: string | null; accepted_ip: string | null; accepted_user_agent: string | null; signed: boolean;
    /** the bank account it was sent with (database only; null while a draft — see documentBank) */
    bank?: unknown;
  };
  client: { number: string; name: string; phone: string | null; city: string | null; district: string | null; id_number: string | null; site_own?: boolean; site_city?: string | null; site_district?: string | null };
  /** title = the project's name, as the contract keeps it (contracts.title, frozen once sent) */
  quote: { number: string; version: number; date: string; valid_until: string | null; view: ClientView; notes: string | null; title?: string | null };
  payments: {
    seq: number; label: string; percent: number; amount: number; due_event: DueEvent; status: string;
    id?: string;
    /** received so far (record_client_payment) */
    paid_amount?: number;
    /** staff can ask the client for it now (public.requestable_payments: exactly what request_contract_payment accepts) */
    requestable?: boolean;
    /** requested 7+ days ago: days since the request (the WhatsApp reminder says it's late) */
    late_days?: number | null;
    /** measurement = «تسوية الأمتار» (0 %, made by the database) */
    kind?: "schedule" | "measurement";
    /** the earlier payment it must wait for (public.payments_waiting) */
    waits_for?: number | null;
    /** a stage payment whose stage is no longer on the project: nobody's receipt requests it — asked for by hand */
    stage_missing?: boolean;
    /** what measurement sheets took off this payment (≤ 0) */
    adjust?: number;
  }[];
  /** measurement sheets: the value change the client signed (net before VAT / total) and what is owed back to him */
  /** credit notes issued on this contract's invoices (finance.view) */
  creditNotes?: { number: string; label: string; amount: number; paid_on: string }[];
  measurements?: { sheets: { id?: string; number: string; status: "draft" | "sent" | "approved" | "objected"; diff_subtotal: number; diff_total: number; credit_amount: number; refunded_at: string | null; client_decided_at: string | null }[]; net: number; total: number; owed: number };
  link: { active: boolean; expires_at: string | null; last_opened_at: string | null; open_count: number; first_seen_at?: string | null };
  /** the live view-only link given to someone else */
  shareLink?: ShareLinkState;
  /** the client accepted the quote on his page before this contract (one link for every stage) */
  quoteAccepted?: { at: string; name: string | null } | null;
  materialCost: number | null;
  canManage: boolean;
  canPurchase: boolean;
  /** purchases.view: «مشتريات المشروع» */
  canSeePurchases?: boolean;
  canViewProject: boolean;
  addenda: AddendumView[];
  canDecide: boolean;
  canFinance: boolean;
  /** finance.view: what was received and what's left per payment */
  canSeeMoney?: boolean;
  /** VAT % applied to new addenda (0 without a company VAT number) */
  vatPercent: number;
  /** options offered to the client (the contract follows the one picked on acceptance) */
  options: { version: number; label: string; total: number }[] | null;
  /** Editable clauses of this contract, and the company template (for "copy from template"). */
  terms?: ContractTermsConfig;
  templateTerms?: ContractTermsConfig | null;
  /** Receipt vouchers issued for this contract (newest last) — finance.view (RLS). */
  receipts?: ({ number: string; label: string; amount: number; paid_on: string } & Pick<ReceiptItem, "kind" | "seq" | "due_event" | "name" | "title">)[];
  /** Invoices issued for this contract — finance.view (RLS). */
  /** payment: the contract payment it bills (the line is said as the schedule says it — useInvoiceLine) */
  invoices?: { number: string; label: string; amount: number; paid_on: string; payment?: import("@/lib/invoices").InvoicePayment | null }[];
  /** open maintenance requests (the warranty / maintenance page) */
  openMaintenance?: number;
  /** sees and enters estimated costs (costs.view) */
  canCosts?: boolean;
  /** the team chosen when pricing (in-house team, or the external rate's subcontractor team) — pre-selected when booking */
  bookTeam?: string | null;
  /** warranty end from the database (private.warranty_end) once handed over — closes the client page */
  warrantyEnd?: string | null;
  /** the client page's last day once handed over (warranty end, or 90 days after the handover without one) */
  pageEnd?: string | null;
  /** today in Riyadh (YYYY-MM-DD), so the view and the server agree */
  today?: string;
  /** the success partner's reward (internal: costs.view / finance.view) */
  reward?: ContractCommission;
  /** the survey it was priced from (clients.view): /clients/<CL>/surveys/<SV> */
  surveyHref?: string | null;
  /** transfer receipts the client sent, waiting for finance (finance.view) */
  transferProofs?: TransferProofItem[];
};

/**
 * G1: the team to book for a quote version's labour (the in-house team picked when pricing, or
 * the external rate's subcontractor team) — shared by the contract editor, contract and project pages.
 */
export async function loadBookingTeam(session: SessionContext, selection: unknown): Promise<string | null> {
  const labour = (selection as { labour?: { source: string; teamId?: string | null; externalId?: string | null } } | null | undefined)?.labour ?? null;
  if (!labour || labour.source === "rates" || !can(session, "schedule.view")) return null;
  const supabase = await createClient();
  const [{ data: teams }, { data: rates }] = await Promise.all([
    supabase.from("teams").select("id, subcontractor_id").eq("organization_id", session.organization.id).eq("is_active", true),
    labour.source === "external" && labour.externalId ? supabase.from("labour_rates").select("id, subcontractor_id").eq("id", labour.externalId) : Promise.resolve({ data: [] as { id: string; subcontractor_id: string | null }[] }),
  ]);
  return bookingTeam(labour, rates ?? [], teams ?? []);
}

/**
 * The warranty end the database computes (handover + warranty months; none without a warranty)
 * and the client page's last day (`pageEnd()`); null before handover or without projects.view.
 */
export async function loadWarrantyDates(session: SessionContext, contractId: string): Promise<{ warrantyEnd: string | null; pageEnd: string | null }> {
  if (!can(session, "projects.view")) return { warrantyEnd: null, pageEnd: null };
  const supabase = await createClient();
  const { data } = await supabase.rpc("contract_warranties", { p_org: session.organization.id });
  const w = (data ?? []).find((x) => x.contract_id === contractId);
  return { warrantyEnd: w?.warranty_end ?? null, pageEnd: pageEnd(w?.warranty_end ?? null, w?.handover_at ?? null) };
}

export async function loadWarrantyEnd(session: SessionContext, contractId: string): Promise<string | null> {
  return (await loadWarrantyDates(session, contractId)).warrantyEnd;
}

export type AddendumView = {
  id: string; number: string; title: string; description: string; amount: number; vat: number; total: number; extra_days: number;
  status: AddendumStatus; payment_status: "pending" | "requested" | "paid"; accepted_at: string | null; accepted_name: string | null;
  approval_id: string | null; created_at: string;
  vat_percent?: number;
  /** received so far (recorded only through record_addendum_payment) */
  paid_amount?: number;
  /** payment requested on acceptance 7+ days ago: days since then */
  late_days?: number | null;
  /** estimated cost (costs.view, addendum_costs) */
  cost?: { material: number; other: number } | null;
  /** priced without VAT and the company is now registered: can't be sent / accepted — cancel it (Dec 2026) */
  before_vat?: boolean;
};

const parseTerms = (v: unknown): ContractTermsConfig => {
  const r = termsSchema.safeParse(v ?? {});
  return r.success ? r.data : {};
};

export async function loadContract(session: SessionContext, number: string): Promise<ContractDetail> {
  // stages whose remark period passed are received (payments requested) before the figures are read
  await autoConfirmStages();
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: c } = await supabase.from("contracts").select("*").eq("organization_id", orgId).eq("number", number).maybeSingle();
  if (!c) notFound();
  const shareP = loadShareLink(supabase, { contract: c.id });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  // everything below depends only on the contract row: one parallel round (chained where one query needs another's answer)
  // Promise.resolve: a query builder runs again on every .then(); a real promise runs it once and can be shared
  const verP = Promise.resolve(supabase.from("quote_versions").select("version, created_at, client_view, notes, vat_percent").eq("quote_id", c.quote_id).eq("version", c.quote_version).maybeSingle());
  const addendaP = Promise.resolve(supabase.from("addenda").select("id, number, title, description, amount, vat_percent, vat, total, extra_days, status, payment_status, accepted_at, accepted_name, created_at, paid_amount").eq("contract_id", c.id).order("created_at"));
  const [
    { data: client }, { data: q }, { data: ver }, { data: payments }, { data: links },
    { data: addenda }, settings, { data: receipts }, { data: tpl }, { data: requestableRows },
    bookTeam, warrantyDates, { data: invoices }, { count: openMaintenance },
    adCosts, approvals, { data: optRows }, materialCostValue, reward, { data: sheets }, { data: creditNotes }, transferProofs, waitingRes, lateFromRes,
  ] = await Promise.all([
    supabase.from("clients").select("number, name, phone, city, district, id_number").eq("id", c.client_id).maybeSingle(),
    supabase.from("quotes").select("number, valid_until, client_decision, client_decided_at, client_name, survey_id, title").eq("id", c.quote_id).maybeSingle(),
    verP,
    supabase.from("contract_payments").select("id, seq, label, percent, amount, due_event, status, paid_amount, requested_at, kind, measure_adjust").eq("contract_id", c.id).order("seq"),
    supabase.from("client_portal_links").select("expires_at, revoked_at, last_opened_at, open_count, first_seen_at").eq("contract_id", c.id).eq("single", false).order("created_at", { ascending: false }),
    addendaP,
    loadPricingSettings(session),
    can(session, "finance.view") ? supabase.from("client_receipts").select("number, label, amount, paid_on, payment_id, addendum_id").eq("contract_id", c.id).order("created_at") : Promise.resolve({ data: [] as { number: string; label: string; amount: number; paid_on: string; payment_id: string | null; addendum_id: string | null }[] }),
    supabase.from("contract_templates").select("terms").eq("organization_id", orgId).maybeSingle(),
    // exactly what request_contract_payment accepts for this user (stages may be hidden from him)
    c.status === "accepted" ? supabase.rpc("requestable_payments", { p_org: orgId, p_contract: c.id }) : Promise.resolve({ data: [] as { payment_id: string }[] }),
    c.quote_id && c.quote_version && can(session, "quotes.view") ? loadQuoteFacts(supabase, c.quote_id, [c.quote_version]).then((f) => loadBookingTeam(session, f[0] ?? null)) : Promise.resolve(null),
    c.status === "accepted" ? loadWarrantyDates(session, c.id) : Promise.resolve({ warrantyEnd: null, pageEnd: null }),
    can(session, "finance.view")
      ? supabase.from("invoices").select("number, description, total, issue_date, payment:contract_payments(seq, label, due_event, kind)").eq("party", "client").eq("contract_id", c.id).order("issue_date").order("number")
      : Promise.resolve({ data: [] as { number: string; description: string; total: number; issue_date: string; payment: { seq: number; label: string; due_event: string | null; kind: string } | null }[] }),
    c.status === "accepted" && can(session, "projects.view")
      ? supabase.from("maintenance_requests").select("id", { count: "exact", head: true }).eq("contract_id", c.id).in("status", ["open", "in_progress", "resolved"])
      : Promise.resolve({ count: 0 }),
    addendaP.then(async ({ data }) => {
      const adIds = (data ?? []).map((a) => a.id);
      return can(session, "costs.view") && adIds.length
        ? ((await supabase.from("addendum_costs").select("addendum_id, material_cost, other_cost").in("addendum_id", adIds)).data ?? [])
        : [];
    }),
    addendaP.then(async ({ data }) => {
      const pendingIds = (data ?? []).filter((a) => a.status === "pending_approval").map((a) => a.id);
      return pendingIds.length
        ? ((await supabase.from("approvals").select("id, entity_id").eq("entity", "addendum").eq("status", "pending").in("entity_id", pendingIds)).data ?? [])
        : [];
    }),
    c.options?.length
      ? supabase.from("quote_versions").select("version, total").eq("quote_id", c.quote_id).in("version", c.options.map((o) => o.version))
      : Promise.resolve({ data: [] as { version: number; total: number }[] }),
    can(session, "costs.view") ? materialCost(supabase, c.quote_id, c.quote_version) : Promise.resolve(null),
    loadContractCommission(session, c.id),
    // measurement sheets (quantity settlement): number, status and money only
    c.status === "accepted"
      ? supabase.from("contract_measurements").select("id, number, status, diff_subtotal, diff_total, credit_amount, refunded_at, client_decided_at").eq("contract_id", c.id).order("created_at")
      : Promise.resolve({ data: [] as { id: string; number: string; status: "draft" | "sent" | "approved" | "objected"; diff_subtotal: number; diff_total: number; credit_amount: number; refunded_at: string | null; client_decided_at: string | null }[] }),
    // credit notes (finance.view, RLS)
    can(session, "finance.view") && c.status === "accepted"
      ? supabase.from("credit_notes").select("number, description, total, issue_date").eq("party", "client").eq("contract_id", c.id).order("created_at")
      : Promise.resolve({ data: [] as { number: string; description: string; total: number; issue_date: string }[] }),
    // transfer receipts from the client page waiting for finance (finance.view, RLS)
    can(session, "finance.view") && c.status === "accepted" ? loadTransferProofs(supabase, orgId, c.id) : Promise.resolve([] as TransferProofItem[]),
    // payments recorded only in order: what each waits for (stage payments follow the project's stages)
    c.status === "accepted" && (can(session, "finance.view") || can(session, "quotes.view"))
      ? supabase.rpc("payments_waiting", { p_org: orgId, p_contract: c.id })
      : Promise.resolve({ data: null as { payment_id: string; waits_for: number }[] | null, error: null }),
    // late from the day each became payable (asked for and every payment before it paid — = the reminders)
    c.status === "accepted" && (can(session, "finance.view") || can(session, "quotes.view"))
      ? supabase.rpc("payments_late_from", { p_org: orgId, p_contract: c.id })
      : Promise.resolve({ data: null as { payment_id: string; late_from: string | null }[] | null, error: null }),
  ]);
  // a failed read would order payments by their number instead of the stages' order: never silently
  if (waitingRes.error) throw new Error(waitingRes.error.message);
  const waitingRows = waitingRes.data;
  const waits = waitingRows ? new Map(waitingRows.map((w) => [w.payment_id, w.waits_for])) : null;
  const lateFrom = new Map((lateFromRes.data ?? []).map((w) => [w.payment_id, w.late_from]));
  // stage payments whose stage left the project (a service changed before acceptance): said on their line
  const stagePays = (payments ?? []).filter((p) => (p.due_event as string) === "stage" && p.status === "pending");
  const projectStages = c.status === "accepted" && stagePays.length
    ? new Set(((await supabase.from("project_stages").select("name").eq("contract_id", c.id)).data ?? []).map((s) => s.name))
    : null;
  // the survey the quote was priced from (clients.view: the survey page's guard)
  const survey = q?.survey_id && client && can(session, "clients.view") ? (await supabase.from("surveys").select("number").eq("id", q.survey_id).maybeSingle()).data : null;
  const surveyHref = survey && client ? `/clients/${client.number}/surveys/${survey.number}` : null;
  const measureSheets = (sheets ?? []).map((m) => ({ id: m.id, number: m.number, status: m.status, diff_subtotal: n(m.diff_subtotal), diff_total: n(m.diff_total), credit_amount: n(m.credit_amount), refunded_at: m.refunded_at, client_decided_at: m.client_decided_at }));
  const settlementLabel = (await getTranslations("measure"))("settlementLabel");
  const active = (links ?? []).find((l) => !l.revoked_at && new Date(l.expires_at) > new Date());
  const requestable = new Set((requestableRows ?? []).map((r) => r.payment_id));
  // an accepted order nobody supplies yet: link his subcontractor from the quote (read by the server — agreements' RLS is purchases.view)
  const orderNoSub = c.service === "items" && c.status === "accepted" && q && can(session, "quotes.manage") && can(session, "costs.view")
    && !(await createAdminClient().from("subcontractor_agreements").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("contract_id", c.id)).count
    ? q.number : null;
  const orderLink = orderNoSub ? await loadOrderLink(session, c.quote_id) : null;
  return {
    orderNoSub,
    orderLink,
    surveyHref,
    reward,
    transferProofs,
    options: c.options?.length ? c.options.map((o) => ({ ...o, total: n(optRows?.find((r) => r.version === o.version)?.total) })) : null,
    contract: {
      id: c.id, number: c.number, status: c.status, service: c.service, project_type: c.project_type, start_date: c.start_date,
      duration_days: c.duration_days, warranty_months: c.warranty_months, total: n(c.total), notes: c.notes, created_at: c.created_at,
      accepted_at: c.accepted_at, accepted_name: c.accepted_name, accepted_ip: c.accepted_ip, accepted_user_agent: c.accepted_user_agent,
      signed: !!c.accepted_signature,
      bank: c.bank ?? null,
    },
    // the project's place (its survey's own site) sits with the client for the contract text
    // a signed contract keeps the ID number it was signed with (contracts.client_id_number)
    client: { ...(client ?? { number: "", name: "—", phone: null, city: null, district: null, id_number: null }), id_number: c.client_id_number ?? client?.id_number ?? null, site_own: c.site_own ?? false, site_city: c.site_city ?? null, site_district: c.site_district ?? null },
    quote: { number: q?.number ?? "", version: c.quote_version, date: ver?.created_at ?? c.created_at, valid_until: q?.valid_until ?? null, view: ver?.client_view as unknown as ClientView, notes: ver?.notes ?? null, title: c.title ?? null },
    payments: (payments ?? []).map((p) => ({
      ...p, label: p.kind === "measurement" ? settlementLabel : p.label, percent: n(p.percent), amount: n(p.amount), paid_amount: n(p.paid_amount), adjust: n(p.measure_adjust),
      requestable: requestable.has(p.id),
      ...(waits ? { waits_for: waits.get(p.id) ?? null } : {}),
      ...(projectStages && (p.due_event as string) === "stage" && p.status === "pending" && !projectStages.has(p.label) ? { stage_missing: true } : {}),
      // waiting for an earlier payment → not late; else counted from the day it became payable
      late_days: p.status === "requested" && !waits?.has(p.id) ? lateDays(lateFrom.get(p.id) ?? p.requested_at, today) : null,
    })),
    shareLink: await shareP,
    link: { active: !!active, expires_at: active?.expires_at ?? null, last_opened_at: active?.last_opened_at ?? null, open_count: active?.open_count ?? 0, first_seen_at: active?.first_seen_at ?? null },
    quoteAccepted: q?.client_decision === "accepted" && q.client_decided_at ? { at: q.client_decided_at, name: q.client_name ?? null } : null,
    materialCost: materialCostValue,
    canManage: can(session, "quotes.manage"),
    canPurchase: can(session, "purchases.manage"),
    canSeePurchases: can(session, "purchases.view"),
    canViewProject: can(session, "projects.view"),
    addenda: (addenda ?? []).map((a) => ({
      ...a, amount: n(a.amount), vat_percent: n(a.vat_percent), vat: n(a.vat), total: n(a.total), paid_amount: n(a.paid_amount), approval_id: (approvals ?? []).find((x) => x.entity_id === a.id)?.id ?? null,
      before_vat: addendumBeforeVat(!!session.organization.vat_number, a),
      late_days: a.status === "accepted" && a.payment_status === "requested" ? lateDays(a.accepted_at, today) : null,
      cost: (() => {
        const k = (adCosts ?? []).find((x) => x.addendum_id === a.id);
        return k ? { material: n(k.material_cost), other: n(k.other_cost) } : null;
      })(),
    })),
    canCosts: can(session, "costs.view"),
    bookTeam,
    warrantyEnd: warrantyDates.warrantyEnd,
    pageEnd: warrantyDates.pageEnd,
    today,
    canDecide: can(session, "approvals.decide"),
    canFinance: can(session, "finance.manage"),
    canSeeMoney: can(session, "finance.view"),
    terms: parseTerms(c.terms),
    templateTerms: tpl ? parseTerms(tpl.terms) : null,
    // named by the page in its language, as the printed voucher and the client page do (Dec 2026)
    receipts: (receipts ?? []).map((r) => ({ number: r.number, label: r.label, amount: Number(r.amount), paid_on: r.paid_on, ...receiptParts(r.payment_id, r.addendum_id, payments ?? [], addenda ?? []) })),
    invoices: (invoices ?? []).map((i) => ({ number: i.number, label: i.description, amount: Number(i.total), paid_on: i.issue_date, payment: billedPayment(i.payment, c.service, !!c.supply_only) })),
    openMaintenance: openMaintenance ?? 0,
    measurements: { sheets: measureSheets, ...measurementTotals(measureSheets) },
    creditNotes: (creditNotes ?? []).map((x) => ({ number: x.number, label: x.description, amount: Number(x.total), paid_on: x.issue_date })),
    vatPercent: effectiveVatPercent(session.organization.vat_number, Number(settings?.vat_percent ?? 15)),
    // priced without VAT before the company registered: the client can't sign it (owner, Dec 2026)
    beforeVat: (c.status === "draft" || c.status === "sent") && pricedBeforeVat(session.organization.vat_since, ver),
  };
}

/** An invoice's embedded payment (one row, or none for an addendum) — the list doesn't read the schedule's count. */
function billedPayment(p: unknown, service: string, supply: boolean): import("@/lib/invoices").InvoicePayment | null {
  const r = (Array.isArray(p) ? p[0] : p) as { seq: number; label: string; due_event: string | null; kind: string } | null | undefined;
  return r ? { seq: Number(r.seq), label: r.label, due_event: r.due_event, kind: r.kind, count: null, service, supply } : null;
}
