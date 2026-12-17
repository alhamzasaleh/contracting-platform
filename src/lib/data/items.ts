/** Loaders for services priced by items (cameras, security, network…). */
import { loadQuoteSelections } from "@/lib/data/quote-facts";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import { effectiveVatPercent } from "@/lib/costing";
import { loadMarketerChoices } from "@/lib/data/marketers";
import { defaultOrder, isItemsView, itemsVatRates, orderMode, type ItemsSelection, type ItemUnit, type OrderEvent } from "@/lib/items";
import type { CatalogueItem } from "@/lib/items/read";
import { clientAdvanceOf, type SubOnFile, type SubStage, type SubTerm } from "@/lib/items/subcontractor";
import { defaultPartner } from "@/lib/marketers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);

export type ItemsService = {
  id: string; code: string; name: string; nameEn: string | null;
  days: number | null; warrantyMonths: number | null;
  /** the service's default subcontractor while active (a stopped one is never priced with nor taken) */
  subcontractor: { id: string; name: string; vat: boolean } | null;
};

/** an items service of the org (active), with its subcontractor */
export async function loadItemsService(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, by: { code?: string; id?: string }, opts: { paused?: boolean } = {}): Promise<ItemsService | null> {
  let q = supabase.from("services").select("id, code, name_ar, name_en, pricing, order_days, warranty_months, subcontractor_id, is_active").eq("organization_id", orgId);
  q = by.id ? q.eq("id", by.id) : q.eq("code", by.code!);
  const { data: s } = await q.maybeSingle();
  // a paused service takes no new quotes (the database refuses them too); its items may still be kept up to date
  if (!s || s.pricing !== "items" || (!s.is_active && !opts.paused)) return null;
  // the service's own subcontractor, read by the server: whether his VAT is our cost must not
  // depend on the pricer holding purchases.view (subcontractors' RLS) — the same price for everyone
  const { data: sub } = s.subcontractor_id
    ? await createAdminClient().from("subcontractors").select("id, name, vat_number").eq("id", s.subcontractor_id).eq("organization_id", orgId).eq("is_active", true).maybeSingle()
    : { data: null };
  return {
    id: s.id, code: s.code, name: s.name_ar, nameEn: s.name_en ?? null,
    days: s.order_days ?? null, warrantyMonths: s.warranty_months ?? null,
    subcontractor: sub ? { id: sub.id, name: sub.name, vat: !!sub.vat_number } : null,
  };
}

/**
 * Subcontractors to pick for an items service (names only), read by the server: the services
 * page is catalogue.manage, the subcontractors' RLS is purchases.view — a list empty for lack of
 * it would save the service without its subcontractor.
 */
export async function loadSubcontractorChoices(orgId: string, keepId: string | null = null): Promise<{ id: string; name: string }[]> {
  const { data } = await createAdminClient().from("subcontractors").select("id, name, is_active").eq("organization_id", orgId).order("name");
  return (data ?? []).filter((x) => x.is_active || x.id === keepId).map((x) => ({ id: x.id, name: x.name }));
}

export type ItemsSubChoice = { id: string; name: string; /** a VAT number is on file */ vat: boolean; /** linked to this service */ onService: boolean };

/**
 * Subcontractors to pick on an items quote, the service's own first (owner, Dec 2026: a service may
 * have several). Read by the server like `loadSubcontractorChoices` (the editor needs quotes.manage +
 * costs.view, not purchases.view); only names and whether a VAT number is on file reach the browser.
 * `onFile` (numbers too) stays on the server for matching a read quote's issuer.
 */
export async function loadItemsSubs(orgId: string, serviceId: string): Promise<{ choices: ItemsSubChoice[]; onFile: SubOnFile[] }> {
  const admin = createAdminClient();
  const [{ data: subs }, { data: links }] = await Promise.all([
    admin.from("subcontractors").select("id, name, vat_number, cr_number, is_active").eq("organization_id", orgId).order("name"),
    admin.from("service_subcontractors").select("subcontractor_id").eq("organization_id", orgId).eq("service_id", serviceId),
  ]);
  const linked = new Set((links ?? []).map((l) => l.subcontractor_id));
  // active ones only: a stopped subcontractor is never offered (the database refuses him too)
  const live = (subs ?? []).filter((x) => x.is_active);
  return {
    choices: live.map((x) => ({ id: x.id, name: x.name, vat: !!x.vat_number, onService: linked.has(x.id) })).sort((a, b) => Number(b.onService) - Number(a.onService)),
    onFile: live.map((x) => ({ id: x.id, name: x.name, vat: x.vat_number ?? null, cr: x.cr_number ?? null })),
  };
}

/** the order's stages of an items service (his payments are tied to them) */
export async function loadItemsStages(supabase: Awaited<ReturnType<typeof createClient>>, serviceId: string, supply = false): Promise<SubStage[]> {
  // supply only: the one delivery & receipt (`private.supply_stages`)
  const { data, error } = await supabase.rpc("items_service_stages", { p_service: serviceId, p_supply: supply });
  if (error) throw new Error(`items stages: ${error.code}`);
  return (data ?? []).map((x) => ({ name: x.name, payment_event: x.payment_event }));
}

/**
 * An accepted order's own stages (copied from the service when the client accepted): his payments are
 * linked to these once there is a contract (the service's stages may have changed since). Read by the
 * server for the quote's own contract only (the stages' RLS is projects.view).
 */
export async function loadOrderStages(orgId: string, quoteId: string): Promise<SubStage[] | null> {
  const admin = createAdminClient();
  const { data: c } = await admin.from("contracts").select("id").eq("organization_id", orgId).eq("quote_id", quoteId).eq("status", "accepted").maybeSingle();
  if (!c) return null;
  const { data, error } = await admin.from("project_stages").select("name, payment_event").eq("contract_id", c.id).order("seq");
  if (error) throw new Error(`order stages: ${error.code}`);
  return (data ?? []).map((x) => ({ name: x.name, payment_event: x.payment_event }));
}

/** the service's saved items (costs.view — the RLS reads them only then) */
export async function loadServiceItems(supabase: Awaited<ReturnType<typeof createClient>>, serviceId: string): Promise<CatalogueItem[]> {
  const { data } = await supabase.from("service_items").select("id, organization_id, name, model, brand, unit, cost, sub_vat, is_active, cost_from, cost_on").eq("service_id", serviceId).order("sort_order").order("name");
  // whose quote each cost came from: names only, read by the server (the subcontractors' RLS is purchases.view)
  const ids = [...new Set((data ?? []).map((r) => r.cost_from).filter((x): x is string => !!x))];
  const { data: subs } = ids.length && data?.[0]
    ? await createAdminClient().from("subcontractors").select("id, name").eq("organization_id", data[0].organization_id).in("id", ids)
    : { data: [] as { id: string; name: string }[] };
  const nameOf = new Map((subs ?? []).map((x) => [x.id, x.name]));
  return (data ?? []).map((r) => ({
    id: r.id, name: r.name, model: r.model, brand: r.brand, unit: r.unit as ItemUnit, cost: n(r.cost), subVat: !!r.sub_vat, active: r.is_active,
    costFrom: r.cost_from ? nameOf.get(r.cost_from) ?? null : null, costOn: r.cost_on ?? null,
  }));
}

/** his VAT for this service (`itemsVatRates`); always from the configured rate in pricing_settings */
export function serviceVatRates(session: SessionContext, service: ItemsService, settings: { vat_percent: unknown } | null | undefined) {
  return itemsVatRates(session.organization.vat_number, !!service.subcontractor?.vat, n(settings?.vat_percent ?? 15));
}

export type ItemsEditorData = Awaited<ReturnType<typeof loadItemsEditor>>;

/** Data for the items quote editor: a new quote from a survey, or a new version of one. */
export async function loadItemsEditor(session: SessionContext, args: { surveyNumber?: string; serviceCode?: string; quoteNumber?: string }) {
  const supabase = await createClient();
  const orgId = session.organization.id;
  let quote: { id: string; number: string; survey_id: string; current_version: number; marketer_id: string | null; marketer_set: boolean; service_id: string; subcontractor_id: string | null; sub_payments: unknown } | null = null;
  if (args.quoteNumber) {
    const { data } = await supabase.from("quotes").select("id, number, service, service_id, survey_id, current_version, marketer_id, marketer_set, subcontractor_id").eq("organization_id", orgId).eq("number", args.quoteNumber).maybeSingle();
    if (!data || data.service !== "items" || !data.service_id || !data.survey_id) notFound();
    quote = { id: data.id, number: data.number, survey_id: data.survey_id, current_version: data.current_version, marketer_id: data.marketer_id ?? null, marketer_set: !!data.marketer_set, service_id: data.service_id, subcontractor_id: data.subcontractor_id ?? null, sub_payments: (await supabase.from("quote_sub_terms").select("terms").eq("quote_id", data.id).maybeSingle()).data?.terms ?? null };
  }
  const surveyQ = supabase.from("surveys").select("id, number, title, client_id").eq("organization_id", orgId);
  const [{ data: survey }, service, { data: settings }, v] = await Promise.all([
    (quote ? surveyQ.eq("id", quote.survey_id) : surveyQ.eq("number", args.surveyNumber ?? "")).maybeSingle(),
    loadItemsService(supabase, orgId, quote ? { id: quote.service_id } : { code: args.serviceCode }),
    supabase.from("pricing_settings").select("min_margin_percent, default_margin_percent, vat_percent, default_warranty_months").eq("organization_id", orgId).maybeSingle(),
    quote
      ? Promise.all([
          supabase.from("quote_versions").select("client_view, notes").eq("quote_id", quote.id).eq("version", quote.current_version).maybeSingle().then((r) => r.data),
          loadQuoteSelections(supabase, quote.id, [quote.current_version]),
        ]).then(([row, sel]) => (row ? { ...row, selection: sel.get(quote!.current_version) ?? null } : null))
      : Promise.resolve(null),
  ]);
  if (!survey || !service) notFound();
  const [{ data: client }, items, partners, stages, subs] = await Promise.all([
    supabase.from("clients").select("id, number, name, phone, city, marketer_id").eq("id", survey.client_id).maybeSingle(),
    loadServiceItems(supabase, service.id),
    loadMarketerChoices(supabase, orgId),
    loadItemsStages(supabase, service.id),
    loadItemsSubs(orgId, service.id),
  ]);
  if (!client) notFound();
  // the quote's own (while active), else the service's default
  const subId = [quote?.subcontractor_id, service.subcontractor?.id].find((id) => id && subs.choices.some((c) => c.id === id)) ?? null;
  const vatPercent = effectiveVatPercent(session.organization.vat_number, n(settings?.vat_percent ?? 15));
  const saved = v?.selection as unknown as ItemsSelection | null;
  const initial: ItemsSelection = saved?.kind === "items"
    ? saved
    : {
        kind: "items", serviceId: service.id, lines: [],
        marginPercent: n(settings?.default_margin_percent ?? 28), contingencyPercent: 0, roundingStep: 1, showModels: true,
        // the service's own warranty, else the company's default (§3.13)
        order: defaultOrder(service.days, service.warrantyMonths ?? (settings?.default_warranty_months ?? null)),
      };
  return {
    quote: quote ? { id: quote.id, number: quote.number } : null,
    survey: { id: survey.id, number: survey.number, title: survey.title },
    client: { number: client.number, name: client.name },
    service, items, initial,
    discount: n((v?.client_view as { discountPercent?: number } | null)?.discountPercent ?? 0),
    notes: v?.notes ?? null,
    minMargin: n(settings?.min_margin_percent ?? 20),
    // the owner's own approvals are stored approved by the database (owner, Dec 2026)
    ownerSaves: session.role === "owner",
    vatPercent,
    vatRates: serviceVatRates(session, service, settings),
    canRemember: can(session, "catalogue.manage"),
    // a payment «after the supply» is asked by itself only when the order has a supply stage
    // (the default stages do; the service's own ones need one named «توريد» — private.stage_template)
    supplyStage: stages.some((x) => x.payment_event === "material_supply"),
    installWarranty: defaultOrder(service.days, service.warrantyMonths ?? (settings?.default_warranty_months ?? null)).warrantyMonths,
    partners, partnerId: defaultPartner(quote, client.marketer_id),
    // the quote's subcontractor (else the service's default) and his payment terms (null = the client's percentages)
    subs: subs.choices,
    stages,
    sub: {
      id: subId,
      terms: Array.isArray(quote?.sub_payments) ? (quote!.sub_payments as SubTerm[]) : null,
      // the quote's subcontractor was stopped since: the editor asks for another
      stopped: !!quote?.subcontractor_id && !subs.choices.some((c) => c.id === quote!.subcontractor_id),
    },
    companyVat: !!session.organization.vat_number,
  };
}

/**
 * Linking the subcontractor of an order accepted without one (Q-2026-005): what the dialog needs, on
 * the quote page and in the project file (Sara, Dec 2026: one tap, with the figures). quotes.manage +
 * costs.view; null once he has an agreement. His agreement's value is `subAgreementValue` on the
 * agreed version's cost; the stages the client already received fall due at once.
 */
export type OrderLink = {
  quoteId: string; quoteNumber: string;
  subs: ItemsSubChoice[]; stages: SubStage[]; payments: { percent: number; event: OrderEvent }[];
  cost: number; vatPercent: number; markedCost: number; clientAdvance: number | null;
  /** stages the client received (their payments fall due as soon as he is linked) */
  received: string[];
  /** false = an offer issued / sent and not answered yet: linking or changing him is internal (no new
   *  version, nothing to the client) and his agreement opens when the client accepts (owner, Dec 2026) */
  accepted: boolean;
  /** the quote's own subcontractor and terms (an offer out may already have one): the dialog starts there */
  current: { id: string; terms: SubTerm[] | null } | null;
};

export async function loadOrderLink(session: SessionContext, quoteId: string): Promise<OrderLink | null> {
  if (!can(session, "quotes.manage") || !can(session, "costs.view")) return null;
  const orgId = session.organization.id;
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: q } = await supabase.from("quotes").select("id, number, service, service_id, status, current_version, subcontractor_id").eq("id", quoteId).eq("organization_id", orgId).maybeSingle();
  if (!q || q.service !== "items" || !q.service_id) return null;
  // agreements' RLS is purchases.view: whether he has one, and the project's stages, are read by the server
  const { data: k } = await admin.from("contracts").select("id, status, quote_version").eq("organization_id", orgId).eq("quote_id", q.id).neq("status", "cancelled").maybeSingle();
  if (k && k.status !== "accepted") return null;
  // no order yet: only an offer that is out (issued / expired) — a draft is changed in the editor, a declined one never
  if (!k && !["issued", "expired"].includes(q.status)) return null;
  if (k) {
    const { count } = await admin.from("subcontractor_agreements").select("id", { count: "exact", head: true }).eq("contract_id", k.id);
    if (count) return null;
  }
  const { data: v } = await supabase.from("quote_versions").select("id, version, total, vat_percent, client_view").eq("quote_id", q.id).eq("version", k ? k.quote_version : q.current_version).maybeSingle();
  if (!v) return null;
  const [subs, stageRows, costRow, selections] = await Promise.all([
    loadItemsSubs(orgId, q.service_id),
    k ? admin.from("project_stages").select("name, payment_event, status").eq("contract_id", k.id).order("seq")
      : loadItemsStages(supabase, q.service_id, isItemsView(v.client_view) && orderMode(v.client_view.order) === "supply").then((data) => ({ data: data.map((x) => ({ ...x, status: "pending" })), error: null })),
    supabase.from("quote_version_costs").select("cost").eq("quote_version_id", v.id).maybeSingle(),
    loadQuoteSelections(supabase, q.id, [v.version]),
  ]);
  if (stageRows.error) throw new Error(`order stages: ${stageRows.error.code}`);
  // his terms are costs: read by the server for this quote only (the caller holds costs.view)
  const { data: own } = q.subcontractor_id ? await admin.from("quote_sub_terms").select("terms").eq("quote_id", q.id).maybeSingle() : { data: null };
  const lines = ((selections.get(v.version) as { lines?: { qty?: number; cost?: number; subVat?: boolean }[] } | undefined)?.lines ?? []);
  const payments = (v.client_view as { order?: { payments?: { percent: number; event: OrderEvent }[] } } | null)?.order?.payments ?? [];
  const total = n(v.total);
  return {
    quoteId: q.id, quoteNumber: q.number,
    subs: subs.choices,
    stages: (stageRows.data ?? []).map((x) => ({ name: x.name, payment_event: x.payment_event })),
    received: (stageRows.data ?? []).filter((x) => x.status === "confirmed").map((x) => x.name),
    payments,
    cost: n(costRow.data?.cost),
    vatPercent: n(v.vat_percent),
    markedCost: lines.filter((l) => l.subVat).reduce((a, l) => a + n(l.qty) * n(l.cost), 0),
    clientAdvance: clientAdvanceOf(total, payments),
    accepted: !!k,
    current: q.subcontractor_id ? { id: q.subcontractor_id, terms: (own?.terms ?? null) as unknown as SubTerm[] | null } : null,
  };
}
