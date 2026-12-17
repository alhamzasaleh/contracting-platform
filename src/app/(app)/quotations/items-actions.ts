"use server";
/**
 * Quotes of services priced by items (owner, Dec 2026). The server prices the selection again
 * (never the browser's numbers), freezes it as a version through save_quote_version and raises
 * the margin / discount approvals, like the area quotes.
 */
import { acceptedBeforeVat } from "@/lib/quotes/before-vat";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { runBackground } from "@/lib/background";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { readItemsQuote } from "@/lib/ai/items-quote";
import { loadItemsService, loadItemsStages, loadItemsSubs, loadOrderStages, loadServiceItems } from "@/lib/data/items";
import { loadMarketerChoices } from "@/lib/data/marketers";
import { effectiveVatPercent } from "@/lib/costing";
import { isItemsView, itemsApprovals, itemsClientView, itemsVatRates, manualBelowMin, orderMode, priceItems, remembersCosts, type ItemsSelection } from "@/lib/items";
import { cleanItemsQuote, matchItems, type ItemsQuoteDraft } from "@/lib/items/read";
import { itemsSaveSchema, subTermSchema } from "@/lib/items/schema";
import { cleanSubDetails, matchSubcontractor, subTermsProblems, termsFromRead, type SubTerm } from "@/lib/items/subcontractor";
import { newCatalogueItems } from "@/lib/items/catalogue-read";
import { partnerCheck } from "@/lib/marketers";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);

function fail(error: { code?: string; message?: string } | null, what: string): ActionResult<never> {
  console.error(`[items-quote] ${what} failed`, { code: error?.code });
  const m = error?.message ?? "";
  if (error?.code === "42501") return { ok: false, error: /accepted quote/.test(m) ? "quoteLocked" : "noAccess" };
  if (error?.code === "22023" && /client accepted this quote/.test(m)) return { ok: false, error: "quoteClientAccepted" };
  if (error?.code === "22023" && /commission changed/.test(m)) return { ok: false, error: "rewardChanged" };
  if (error?.code === "22023" && /marketer inactive/.test(m)) return { ok: false, error: "partnerInactive" };
  if (error?.code === "22023" && /invalid order terms/.test(m)) return { ok: false, error: "invalid" };
  if (error?.code === "23505" && /subcontractor name taken/.test(m)) return { ok: false, error: "subNameTaken" };
  if (error?.code === "23505" && /subcontractor number taken/.test(m)) return { ok: false, error: "subNumberTaken" };
  if (error?.code === "22023" && /invalid payment terms/.test(m)) return { ok: false, error: "subTermsInvalid" };
  if (error?.code === "22023" && /agreement already/.test(m)) return { ok: false, error: "subAgreementExists" };
  if (error?.code === "22023" && /subcontractor inactive/.test(m)) return { ok: false, error: "subInactive" };
  if (error?.code === "22023" && /quote is issued|declined or cancelled/.test(m)) return { ok: false, error: "quoteLocked" };
  return { ok: false, error: "error" };
}

export async function saveItemsQuoteVersion(input: unknown): Promise<ActionResult<{ number: string; status: string }>> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = itemsSaveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: survey }, service, { data: settings }, partners] = await Promise.all([
    supabase.from("surveys").select("id, client_id").eq("organization_id", orgId).eq("id", v.survey_id).maybeSingle(),
    loadItemsService(supabase, orgId, { id: v.selection.serviceId }),
    supabase.from("pricing_settings").select("min_margin_percent, vat_percent").eq("organization_id", orgId).maybeSingle(),
    v.marketer_id ? loadMarketerChoices(supabase, orgId) : Promise.resolve([]),
  ]);
  if (!survey || !service) return { ok: false, error: "invalid" };
  const partner = v.marketer_id ? partners.find((m) => m.id === v.marketer_id) : null;
  const refused = partnerCheck(partner, !!v.marketer_id, v.commission_percent);
  if (refused) return { ok: false, error: refused };
  const commissionPercent = partner?.commission_percent ?? 0;

  // lines from the catalogue keep their saved item only when it is this service's
  const items = await loadServiceItems(supabase, service.id);
  const known = new Set(items.map((i) => i.id));
  const sel: ItemsSelection = { ...v.selection, lines: v.selection.lines.map((l) => ({ ...l, itemId: l.itemId && known.has(l.itemId) ? l.itemId : null })) };

  // the quote's subcontractor: whose VAT is our cost depends on him, and the database opens his agreement
  // from him. Nothing is written here: the version, a new subcontractor from his quote and his terms
  // are saved together by save_items_quote (one transaction). «None» isn't a choice while the quote or
  // its service has one (an items quote without one can't go out); a stopped one is never taken.
  const [{ data: current }, { data: currentTerms }] = v.quote_id
    ? await Promise.all([
        supabase.from("quotes").select("subcontractor_id").eq("id", v.quote_id).eq("organization_id", orgId).maybeSingle(),
        supabase.from("quote_sub_terms").select("terms").eq("quote_id", v.quote_id).maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const subs = await loadItemsSubs(orgId, service.id);
  const active = (id: string | null | undefined) => (id ? subs.choices.find((c) => c.id === id) ?? null : null);
  const fresh = v.subcontractor && "new" in v.subcontractor ? cleanSubDetails({ supplier_name: v.subcontractor.new.name, supplier_vat: v.subcontractor.new.vat ?? "", supplier_cr: v.subcontractor.new.cr ?? "" }, { vat: session.organization.vat_number ?? null, cr: session.organization.cr_number ?? null }) : null;
  if (v.subcontractor && "new" in v.subcontractor && !fresh?.name) return { ok: false, error: "invalid" };
  if (v.subcontractor && "id" in v.subcontractor && !active(v.subcontractor.id)) return { ok: false, error: "subInactive" };
  const sub = v.subcontractor && "id" in v.subcontractor ? active(v.subcontractor.id) : fresh ? null : active(current?.subcontractor_id) ?? active(service.subcontractor?.id);
  const subId = sub?.id ?? null;
  // his terms: as sent, else what the quote kept for the same subcontractor
  const terms = (v.sub_terms !== undefined ? v.sub_terms : current?.subcontractor_id && current.subcontractor_id === subId ? currentTerms?.terms ?? null : null) as SubTerm[] | null;
  if (terms) {
    if (!subId && !fresh) return { ok: false, error: "invalid" };
    const stages = await loadItemsStages(supabase, service.id, orderMode(sel.order) === "supply");
    if (subTermsProblems(terms, stages).length) return { ok: false, error: "subTermsInvalid" };
  }
  const vatPercent = effectiveVatPercent(session.organization.vat_number, n(settings?.vat_percent ?? 15));
  const rates = itemsVatRates(session.organization.vat_number, fresh ? !!fresh.vat : !!sub?.vat, n(settings?.vat_percent ?? 15));
  const outcome = priceItems(sel, { discountPercent: v.discount_percent, vatPercent, commissionPercent, ...rates });
  if (outcome.problems.length) return { ok: false, error: "invalid" };
  const view = itemsClientView(sel, outcome, { name: service.name, nameEn: service.nameEn });
  const approvals = itemsApprovals(outcome, n(settings?.min_margin_percent ?? 20));

  let quoteId = v.quote_id;
  let number: string;
  if (quoteId) {
    const { data: existing } = await supabase.from("quotes").select("id, number, service, service_id, survey_id, status, client_decision, client_version, current_version").eq("id", quoteId).eq("organization_id", orgId).maybeSingle();
    if (!existing || existing.service !== "items" || existing.service_id !== service.id || existing.survey_id !== v.survey_id) return { ok: false, error: "invalid" };
    if (existing.status === "accepted") return { ok: false, error: "quoteLocked" };
    if (existing.client_decision === "accepted" && !(await acceptedBeforeVat(supabase, session.organization.vat_since, existing))) return { ok: false, error: "quoteClientAccepted" };
    number = existing.number;
  } else {
    number = "";
  }

  // a new quote opens with its first version in one transaction: a refusal keeps no empty quote and
  // uses up no number (owner, Dec 2026)
  const payload = {
      version: {
        selection: sel as unknown as Json, quantities: {}, client_view: view as unknown as Json,
        pricing_method: "lump", estimated: false, discount: view.discount, subtotal: view.subtotal,
        vat_percent: view.vatPercent, vat: view.vat, total: view.total, notes: v.notes, problems: 0,
      },
      costs: {
        cost: outcome.cost, cost_with_contingency: outcome.costWithContingency, margin_percent: outcome.marginPercent,
        // `cost` + `group` as every quote's cost lines (expected profit, losing-money alerts read them)
        lines: outcome.lines.map((l) => ({ key: `item_${l.name}`, group: "subcontract", cost: l.costTotal, name: l.name, model: l.model, brand: l.brand, unit: l.unit, qty: l.qty, costNet: l.cost, unitCost: l.unitCost, costTotal: l.costTotal, price: l.price, total: l.total, manual: l.manual, computed: l.computed, marginPercent: l.marginPercent })) as unknown as Json,
        purchase_list: [] as Json,
        marketer_id: partner?.id ?? null, commission_percent: commissionPercent,
      },
  } as Json;
  const { data: saved, error: e1 } = await createAdminClient().rpc("save_items_quote", {
    p_user: session.userId,
    p_quote: quoteId ?? null,
    p_new: quoteId ? null : ({ organization_id: orgId, survey_id: v.survey_id, service: "items", service_id: service.id } as Json),
    p_payload: payload,
    p_sub: (fresh ? { new: fresh } : subId ? { id: subId } : null) as Json,
    p_terms: (fresh || subId ? terms : null) as unknown as Json,
  });
  const version = saved?.[0];
  if (e1 || !version) return fail(e1, "version");
  quoteId = version.quote_id;
  number = version.quote_number;

  // the owner's own are stored approved by the database (owner, Dec 2026)
  let waiting = false;
  for (const kind of approvals) {
    const { data: a, error } = await supabase.from("approvals").insert({
      organization_id: orgId, kind, entity: "quote", entity_id: quoteId,
      details: { version: version.version, number, margin: outcome.marginPercent, minMargin: n(settings?.min_margin_percent ?? 20), discount: view.discount, discountPercent: view.discountPercent, ...(kind === "quote_margin" ? { lines: manualBelowMin(outcome, n(settings?.min_margin_percent ?? 20)) } : {}) } as Json,
    }).select("status").single();
    if (error) return fail(error, "approval");
    if (a.status === "pending") waiting = true;
  }
  await supabase.from("quotes").update({ status: waiting ? "pending_approval" : "draft" }).eq("id", quoteId);

  // new lines join the service's items (the owner's catalogue), never changing a saved one
  if (remembersCosts(sel.order, v.remember) && can(session, "catalogue.manage")) {
    // each with whose quote its cost came from and the day (owner: «آخر سعر مقروء مع اسم المقاول») —
    // through apply_service_items, the only writer of those stamps
    const rows = newCatalogueItems(sel.lines, items).map((r) => ({ ...r, ...(version.subcontractor_id ? { cost_from: version.subcontractor_id } : {}) }));
    if (rows.length) {
      const { error } = await supabase.rpc("apply_service_items", { p_service: service.id, p_seen: items.length, p_ops: rows as unknown as Json });
      if (error) console.error("[items-quote] remember items failed", { code: error.code });
    }
  }
  revalidatePath("/quotations", "layout");
  revalidatePath("/clients", "layout");
  // a subcontractor matched / added from his quote (save_items_quote)
  revalidatePath("/projects/subcontractors", "layout");
  return { ok: true, data: { number, status: waiting ? "pending_approval" : "draft" } };
}

export type ItemsQuoteRead = ItemsQuoteDraft & {
  matches: (string | null)[];
  /** who issued it (never our own numbers) and whether he is on file (VAT number → unified number → name) */
  issuer: { name: string | null; vat: string | null; cr: string | null; id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | "crTaken" | "nameTwice" | null };
  /** his printed payment terms on the order's stages (null: none printed, or unclear) */
  terms: SubTerm[] | null;
  termsUnclear: boolean;
};

/** Read the subcontractor's quote (PDF / photo) → lines with his price as our cost — a draft to review. */
export async function readItemsQuoteAi(fd: FormData): Promise<ActionResult<ItemsQuoteRead>> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const serviceId = z.uuid().safeParse(fd.get("service_id"));
  if (!serviceId.success) return { ok: false, error: "invalid" };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > 5 * 1024 * 1024) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const at = (sig: number[], o = 0) => sig.every((x, i) => bytes[o + i] === x);
  const type = at([0x25, 0x50, 0x44, 0x46]) ? "application/pdf"
    : at([0xff, 0xd8, 0xff]) ? "image/jpeg"
    : at([0x89, 0x50, 0x4e, 0x47]) ? "image/png"
    : at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8) ? "image/webp"
    : null;
  if (!type) return { ok: false, error: "fileType" };
  const supabase = await createClient();
  const orgId = session.organization.id;
  const service = await loadItemsService(supabase, orgId, { id: serviceId.data });
  if (!service) return { ok: false, error: "invalid" };
  const limit = await rateLimit(`ai:items-quote:${session.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "aiFailed" };
  const r = await readItemsQuote(bytes, type);
  if (!r.ok) return { ok: false, error: r.error };
  const { data: settings } = await supabase.from("pricing_settings").select("vat_percent").eq("organization_id", orgId).maybeSingle();
  const vat = n(settings?.vat_percent ?? 15);
  // costs before VAT; `chargesVat` lets the editor add his VAT back as our cost when we can't claim it
  const draft = cleanItemsQuote(r.read, vat);
  if (!draft) return { ok: false, error: "notAQuote" };
  const [items, subs, stages] = await Promise.all([loadServiceItems(supabase, service.id), loadItemsSubs(orgId, service.id), loadItemsStages(supabase, service.id, fd.get("supply") === "1")]);
  const details = cleanSubDetails({ supplier_name: draft.supplierName ?? "", supplier_vat: draft.supplierVat, supplier_cr: draft.supplierCr }, { vat: session.organization.vat_number ?? null, cr: session.organization.cr_number ?? null });
  const found = matchSubcontractor(details, subs.onFile);
  const read = termsFromRead(draft.paymentTerms, stages);
  return { ok: true, data: { ...draft, matches: matchItems(draft.lines, items), issuer: { ...details, ...found }, terms: read.terms, termsUnclear: read.unclear } };
}

const linkSchema = z
  .object({
    quote_id: z.uuid(),
    subcontractor: z.union([
      z.object({ id: z.uuid() }).strict(),
      z.object({ new: z.object({ name: z.string().trim().min(2).max(160), vat: z.string().regex(/^3\d{13}3$/).nullable(), cr: z.string().regex(/^\d{10}$/).nullable() }).strict() }).strict(),
    ]),
    sub_terms: z.array(subTermSchema).min(1).max(12).nullable(),
  })
  .strict();

/**
 * An order accepted before its subcontractor was linked (owner, Dec 2026 — Q-2026-005): linking him
 * now opens his agreement with its schedule (`set_quote_subcontractor` → `open_items_agreement`);
 * what already fell due (the advance, stages the client received) is due at once.
 */
export async function linkOrderSubcontractor(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "quotes.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: q } = await supabase.from("quotes").select("id, number, service, service_id, status, current_version").eq("id", v.quote_id).eq("organization_id", orgId).maybeSingle();
  if (!q || q.service !== "items" || !q.service_id) return { ok: false, error: "invalid" };
  // an accepted order the user can see (contracts' RLS: his project scope) before its stages are read by the
  // server — or an offer out and not answered yet: his subcontractor is internal (owner, Dec 2026)
  const { data: own } = await supabase.from("contracts").select("id, status").eq("quote_id", q.id).neq("status", "cancelled").maybeSingle();
  if (own ? own.status !== "accepted" : !["issued", "expired"].includes(q.status)) return { ok: false, error: "noAccess" };
  if (v.sub_terms) {
    // the order's own stages (the database checks the same)
    const { data: cur } = await supabase.from("quote_versions").select("client_view").eq("quote_id", q.id).eq("version", q.current_version).maybeSingle();
    const supply = isItemsView(cur?.client_view) && orderMode(cur.client_view.order) === "supply";
    const stages = (await loadOrderStages(orgId, q.id)) ?? (await loadItemsStages(supabase, q.service_id, supply));
    if (subTermsProblems(v.sub_terms as SubTerm[], stages).length) return { ok: false, error: "subTermsInvalid" };
  }
  // matched or added, then linked, in one transaction: a refused link adds no subcontractor
  const { error } = await supabase.rpc("link_order_subcontractor", { p_quote: q.id, p_sub: v.subcontractor as unknown as Json, p_terms: (v.sub_terms ?? null) as unknown as Json });
  if (error) return fail(error, "link subcontractor");
  after(runBackground);
  revalidatePath(`/quotations/${q.number}`);
  revalidatePath("/projects", "layout");
  revalidatePath("/projects/subcontractors", "layout");
  return { ok: true };
}
