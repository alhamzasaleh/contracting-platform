/** Loaders for services priced by items (cameras, security, network…). */
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import { effectiveVatPercent } from "@/lib/costing";
import { loadMarketerChoices } from "@/lib/data/marketers";
import { defaultOrder, itemsCostVat, itemsSubVatRate, type ItemsSelection, type ItemUnit } from "@/lib/items";
import type { CatalogueItem } from "@/lib/items/read";
import { defaultPartner } from "@/lib/marketers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);

export type ItemsService = {
  id: string; code: string; name: string; nameEn: string | null;
  days: number | null; warrantyMonths: number | null;
  subcontractor: { id: string; name: string; vat: boolean } | null;
};

/** an items service of the org (active), with its subcontractor */
export async function loadItemsService(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, by: { code?: string; id?: string }): Promise<ItemsService | null> {
  let q = supabase.from("services").select("id, code, name_ar, name_en, pricing, order_days, warranty_months, subcontractor_id, is_active").eq("organization_id", orgId);
  q = by.id ? q.eq("id", by.id) : q.eq("code", by.code!);
  const { data: s } = await q.maybeSingle();
  // a paused service takes no new quotes (the database refuses them too)
  if (!s || s.pricing !== "items" || !s.is_active) return null;
  // the service's own subcontractor, read by the server: whether his VAT is our cost must not
  // depend on the pricer holding purchases.view (subcontractors' RLS) — the same price for everyone
  const { data: sub } = s.subcontractor_id
    ? await createAdminClient().from("subcontractors").select("id, name, vat_number").eq("id", s.subcontractor_id).eq("organization_id", orgId).maybeSingle()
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

/** the service's saved items (costs.view — the RLS reads them only then) */
export async function loadServiceItems(supabase: Awaited<ReturnType<typeof createClient>>, serviceId: string): Promise<CatalogueItem[]> {
  const { data } = await supabase.from("service_items").select("id, name, model, brand, unit, cost, is_active").eq("service_id", serviceId).order("sort_order").order("name");
  return (data ?? []).map((r) => ({ id: r.id, name: r.name, model: r.model, brand: r.brand, unit: r.unit as ItemUnit, cost: n(r.cost), active: r.is_active }));
}

/** his VAT as our cost (`itemsCostVat`) for this service; `vatRate` = the configured rate */
export function costVatFor(session: SessionContext, service: ItemsService, vatRate: number, subVat = false): number {
  return itemsCostVat(session.organization.vat_number, !!service.subcontractor?.vat, vatRate, subVat);
}

/** the rate a quote may tick «he adds VAT» at (`itemsSubVatRate`) */
export function subVatRate(session: SessionContext, service: ItemsService, vatRate: number): number {
  return itemsSubVatRate(session.organization.vat_number, !!service.subcontractor?.vat, vatRate);
}

export type ItemsEditorData = Awaited<ReturnType<typeof loadItemsEditor>>;

/** Data for the items quote editor: a new quote from a survey, or a new version of one. */
export async function loadItemsEditor(session: SessionContext, args: { surveyNumber?: string; serviceCode?: string; quoteNumber?: string }) {
  const supabase = await createClient();
  const orgId = session.organization.id;
  let quote: { id: string; number: string; survey_id: string; current_version: number; marketer_id: string | null; marketer_set: boolean; service_id: string } | null = null;
  if (args.quoteNumber) {
    const { data } = await supabase.from("quotes").select("id, number, service, service_id, survey_id, current_version, marketer_id, marketer_set").eq("organization_id", orgId).eq("number", args.quoteNumber).maybeSingle();
    if (!data || data.service !== "items" || !data.service_id || !data.survey_id) notFound();
    quote = { id: data.id, number: data.number, survey_id: data.survey_id, current_version: data.current_version, marketer_id: data.marketer_id ?? null, marketer_set: !!data.marketer_set, service_id: data.service_id };
  }
  const surveyQ = supabase.from("surveys").select("id, number, title, client_id").eq("organization_id", orgId);
  const [{ data: survey }, service, { data: settings }, v] = await Promise.all([
    (quote ? surveyQ.eq("id", quote.survey_id) : surveyQ.eq("number", args.surveyNumber ?? "")).maybeSingle(),
    loadItemsService(supabase, orgId, quote ? { id: quote.service_id } : { code: args.serviceCode }),
    supabase.from("pricing_settings").select("min_margin_percent, default_margin_percent, vat_percent, default_warranty_months").eq("organization_id", orgId).maybeSingle(),
    quote ? supabase.from("quote_versions").select("selection, client_view, notes").eq("quote_id", quote.id).eq("version", quote.current_version).maybeSingle().then((r) => r.data) : Promise.resolve(null),
  ]);
  if (!survey || !service) notFound();
  const [{ data: client }, items, partners, { data: stages }] = await Promise.all([
    supabase.from("clients").select("id, number, name, phone, city, marketer_id").eq("id", survey.client_id).maybeSingle(),
    loadServiceItems(supabase, service.id),
    loadMarketerChoices(supabase, orgId),
    supabase.from("service_stages").select("name_ar").eq("service_id", service.id),
  ]);
  if (!client) notFound();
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
    vatPercent,
    costVatPercent: costVatFor(session, service, n(settings?.vat_percent ?? 15)),
    subVatPercent: subVatRate(session, service, n(settings?.vat_percent ?? 15)),
    canRemember: can(session, "catalogue.manage"),
    // a payment «after the supply» is asked by itself only when the order has a supply stage
    // (the default stages do; the service's own ones need one named «توريد» — private.stage_template)
    supplyStage: !stages?.length || stages.some((x) => x.name_ar.includes("توريد")),
    partners, partnerId: defaultPartner(quote, client.marketer_id),
  };
}
