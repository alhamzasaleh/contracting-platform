import { agreementTotal } from "@/lib/subcontractors";
import { agreementVat, loadVatRate } from "@/lib/data/subcontractors";
import "server-only";
import { loadQuoteFacts } from "@/lib/data/quote-facts";
import { autoConfirmStages } from "@/lib/background";
import { projectLate, siteOf, type LatLng } from "@/lib/geo";
import { loadContractCommission, type ContractCommission } from "@/lib/data/marketers";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { aiConfigured } from "@/lib/ai/invoice";
import { can, type SessionContext } from "@/lib/auth/session";
import { loadProjectCosts } from "@/lib/data/purchases";
import { workingStage, overallProgress } from "@/lib/execution";
import { deliveryDate } from "@/lib/contracts";
import { loadBookingTeam, loadWarrantyEnd } from "@/lib/data/contracts";
import { loadStaffNames } from "@/lib/data/staff";
import { loadMeasurements } from "@/lib/data/measurements";
import { measurementTotals, type MeasureBasis, type MeasureLine, type Measurement } from "@/lib/measurements";
import { readPendingPins } from "@/lib/geo-pins";
import type { QuoteService } from "@/lib/pricing";
import type { StageStatus } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/** a running project on the field supervisor's home (`todayProjects()`) */
const OPEN_MAINTENANCE = ["open", "in_progress", "resolved"] as const;

export type TodayProject = ProjectListItem & { visitedToday: boolean };

export type ProjectListItem = {
  id: string; number: string; client: string; service: QuoteService; start_date: string; duration_days: number;
  /** draft / sent / accepted / cancelled — drafts and contracts with the client show to quotes.view only */
  status?: "draft" | "sent" | "accepted" | "cancelled";
  /** the project's name (the survey's title) */
  title?: string | null;
  progress: number; stage: string | null; stageStatus: StageStatus | null; lastVisit: string | null; newNotes: number; done: boolean;
  /** the site pin (client's pin, else coordinates in his map link) — for the projects map */
  site?: LatLng | null;
  clientNumber?: string;
  /** past its delivery date (incl. accepted additional works) and not handed over */
  late?: boolean;
  /** «توريد فقط»: no site visits (left out of «مشاريعي اليوم») */
  supply?: boolean;
};

/**
 * The projects' sites (their own pin, else their survey's, else the client's) through public.project_site_list —
 * projects.view is enough, so a supervisor without clients.view still sees where a project is.
 */
/** where a project's site comes from: its own pin, its survey's or the client's */
export type SiteSource = "project" | "survey" | "client";

export async function loadProjectSites(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string): Promise<Map<string, { site: LatLng | null; own: boolean; source: SiteSource | null; city: string | null; district: string | null }>> {
  const { data, error } = await supabase.rpc("project_site_list", { p_org: orgId });
  if (error) return new Map();
  return new Map((data ?? []).map((r) => [r.contract_id, { site: siteOf(r), own: r.own, source: r.source ?? null, city: r.city ?? null, district: r.district ?? null }]));
}

/** Read the organization's pending map links after the response (outside a request: skipped). */
function laterPendingPins(orgId: string) {
  try {
    after(() => readPendingPins({ orgId, limit: 10, budgetMs: 20_000 }).then(() => undefined));
  } catch {
    /* not in a request (tests) */
  }
}

export async function loadProjects(session: SessionContext, opts: { all?: boolean } = {}): Promise<ProjectListItem[]> {
  // stages whose remark period passed show as received in the list and on the map too
  await autoConfirmStages();
  const supabase = await createClient();
  const orgId = session.organization.id;
  // through the function: a field supervisor can't read contracts (and never gets their value); quotes.view
  // also sees drafts, contracts with the client and cancelled ones (the list's filters, owner Dec 2026)
  const pcP = Promise.resolve(supabase.rpc("project_contracts", { p_org: orgId })).then(({ data }) => data ?? []);
  const [{ data: contracts }, { data: clients }, { data: stages }, { data: visits }, { data: notes }, { data: addenda }, sites] = await Promise.all([
    pcP.then((cs) => ({ data: cs.filter((c) => (opts.all ? true : c.status === "accepted")) })),
    pcP.then((cs) => ({ data: cs.map((c) => ({ id: c.client_id, number: c.client_number ?? undefined, name: c.client_name })) })),
    supabase.from("project_stages").select("contract_id, seq, name, status, progress, is_final").eq("organization_id", orgId),
    supabase.from("site_visits").select("contract_id, checked_in_at").eq("organization_id", orgId).order("checked_in_at", { ascending: false }).limit(2000),
    supabase.from("client_notes").select("contract_id").eq("organization_id", orgId).eq("status", "new"),
    // accepted additional works' days come with the contract (a field supervisor can't read addenda)
    pcP.then((cs) => ({ data: cs.map((c) => ({ contract_id: c.id, extra_days: c.extra_days })) })),
    loadProjectSites(supabase, orgId),
  ]);
  // clients' short map links not read yet: read after the response (the list never waits for Google)
  if ((contracts ?? []).some((c) => !sites.get(c.id)?.site)) laterPendingPins(orgId);
  const byId = new Map((clients ?? []).map((c) => [c.id, c]));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  return (contracts ?? []).map((c) => {
    const own = (stages ?? []).filter((s) => s.contract_id === c.id);
    const cur = workingStage(own);
    return {
      id: c.id, number: c.number, status: c.status, client: byId.get(c.client_id)?.name ?? "—", title: c.title ?? null, service: c.service, start_date: c.start_date, duration_days: c.duration_days,
      progress: overallProgress(own), stage: cur?.name ?? null, stageStatus: cur?.status ?? null,
      lastVisit: (visits ?? []).find((v) => v.contract_id === c.id)?.checked_in_at ?? null,
      newNotes: (notes ?? []).filter((n) => n.contract_id === c.id).length,
      done: own.length > 0 && !cur,
      site: sites.get(c.id)?.site ?? null,
      clientNumber: byId.get(c.client_id)?.number,
      supply: !!c.supply_only,
      late: projectLate({ done: own.length > 0 && !cur, start: c.start_date, days: c.duration_days, extraDays: (addenda ?? []).filter((a) => a.contract_id === c.id).reduce((x, a) => x + (a.extra_days ?? 0), 0), today }),
    };
  });
}

export type StageView = {
  id: string; seq: number; name: string; status: StageStatus; progress: number; is_final: boolean; payment_event: string | null;
  report: string | null; report_ai: boolean; report_sent_at?: string | null; sent_at: string | null; deemed_at?: string | null; confirmed_at: string | null; confirmed_name: string | null; signed: boolean;
  updates: { id: string; progress: number; note: string | null; photos: { path: string; url: string | null }[]; created_at: string; visible: boolean }[];
};
/** an item of a supply-only order as delivered and received (no price) */
export type SupplyItem = { name: string; model: string | null; brand: string | null; unit: string; qty: number };
export type ProjectDetail = {
  /** title = the project's name (the survey's title) */
  contract: { id: string; number: string; service: QuoteService; start_date: string; duration_days: number; warranty_months: number; accepted_at: string | null; title?: string | null;
    /** «توريد فقط» (Dec 2026): one delivery & receipt, no site work */
    supply?: boolean;
    /** «توريد فقط»: what is delivered (never prices) — the supervisor checks it before sending (Sara, round 2) */
    supplyItems?: SupplyItem[] };
  client: { number?: string; name: string; phone: string | null; city: string | null; district: string | null; location_url: string | null };
  /** where the project is: its own pin (siteOwn), else the client's; null = not set */
  site?: LatLng | null;
  siteOwn?: boolean;
  /** where the site comes from (project / survey / client) */
  siteSource?: SiteSource | null;
  /** the project's city / district (its survey's own site, else the client's) */
  place?: { city: string | null; district: string | null } | null;
  /** projects.manage: may set this project's own site */
  canSetSite?: boolean;
  /** clients.view: the client's name links to his page */
  canOpenClient?: boolean;
  /** company name, signs the ready WhatsApp messages */
  orgName?: string;
  stages: StageView[];
  /** the service's stages now vs this project's (owner, Dec 2026): differs + nothing started → «تحديث المراحل من إعدادات الخدمة» */
  stageSync?: { template: string[]; differs: boolean; started: boolean; lost_payments?: { seq: number; label: string; due_event: string }[]; open_notes?: string[] } | null;
  visits: { id: string; checked_in_at: string; latitude: number | null; longitude: number | null; accuracy_m: number | null; note: string | null; by: string | null }[];
  notes: { id: string; body: string; photos: { path: string; url: string | null }[]; status: "new" | "seen" | "resolved"; reply: string | null; stage_id: string | null; created_at: string }[];
  /** kind measurement = «تسوية الأمتار»; adjust = what measurement sheets took off this payment (≤ 0) */
  payments: { seq: number; label: string; amount: number; due_event: string; status: string; kind?: "schedule" | "measurement"; adjust?: number; paid_amount?: number }[];
  /** finance.view: received / left per payment (the contract page's rule) */
  canSeeMoney?: boolean;
  /** transfer receipts from the client page waiting for finance (finance.view) */
  transferWaiting?: number;
  /** measurement sheets (owner, Nov 2026): what can be measured, the sheets, and what is owed back to the client */
  measure?: { basis: MeasureBasis | null; sheets: Measurement[]; owed: number };
  /** may record a refund to the client (finance.manage) */
  canRefund?: boolean;
  /** subcontractors on this project (purchases.view, RLS): agreed / earned / paid, linked to their card */
  subcontractors?: { number: string; name: string; scope: string; agreed: number; earned: number; paid: number; progress?: { done: number; of: number | null; unit: "m2" | "percent" } }[];
  /** amounts are read (quotes.view or finance.view); false = a field supervisor: no price anywhere */
  canSeePrices?: boolean;
  /** the agreed bill of quantities and framing plan without prices */
  canSeeQuantities?: boolean;
  /** accepted additional works: their own payment, and the days they add */
  addenda?: { id?: string; number: string; title: string; total: number; payment_status: "pending" | "requested" | "paid"; extra_days: number; paid_amount?: number }[];
  /** planned start, delivery (incl. accepted addenda days) and the warranty end once handed over */
  dates?: { start: string; delivery: string; extraDays: number; warrantyEnd: string | null };
  /** estimated materials vs actual materials, and the full actual cost (costs.view) — details on /purchases/costs */
  cost?: {
    estimated: number | null; materials: number; actual: number; reward?: ContractCommission; revenue?: number | null; labourHidden?: boolean;
    /** what the actual cost is made of (Sara, Dec 2026): purchases + expenses, petty cash, subcontractors earned, our team, warranty repairs, rewards paid */
    parts?: { purchases: number; petty: number; subcontractors: number; labour: number | null; maintenance: number; commission: number; /** piece 4هـ-2 */ backcharged?: number };
  } | null;
  /** the team priced on the quote (G1) — pre-selected when opening the schedule */
  bookTeam?: string | null;
  /** open maintenance requests on this project */
  openMaintenance?: number;
  /** its latest maintenance requests (the warranty tab) */
  maintenance?: { number: string; status: string; body: string; created_at: string }[];
  /** may open the schedule (schedule.view) */
  canSchedule?: boolean;
  canManage: boolean;
  /** may record purchases for this project (purchases.manage) */
  canPurchase: boolean;
  /** may open the contract page (quotes.view) */
  canViewContract: boolean;
  /** may open the project costs page (costs.view + purchases.view: it sits in the purchases section) */
  canOpenCosts: boolean;
  /** purchases.view: «مشتريات المشروع» (/purchases?project=C-…) */
  canSeePurchases?: boolean;
  /** the survey the project was priced from (clients.view + quotes.view): /clients/<CL>/surveys/<SV> */
  surveyHref?: string | null;
  aiEnabled: boolean;
};

export async function loadProject(session: SessionContext, number: string): Promise<ProjectDetail> {
  // stages past their remark period show as received (and their payments as asked) when the page opens
  await autoConfirmStages();
  const supabase = await createClient();
  const orgId = session.organization.id;
  // through the function: a field supervisor (projects.view alone) can't read contracts, and gets no value
  const { data: found } = await supabase.rpc("project_contracts", { p_org: orgId, p_number: number });
  const pc = found?.[0];
  if (!pc || pc.status !== "accepted") notFound();
  // the priced version (bookings, survey link): quotes.view only
  const priced = can(session, "quotes.view") || can(session, "finance.view");
  const { data: qref } = can(session, "quotes.view")
    ? await supabase.from("contracts").select("quote_id, quote_version").eq("id", pc.id).maybeSingle()
    : { data: null };
  const c = { ...pc, quote_id: qref?.quote_id ?? null, quote_version: qref?.quote_version ?? null };
  // the survey it was priced from: contract → quote → survey (+ its client's number for the address)
  const surveyP: Promise<string | null> =
    can(session, "clients.view") && can(session, "quotes.view") && !!c.quote_id
      ? (async () => {
          const { data: q } = await supabase.from("quotes").select("survey_id").eq("id", c.quote_id!).maybeSingle();
          if (!q?.survey_id) return null;
          const { data: sv } = await supabase.from("surveys").select("number, client_id").eq("id", q.survey_id).maybeSingle();
          if (!sv) return null;
          const { data: cl } = await supabase.from("clients").select("number").eq("id", sv.client_id).maybeSingle();
          return cl ? `/clients/${cl.number}/surveys/${sv.number}` : null;
        })()
      : Promise.resolve(null);
  // Promise.resolve: a query builder runs again on every .then(); a real promise runs it once and can be shared
  const updatesP = Promise.resolve(supabase.from("progress_updates").select("id, stage_id, progress, note, photos, created_at, visible_to_client").eq("contract_id", c.id).order("created_at", { ascending: false }).limit(300));
  const visitsP = Promise.resolve(supabase.from("site_visits").select("id, checked_in_at, latitude, longitude, accuracy_m, note, created_by").eq("contract_id", c.id).order("checked_in_at", { ascending: false }).limit(30));
  // sheets carry prices: projects.view alone reads their metres only
  const measuresP = priced ? loadMeasurements(supabase, c.id) : loadFieldMeasurements(supabase, c.id);
  // «توريد فقط»: the items to deliver (names and quantities only, public.project_supply_items)
  const supplyItemsP = c.supply_only
    ? Promise.resolve(supabase.rpc("project_supply_items", { p_contract: c.id })).then(({ data, error }) => {
        if (error) throw error;
        return (data ?? []).map((i) => ({ name: i.name, model: i.model, brand: i.brand, unit: i.unit, qty: Number(i.qty) }));
      })
    : Promise.resolve(undefined);
  const notesP = Promise.resolve(supabase.from("client_notes").select("id, body, photos, status, reply, stage_id, created_at").eq("contract_id", c.id).order("created_at", { ascending: false }));
  const [
    { data: client }, { data: stages }, { data: updates }, { data: visits }, { data: notes }, { data: payments }, who,
    { data: addenda }, maintenanceRows, openMaintenance, costs, warrantyEnd, bookTeam, signed, reward, sites, measures, subs, { count: transferWaiting }, { data: stageSync },
  ] = await Promise.all([
    Promise.resolve({ data: { number: pc.client_number ?? undefined, name: pc.client_name, phone: pc.client_phone, city: pc.client_city, district: pc.client_district, location_url: pc.client_location_url } }),
    supabase.from("project_stages").select("*").eq("contract_id", c.id).order("seq"),
    updatesP,
    visitsP,
    notesP,
    priced
      ? supabase.from("contract_payments").select("seq, label, amount, due_event, status, kind, measure_adjust, paid_amount").eq("contract_id", c.id).order("seq")
      : Promise.resolve({ data: [] as { seq: number; label: string; amount: number; due_event: string; status: string; kind: "schedule" | "measurement"; measure_adjust: number; paid_amount: number | null }[] }),
    // the visitors' names only (linked employees: «name · job», no hr data)
    visitsP.then(({ data }) => loadStaffNames(supabase, orgId, (data ?? []).map((v) => v.created_by))),
    priced
      ? supabase.from("addenda").select("id, number, title, total, payment_status, extra_days, paid_amount").eq("contract_id", c.id).eq("status", "accepted").order("created_at")
      : supabase.rpc("project_addenda_field", { p_contract: c.id }).then(({ data }) => ({
          data: (data ?? []).filter((a) => a.status === "accepted").map((a) => ({ id: a.id, number: a.number, title: a.title, total: 0, payment_status: "pending" as const, extra_days: a.extra_days, paid_amount: 0 })),
        })),
    // this project's maintenance requests (the warranty tab lists them; the open ones are counted)
    supabase.from("maintenance_requests").select("number, status, body, created_at").eq("contract_id", c.id).order("created_at", { ascending: false }).limit(20).then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
    // the open ones counted in the database (the list above holds only the latest)
    supabase.from("maintenance_requests").select("id", { count: "exact", head: true }).eq("contract_id", c.id).in("status", OPEN_MAINTENANCE).then(({ count, error }) => {
      if (error) throw error;
      return count ?? 0;
    }),
    // this project's costs only (filtered in the database; the same figures as the costs page)
    can(session, "costs.view") ? loadProjectCosts(session, c.id, { revenue: true }) : Promise.resolve(null),
    // the database's own warranty end (handover + warranty months)
    loadWarrantyEnd(session, c.id),
    // G1: the team priced on the quote, pre-selected when booking
    // (quotes.view: a member without it never reads the quote)
    c.quote_id && c.quote_version && can(session, "quotes.view")
      ? loadQuoteFacts(supabase, c.quote_id, [c.quote_version]).then((f) => loadBookingTeam(session, f[0] ?? null))
      : Promise.resolve(null),
    // short-lived signed URLs for every photo on the page (private bucket)
    Promise.all([updatesP, notesP, measuresP]).then(async ([u, nt, ms]): Promise<{ path: string | null; signedUrl: string | null }[]> => {
      const paths = [...new Set([...(u.data ?? []).flatMap((x) => x.photos), ...(nt.data ?? []).flatMap((x) => x.photos), ...ms.sheets.flatMap((x) => x.photos)])];
      return paths.length ? ((await supabase.storage.from("project-photos").createSignedUrls(paths, 600)).data ?? []) : [];
    }),
    // the success partner's reward on this project (internal: costs.view)
    can(session, "costs.view") ? loadContractCommission(session, c.id) : Promise.resolve(null),
    // the site (this project's own pin, else the client's) — projects.view is enough
    // this project's client: a short map link not read yet is read first (≤ 3 s), so check-in works
    readPendingPins({ orgId, clientIds: [c.client_id], budgetMs: 3000 }).then(() => loadProjectSites(supabase, orgId)),
    measuresP,
    // subcontractors on this project: their agreements, work and payments (purchases.view under RLS)
    // amounts with costs.view; else who works and how far (no rate, no money)
    can(session, "purchases.view") ? (can(session, "costs.view") ? loadProjectSubs(supabase, c.id) : loadFieldSubs(supabase, c.id)) : Promise.resolve([]),
    // transfer receipts from the client page waiting for finance (finance.view, RLS)
    can(session, "finance.view")
      ? supabase.from("transfer_proofs").select("id", { count: "exact", head: true }).eq("contract_id", c.id).eq("status", "pending")
      : Promise.resolve({ count: 0 }),
    // the service's stages now (projects.view + project access, checked by the database)
    supabase.rpc("project_stage_sync", { p_contract: c.id }),
  ]);
  const surveyHref = await surveyP;
  const extraDays = (addenda ?? []).reduce((s, a) => s + a.extra_days, 0);
  const own = costs?.find((x) => x.id === c.id);
  const url = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const photo = (p: string) => ({ path: p, url: url.get(p) ?? null });
  return {
    contract: { id: c.id, number: c.number, service: c.service, start_date: c.start_date, duration_days: c.duration_days, warranty_months: c.warranty_months, accepted_at: c.accepted_at, title: c.title ?? null, supply: !!c.supply_only, supplyItems: await supplyItemsP },
    /** amounts (payments, addenda, sheets' money) are read: quotes.view or finance.view */
    canSeePrices: priced,
    /** the agreed bill of quantities / framing plan without prices (projects.quantities or quotes.view) */
    canSeeQuantities: can(session, "quotes.view") || can(session, "projects.quantities"),
    client: client ?? { name: "—", phone: null, city: null, district: null, location_url: null },
    site: sites.get(c.id)?.site ?? null,
    siteOwn: sites.get(c.id)?.own ?? false,
    siteSource: sites.get(c.id)?.source ?? null,
    // where the project is (its survey's own place, else the client's address)
    place: sites.has(c.id) ? { city: sites.get(c.id)!.city, district: sites.get(c.id)!.district } : null,
    canSetSite: can(session, "projects.manage"),
    canOpenClient: can(session, "clients.view"),
    orgName: session.organization.name,
    stages: (stages ?? []).map((s) => ({
      id: s.id, seq: s.seq, name: s.name, status: s.status, progress: s.progress, is_final: s.is_final, payment_event: s.payment_event,
      report: s.report, report_ai: s.report_ai, report_sent_at: s.report_sent_at ?? null, sent_at: s.sent_at, deemed_at: s.deemed_at, confirmed_at: s.confirmed_at, confirmed_name: s.confirmed_name, signed: !!s.confirmed_signature,
      updates: (updates ?? []).filter((u) => u.stage_id === s.id).map((u) => ({ id: u.id, progress: u.progress, note: u.note, photos: u.photos.map(photo), created_at: u.created_at, visible: u.visible_to_client })),
    })),
    stageSync: (stageSync as ProjectDetail["stageSync"]) ?? null,
    visits: (visits ?? []).map((v) => ({ ...v, latitude: v.latitude == null ? null : Number(v.latitude), longitude: v.longitude == null ? null : Number(v.longitude), accuracy_m: v.accuracy_m == null ? null : Number(v.accuracy_m), by: v.created_by ? (who.get(v.created_by) ?? null) : null })),
    notes: (notes ?? []).map((n) => ({ ...n, photos: n.photos.map(photo) })),
    payments: (payments ?? []).map((p) => ({ seq: p.seq, label: p.label, amount: Number(p.amount), due_event: p.due_event, status: p.status, kind: p.kind, adjust: Number(p.measure_adjust ?? 0), paid_amount: Number(p.paid_amount ?? 0) })),
    // a work order (items) has no measured quantities: no measurement sheets
    measure: c.service === "items" ? undefined : {
      basis: measures.basis,
      sheets: measures.sheets.map((m) => ({ ...m, photos: m.photos.map(photo) })),
      owed: measurementTotals(measures.sheets).owed,
    },
    canRefund: can(session, "finance.manage"),
    subcontractors: subs,
    addenda: (addenda ?? []).map((a) => ({ ...a, total: Number(a.total), paid_amount: Number(a.paid_amount ?? 0) })),
    // delivery: the same date as the contract page (start + duration + accepted addenda days)
    dates: { start: c.start_date, delivery: deliveryDate(c.start_date, c.duration_days, extraDays), extraDays, warrantyEnd },
    // the estimate covers materials only: compare it with actual materials; the full actual apart
    cost: own ? {
      estimated: own.estimated, materials: own.materialsActual, actual: own.actual, reward, revenue: own.revenue ?? null, labourHidden: !can(session, "hr.view"),
      parts: { purchases: own.materialsActual - own.petty, petty: own.petty, subcontractors: own.subcontractors, labour: own.labour ?? null, maintenance: own.maintenance ?? 0, commission: own.commission ?? 0, backcharged: own.backcharged ?? 0 },
    } : null,
    bookTeam,
    openMaintenance,
    maintenance: maintenanceRows.map((m) => ({ number: m.number, status: m.status, body: m.body, created_at: m.created_at })),
    canSchedule: can(session, "schedule.view"),
    canManage: can(session, "projects.manage"),
    canPurchase: can(session, "purchases.manage") && can(session, "quotes.view"),
    canViewContract: can(session, "quotes.view"),
    canSeeMoney: can(session, "finance.view"),
    transferWaiting: transferWaiting ?? 0,
    canOpenCosts: can(session, "costs.view") && can(session, "purchases.view"),
    canSeePurchases: can(session, "purchases.view"),
    surveyHref,
    aiEnabled: aiConfigured(),
  };
}

/**
 * Final handover certificate (print): only once the client has signed the final stage. Read through
 * project_contracts so a field supervisor can print it for his project; the client's ID number only for
 * whoever reads the contract or the client (the field supervisor's copy has none — owner, Dec 2026).
 */
export async function loadCertificate(session: SessionContext, number: string) {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const pc = (await supabase.rpc("project_contracts", { p_org: orgId, p_number: number })).data?.[0];
  if (!pc || pc.status !== "accepted") notFound();
  const [{ data: c }, { data: client }, { data: final }, { data: supplyItems }] = await Promise.all([
    supabase.from("contracts").select("client_id_number").eq("id", pc.id).maybeSingle(),
    supabase.from("clients").select("id_number").eq("id", pc.client_id).maybeSingle(),
    supabase.from("project_stages").select("confirmed_at, confirmed_name, confirmed_signature, confirmed_ip, sent_at").eq("contract_id", pc.id).eq("is_final", true).eq("status", "confirmed").maybeSingle(),
    // «توريد فقط»: the delivery & receipt record lists the items (no prices; the field supervisor reads them too)
    pc.supply_only ? supabase.rpc("project_supply_items", { p_contract: pc.id }) : Promise.resolve({ data: null }),
  ]);
  if (!final) notFound();
  // the certificate names the client by the ID number the contract was signed with
  return {
    contract: { number: pc.number, service: pc.service, warranty_months: pc.warranty_months, title: pc.title, accepted_at: pc.accepted_at },
    supply: pc.supply_only ? { items: (supplyItems ?? []).map((i) => ({ name: i.name, model: i.model, brand: i.brand, unit: i.unit, qty: Number(i.qty) })) } : null,
    client: { name: pc.client_name, id_number: c?.client_id_number ?? client?.id_number ?? null },
    final,
  };
}

/** Measurement sheets in metres only (projects.view alone): no price, no money, no basis to create one. */
async function loadFieldMeasurements(supabase: Awaited<ReturnType<typeof createClient>>, contractId: string) {
  const { data } = await supabase.rpc("project_measurements_field", { p_contract: contractId });
  return {
    basis: null,
    sheets: (data ?? []).map((m) => ({
      id: m.id, number: m.number, status: m.status as Measurement["status"], notes: null, photos: [] as string[], sent_at: m.sent_at, client_decided_at: m.client_decided_at, client_name: null, client_note: m.client_note,
      lines: m.lines.map((l) => ({ work_type: l.work_type, measured_area: Number(l.measured_area), agreed_area: Number(l.agreed_area ?? 0), price_per_m2: 0, diff_area: Number(l.measured_area) - Number(l.agreed_area ?? 0), diff_amount: 0 })) as MeasureLine[],
      diff_subtotal: 0, diff_vat: 0, diff_total: 0, credit_amount: 0, refunded_at: null,
    })),
  };
}

/** Subcontractors on the project without money (purchases.view without costs.view): who, what, how far. */
async function loadFieldSubs(supabase: Awaited<ReturnType<typeof createClient>>, contractId: string) {
  const { data } = await supabase.rpc("project_subcontractors_field", { p_contract: contractId });
  return (data ?? []).map((g) => ({
    number: g.subcontractor_number, name: g.name, scope: g.scope, agreed: 0, earned: 0, paid: 0,
    progress: g.basis === "per_m2" ? { done: Number(g.done_m2), of: g.quantity_m2 == null ? null : Number(g.quantity_m2), unit: "m2" as const } : { done: Number(g.done_percent), of: 100, unit: "percent" as const },
  }));
}

async function loadProjectSubs(supabase: Awaited<ReturnType<typeof createClient>>, contractId: string) {
  const { data: ags } = await supabase.from("subcontractor_agreements").select("id, subcontractor_id, organization_id, scope, basis, rate, quantity_m2, price_includes_vat").eq("contract_id", contractId);
  const ids = (ags ?? []).map((g) => g.id);
  if (!ids.length) return [];
  const [{ data: subs }, { data: work }, { data: pays }, vatRate, received] = await Promise.all([
    supabase.from("subcontractors").select("id, number, name, vat_number, vat_since").in("id", [...new Set((ags ?? []).map((g) => g.subcontractor_id))]),
    supabase.from("subcontractor_work").select("agreement_id, amount, quantity_m2, percent").in("agreement_id", ids),
    supabase.from("subcontractor_payments").select("agreement_id, amount").neq("method", "offset").in("agreement_id", ids),
    loadVatRate(supabase, ags![0].organization_id),
    // money he gave back (piece 5ج-1): net of it, as on his card
    // a failed read throws: never a balance without it
    supabase.from("subcontractor_receipts").select("agreement_id, amount").in("agreement_id", ids).eq("status", "live").then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
  ]);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return (ags ?? []).map((g) => {
    const sub = (subs ?? []).find((x) => x.id === g.subcontractor_id);
    return {
      number: sub?.number ?? "", name: sub?.name ?? "—", scope: g.scope,
      // his card's value: recorded work as recorded + what is left at today's VAT
      agreed: agreementTotal(
        { basis: g.basis, rate: Number(g.rate), quantity_m2: g.quantity_m2 == null ? null : Number(g.quantity_m2), vat: agreementVat(sub, g, vatRate) },
        (work ?? []).filter((w) => w.agreement_id === g.id).map((w) => ({ amount: Number(w.amount), quantity_m2: w.quantity_m2 == null ? null : Number(w.quantity_m2), percent: w.percent == null ? null : Number(w.percent) })),
      ),
      earned: r2((work ?? []).filter((w) => w.agreement_id === g.id).reduce((a, w) => a + Number(w.amount), 0)),
      paid: r2((pays ?? []).filter((x) => x.agreement_id === g.id).reduce((a, x) => a + Number(x.amount), 0)
               - received.filter((x) => x.agreement_id === g.id).reduce((a, x) => a + Number(x.amount), 0)),
    };
  });
}
