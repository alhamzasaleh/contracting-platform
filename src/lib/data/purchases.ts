import { subWorkCost, type SubWorkCostRow } from "@/lib/subcontractors";
import { getTranslations } from "next-intl/server";
import { projectLabel } from "@/lib/project-label";
import "server-only";
import type { SupplierComparison } from "@/lib/catalogue/price-analysis";
import { loadPackOffers, remainingComparison } from "@/lib/data/supplier-prices";
import { notFound } from "next/navigation";
import { aiConfigured } from "@/lib/ai/invoice";
import { can, type SessionContext } from "@/lib/auth/session";
import { projectRevenue } from "@/lib/finance";
import type { Line } from "@/lib/engine";
import { linesFromPurchaseList, markBought, projectBought, projectCostRows, purchaseCharge, stockBalances, type ListLine, type PurchaseCharge } from "@/lib/purchases";
import type { PurchaseItem } from "@/lib/quotes";
import type { InvoiceProductRef, InvoiceStockRef } from "@/lib/purchases/invoice-match";
import type { PurchaseStatus } from "@/lib/supabase/database.types";
import { rows } from "@/lib/data/query";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);

export type ProjectRef = { id: string; number: string; client: string; status: string; service?: string };
export type PurchaseListItem = {
  id: string; number: string; status: PurchaseStatus; supplier: string | null; invoice_number: string | null; invoice_date: string | null;
  project: ProjectRef | null; total: number; created_at: string;
  /** what it is charged to, as this viewer may see and open it (never "general stock" for a project purchase) */
  charge: PurchaseCharge;
  /** recorded but the supplier isn't paid yet (record_purchase_payment) */
  unpaid?: boolean;
  /** SU- of the linked supplier (filters the list by supplier) */
  supplierNumber?: string | null;
};
export type PurchaseLineView = { seq: number; kind: "material" | "expense"; item_id: string | null; description: string; colour: string | null; quantity: number; unit: string; unit_price: number; amount: number; plan_product_id?: string | null; plan_size?: number | null };
export type ItemRef = { id: string; name: string; unit: string; is_general: boolean; product_id?: string | null };
export type PurchaseDetail = PurchaseListItem & {
  supplier_id: string | null; supplier_vat: string | null; subtotal: number; vat: number; notes: string | null; ai_extracted: boolean; ai_flags: Record<string, unknown>;
  lines: PurchaseLineView[]; attachment_path: string | null; attachmentUrl: string | null; attachmentIsPdf: boolean;
  approval: { id: string; status: string; limit: number | null } | null;
  canManage: boolean; canDecide: boolean;
  /** the supplier was paid (finance records it; Qoyod gets the bill payment) */
  paid: { on: string; from: "bank" | "cash"; reference: string | null } | null;
  /** «مدفوعة الآن» while it waits for approval: recorded as paid by the database once approved */
  payOnRecord?: { on: string; from: "bank" | "cash" } | null;
  canPay: boolean;
  /** the supplier's page, when the purchase names a supplier and the viewer has catalogue.view */
  supplierHref?: string | null;
};
export type PurchaseForm = {
  purchase: PurchaseDetail | null;
  suppliers: { id: string; name: string; vat_number: string | null }[];
  items: ItemRef[];
  projects: ProjectRef[];
  aiEnabled: boolean;
  vatRegistered: boolean;
  /** finance.manage: «مدفوعة الآن» — the supplier's payment recorded with the purchase */
  canPayNow?: boolean;
  /** catalogue products a stock item can be linked to (calibration) — catalogue.view */
  products?: { id: string; label: string }[];
  /**
   * Each accepted project's quote purchase list, ready as lines (costs.view), keyed by contract id,
   * with what was already bought for that project (recorded or waiting purchases).
   */
  quoteLists?: Record<string, QuoteListLine[]>;
  /** purchase drafts per project (contract id → PO numbers): not subtracted from what's left, so the form warns */
  drafts?: Record<string, string[]>;
  /** each project's purchase list against today's supplier prices (costs.view), keyed by contract id */
  comparisons?: Record<string, SupplierComparison>;
  /** catalogue.view: supplier names in the comparison open their pages */
  supplierLinks?: boolean;
};
export type QuoteListLine = ListLine & { bought: number; remaining: number };

async function projectsMap(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, canSee: boolean) {
  if (!canSee) return new Map<string, ProjectRef>();
  // through the function: a field supervisor sees his accepted projects (never their value); quotes.view every status
  const { data: contracts } = await supabase.rpc("project_contracts", { p_org: orgId });
  return new Map((contracts ?? []).map((c) => [c.id, { id: c.id, number: c.number, client: projectLabel(c.client_name ?? "—", c.title), status: c.status, service: c.service }]));
}

/** Which project pages the viewer may open: the contract (quotes.view), else the project (projects.view). */
const projectLinks = (session: SessionContext) => ({ contracts: can(session, "quotes.view"), projects: can(session, "projects.view") });

/** The list (newest 500); «unpaid» and «project» filter in the database, so nothing older is cut off. */
export async function loadPurchases(session: SessionContext, filter: { unpaid?: boolean; project?: string | null; supplier?: string | null } = {}): Promise<PurchaseListItem[]> {
  return (await loadPurchaseList(session, filter)).rows;
}

/** The list + the filtered supplier's current name (from his record, also when he has no purchases here). */
export async function loadPurchaseList(
  session: SessionContext,
  filter: { unpaid?: boolean; project?: string | null; supplier?: string | null } = {},
): Promise<{ rows: PurchaseListItem[]; supplierName: string | null }> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const links = projectLinks(session);
  const contractId = filter.project
    ? ((await supabase.rpc("project_contracts", { p_org: orgId, p_number: filter.project })).data?.[0]?.id ?? "00000000-0000-0000-0000-000000000000")
    : null;
  const sup = filter.supplier ? (await supabase.from("suppliers").select("id, name").eq("organization_id", orgId).eq("number", filter.supplier).maybeSingle()).data : null;
  const supplierId = filter.supplier ? (sup?.id ?? "00000000-0000-0000-0000-000000000000") : null;
  let q = supabase.from("purchases").select("id, number, status, supplier_name, supplier_id, invoice_number, invoice_date, contract_id, total, created_at, paid_on").eq("organization_id", orgId);
  if (filter.unpaid) q = q.eq("status", "recorded").is("paid_on", null);
  if (contractId) q = q.eq("contract_id", contractId);
  if (supplierId) q = q.eq("supplier_id", supplierId);
  const [{ data }, projects, { data: sups }] = await Promise.all([
    q.order("created_at", { ascending: false }).limit(500),
    projectsMap(supabase, orgId, links.contracts || links.projects),
    supabase.from("suppliers").select("id, number").eq("organization_id", orgId),
  ]);
  const supNo = new Map((sups ?? []).map((x) => [x.id, x.number as string]));
  const rows = (data ?? []).map(({ paid_on, supplier_id, ...p }) => ({
    ...p, supplier: p.supplier_name, supplierNumber: supplier_id ? (supNo.get(supplier_id) ?? null) : null, total: n(p.total), unpaid: p.status === "recorded" && !paid_on,
    project: p.contract_id ? (projects.get(p.contract_id) ?? { id: p.contract_id, number: "—", client: "—", status: "" }) : null,
    charge: purchaseCharge(p.contract_id, projects, links),
  }));
  return { rows, supplierName: sup?.name ?? null };
}

async function detail(session: SessionContext, number: string): Promise<PurchaseDetail> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: p } = await supabase.from("purchases").select("*").eq("organization_id", orgId).eq("number", number).maybeSingle();
  if (!p) notFound();
  const links = projectLinks(session);
  const [{ data: lines }, { data: approval }, projects, signed, { data: sup }] = await Promise.all([
    supabase.from("purchase_lines").select("seq, kind, item_id, description, colour, quantity, unit, unit_price, amount, plan_product_id, plan_size").eq("purchase_id", p.id).order("seq"),
    supabase.from("approvals").select("id, status, details").eq("entity", "purchase").eq("entity_id", p.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    projectsMap(supabase, orgId, links.contracts || links.projects),
    p.attachment_path ? supabase.storage.from("purchase-docs").createSignedUrl(p.attachment_path, 300) : Promise.resolve({ data: null }),
    p.supplier_id ? supabase.from("suppliers").select("number").eq("id", p.supplier_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    id: p.id, number: p.number, status: p.status, supplier: p.supplier_name, supplier_id: p.supplier_id, supplier_vat: p.supplier_vat,
    supplierNumber: sup?.number ?? null,
    supplierHref: sup?.number && can(session, "catalogue.view") ? `/catalogue/suppliers/${encodeURIComponent(sup.number)}` : null,
    invoice_number: p.invoice_number, invoice_date: p.invoice_date, created_at: p.created_at, notes: p.notes,
    project: p.contract_id ? (projects.get(p.contract_id) ?? null) : null,
    charge: purchaseCharge(p.contract_id, projects, links),
    subtotal: n(p.subtotal), vat: n(p.vat), total: n(p.total), ai_extracted: p.ai_extracted, ai_flags: (p.ai_flags ?? {}) as Record<string, unknown>,
    lines: (lines ?? []).map((l) => ({ ...l, quantity: n(l.quantity), unit_price: n(l.unit_price), amount: n(l.amount) })),
    attachment_path: p.attachment_path,
    attachmentUrl: signed.data?.signedUrl ?? null,
    attachmentIsPdf: (p.attachment_path ?? "").endsWith(".pdf"),
    approval: approval ? { id: approval.id, status: approval.status, limit: (approval.details as { limit?: number } | null)?.limit ?? null } : null,
    canManage: can(session, "purchases.manage"),
    canDecide: can(session, "approvals.decide"),
    paid: p.paid_on ? { on: p.paid_on, from: (p.paid_from ?? "bank") as "bank" | "cash", reference: p.paid_reference ?? null } : null,
    payOnRecord: p.pay_now_on && !p.paid_on ? { on: p.pay_now_on, from: (p.pay_now_from ?? "bank") as "bank" | "cash" } : null,
    canPay: can(session, "finance.manage"),
  };
}

export const loadPurchase = detail;

/** Catalogue products as "brand — name" for the stock-item picker (catalogue.view; empty otherwise). */
export async function loadProductOptions(session: SessionContext): Promise<{ id: string; label: string }[]> {
  if (!can(session, "catalogue.view")) return [];
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: products }, { data: brands }] = await Promise.all([
    supabase.from("products").select("id, name, brand_id, trade_name, gauge_mm, width_mm, thickness_mm").eq("organization_id", orgId).eq("is_active", true).order("name").limit(2000),
    supabase.from("brands").select("id, name").eq("organization_id", orgId),
  ]);
  const t = await getTranslations("catalogue");
  const n = (x: unknown) => String(Number(x));
  // one material holds several options (0.4 / 0.5 mm…): each named by its own
  const option = (p: { gauge_mm?: unknown; width_mm?: unknown; thickness_mm?: unknown }) =>
    [
      p.thickness_mm != null ? t("specThickness", { n: n(p.thickness_mm) }) : null,
      p.gauge_mm != null ? t("specGauge", { n: n(p.gauge_mm) }) : null,
      p.width_mm != null ? t("specWidth", { n: n(p.width_mm) }) : null,
    ].filter(Boolean).map((x) => ` · ${x}`).join("");
  const brand = new Map((brands ?? []).map((b) => [b.id, b.name]));
  return (products ?? [])
    // «الجزيرة — بروفايل «NEWTEX»»: the maker's own name, as on the invoice
    .map((p) => ({ id: p.id, label: `${p.brand_id && brand.get(p.brand_id) ? `${brand.get(p.brand_id)} — ${p.name}` : p.name}${p.trade_name ? ` «${p.trade_name}»` : ""}${option(p)}` }))
    .sort((a, b) => a.label.localeCompare(b.label, "ar"));
}

type Supa = Awaited<ReturnType<typeof createClient>>;

/**
 * What the AI reading an invoice may suggest (owner, Nov 2026): the stock items the form offers and,
 * with catalogue.view (the form's product picker), the active catalogue products — names, units,
 * pack sizes and specs only, never a price.
 */
const num = (v: unknown) => (v == null ? null : Number(v));

export async function loadInvoiceRefs(supabase: Supa, orgId: string, withProducts: boolean): Promise<{ items: InvoiceStockRef[]; products: InvoiceProductRef[] }> {
  const [items, products, groups, brands, packs] = await Promise.all([
    loadStockItems(supabase, orgId),
    withProducts ? rows(supabase.from("products").select("id, name, brand_id, equivalence_group_id, purchase_unit, trade_name, gauge_mm, width_mm, thickness_mm").eq("organization_id", orgId).eq("is_active", true).order("name").limit(2000)) : Promise.resolve([]),
    withProducts ? rows(supabase.from("equivalence_groups").select("id, name, purchase_unit, board_type").eq("organization_id", orgId)) : Promise.resolve([]),
    withProducts ? rows(supabase.from("brands").select("id, name").eq("organization_id", orgId)) : Promise.resolve([]),
    withProducts ? rows(supabase.from("product_packs").select("product_id, size").eq("organization_id", orgId)) : Promise.resolve([]),
  ]);
  const group = new Map(groups.map((g) => [g.id, g]));
  const brand = new Map(brands.map((b) => [b.id, b.name]));
  const sizes = new Map<string, number[]>();
  for (const k of packs) sizes.set(k.product_id, [...(sizes.get(k.product_id) ?? []), Number(k.size)]);
  return {
    items: items.slice(0, 1500).map((i) => ({ id: i.id, name: i.name, unit: i.unit, product_id: i.product_id })),
    products: products.map((p) => {
      const g = p.equivalence_group_id ? group.get(p.equivalence_group_id) : undefined;
      return {
        id: p.id, groupId: p.equivalence_group_id ?? null, line: g?.name || p.name, brand: p.brand_id ? (brand.get(p.brand_id) ?? null) : null, tradeName: p.trade_name ?? null,
        unit: g?.purchase_unit ?? p.purchase_unit ?? null, packs: (sizes.get(p.id) ?? []).sort((a, b) => b - a),
        // the option is the row's (owner, Dec 2026), the board type the material's
        specs: { thickness_mm: num(p.thickness_mm), gauge_mm: num(p.gauge_mm), width_mm: num(p.width_mm), board_type: g?.board_type ?? null },
      };
    }),
  };
}

/** Stock items as every "bought" comparison sees them (same order everywhere: the first match wins). */
export async function loadStockItems(supabase: Supa, orgId: string): Promise<(ItemRef & { product_id: string | null })[]> {
  const items = await rows(supabase.from("inventory_items").select("id, name, unit, is_general, product_id").eq("organization_id", orgId).order("name").order("id"));
  return items.map((i) => ({ ...i, product_id: i.product_id ?? null }));
}

type HeldLine = { colour: string | null; plan_product_id: string | null; plan_size: number | null };
type HeldMove = { item_id: string; contract_id: string | null; quantity: number; purchase_lines: HeldLine | HeldLine[] | null };
type HeldPending = { item_id: string | null; colour: string | null; unit: string; quantity: number; plan_product_id: string | null; plan_size: number | null; purchases: { contract_id: string | null } | { contract_id: string | null }[] };
export type ProjectHoldings = { moves: HeldMove[]; pending: HeldPending[] };

/** What the projects hold: their stock movements and the material lines of purchases waiting for approval. */
export async function loadProjectHoldings(supabase: Supa, orgId: string, projectIds: string[]): Promise<ProjectHoldings> {
  if (!projectIds.length) return { moves: [], pending: [] };
  const [moves, pending] = await Promise.all([
    rows(supabase.from("inventory_movements").select("item_id, contract_id, quantity, purchase_lines(colour, plan_product_id, plan_size)").eq("organization_id", orgId).in("contract_id", projectIds).limit(20000)),
    rows(supabase.from("purchase_lines").select("item_id, colour, unit, quantity, plan_product_id, plan_size, purchases!inner(contract_id, status)").eq("organization_id", orgId).eq("kind", "material").in("purchases.contract_id", projectIds).eq("purchases.status", "pending_approval").limit(20000)),
  ]);
  return { moves: moves as unknown as HeldMove[], pending: pending as unknown as HeldPending[] };
}

/** One project's "already bought" rows (projectBought) — the purchase form and the bill of quantities share it. */
export function projectBoughtRows(held: ProjectHoldings, contractId: string, items: { id: string; unit: string; product_id: string | null }[]) {
  const first = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
  const moves = held.moves
    .filter((m) => m.contract_id === contractId)
    // a movement from a purchase line carries its colour; issues / returns / transfers carry none (null)
    .map((m) => { const pl = first(m.purchase_lines); return { item_id: m.item_id, quantity: n(m.quantity), colour: pl ? (pl.colour ?? "") : null, plan_product_id: pl?.plan_product_id ?? null, plan_size: pl?.plan_size == null ? null : n(pl.plan_size) }; });
  const pending = held.pending
    .filter((b) => first(b.purchases)?.contract_id === contractId)
    .map((b) => ({ item_id: b.item_id, colour: b.colour, unit: b.unit, quantity: n(b.quantity), plan_product_id: b.plan_product_id ?? null, plan_size: b.plan_size == null ? null : n(b.plan_size) }));
  return projectBought(moves, pending, items);
}

export async function loadPurchaseForm(session: SessionContext, number?: string, projectNumber?: string): Promise<PurchaseForm> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  // G2: every accepted project's quote purchase list → suggested lines (costs.view: it carries quoted costs),
  // so picking the project inside the form offers it too; the project from the link comes first.
  // Its queries start together with the rest of the form (chained where one needs another's answer).
  type Con = { id: string; number: string; quote_id: string; quote_version: number };
  const withLists = can(session, "costs.view") && can(session, "quotes.view");
  const listsP = withLists
    ? (async () => {
        const [accepted, one] = await Promise.all([
          rows(supabase.from("contracts").select("id, number, quote_id, quote_version").eq("organization_id", orgId).eq("status", "accepted").order("created_at", { ascending: false }).limit(200)),
          projectNumber
            ? supabase.from("contracts").select("id, number, quote_id, quote_version").eq("organization_id", orgId).eq("status", "accepted").eq("number", projectNumber).maybeSingle().then((r) => r.data)
            : Promise.resolve(null),
        ]);
        const cons: Con[] = accepted;
        if (one && !cons.some((c) => c.number === one.number)) cons.push(one);
        const projectIds = cons.map((c) => c.id);
        // "already bought" = what the project holds now (its stock movements: recorded purchases,
        // issues / transfers in, minus returns — the same movements as its cost) + waiting purchases
        const [{ vid, costs, offers }, held] = await Promise.all([
          (async () => {
            const versions = cons.length ? await rows(supabase.from("quote_versions").select("id, quote_id, version").in("quote_id", [...new Set(cons.map((c) => c.quote_id))])) : [];
            const vid = new Map(versions.map((v) => [`${v.quote_id}|${v.version}`, v.id]));
            const ids = cons.map((c) => vid.get(`${c.quote_id}|${c.quote_version}`)).filter(Boolean) as string[];
            const costs = ids.length ? await rows(supabase.from("quote_version_costs").select("quote_version_id, purchase_list").in("quote_version_id", ids)) : [];
            // supplier comparison only on the form (a new purchase): a purchase's own page doesn't show it
            const productIds = number
              ? []
              : [...new Set(costs.flatMap((c) => ((c.purchase_list ?? []) as unknown as PurchaseItem[]).map((it) => it.productId).filter((x): x is string => !!x)))];
            const offers = productIds.length ? await loadPackOffers(supabase, orgId, productIds) : {};
            return { vid, costs, offers };
          })(),
          loadProjectHoldings(supabase, orgId, projectIds),
        ]);
        return { cons, vid, costs, held, offers };
      })()
    : Promise.resolve(null);
  // without costs.view: the linked project's list as quantities only (no price), as the bill of quantities shows it
  const qtyListP =
    !withLists && (can(session, "quotes.view") || can(session, "projects.quantities")) && projectNumber
      ? (async () => {
          // the field supervisor too (projects.quantities): the agreed list's quantities, never a price
          const c = (await supabase.rpc("project_contracts", { p_org: orgId, p_number: projectNumber })).data?.[0];
          if (!c || c.status !== "accepted") return null;
          const [{ data, error }, held] = await Promise.all([supabase.rpc("project_quantities", { p_contract: c.id }), loadProjectHoldings(supabase, orgId, [c.id])]);
          if (error || !data) return null;
          const listItems = ((data.items ?? []) as PurchaseItem[]).map((it) => ({ ...it, cost: 0 }));
          return { id: c.id, listItems, held };
        })()
      : Promise.resolve(null);
  const draftsP = rows(supabase.from("purchases").select("number, contract_id").eq("organization_id", orgId).eq("status", "draft").not("contract_id", "is", null).limit(500));
  const [purchase, { data: suppliers }, items, projects, products, lists, qtyList, draftRows] = await Promise.all([
    number ? detail(session, number) : Promise.resolve(null),
    supabase.from("suppliers").select("id, name, vat_number").eq("organization_id", orgId).eq("is_active", true).order("name"),
    loadStockItems(supabase, orgId),
    projectsMap(supabase, orgId, can(session, "quotes.view") || can(session, "projects.view")),
    loadProductOptions(session),
    listsP,
    qtyListP,
    draftsP,
  ]);
  const quoteLists: Record<string, QuoteListLine[]> = {};
  if (lists) {
    const { cons, vid, costs, held } = lists;
    const listOf = new Map((costs ?? []).map((c) => [c.quote_version_id, (c.purchase_list ?? []) as unknown as PurchaseItem[]]));
    for (const c of cons) {
      const list = listOf.get(vid.get(`${c.quote_id}|${c.quote_version}`) ?? "") ?? [];
      if (!list.length) continue;
      quoteLists[c.id] = markBought(linesFromPurchaseList(list, items), projectBoughtRows(held, c.id, items));
    }
  }
  // what each project still has to buy (the form's ready lines) against today's supplier prices
  const comparisons: Record<string, SupplierComparison> = {};
  if (lists && !number) {
    for (const [cid, lines] of Object.entries(quoteLists)) {
      const r = remainingComparison(lines, lists.offers, !!session.organization.vat_number);
      if (r) comparisons[cid] = r;
    }
  }
  if (qtyList?.listItems.length) quoteLists[qtyList.id] = markBought(linesFromPurchaseList(qtyList.listItems, items), projectBoughtRows(qtyList.held, qtyList.id, items));
  const drafts: Record<string, string[]> = {};
  for (const d of draftRows as { number: string; contract_id: string }[]) (drafts[d.contract_id] ??= []).push(d.number);
  return {
    drafts,
    comparisons,
    supplierLinks: can(session, "catalogue.view"),
    quoteLists,
    products,
    purchase,
    suppliers: suppliers ?? [],
    items,
    projects: [...projects.values()].filter((p) => p.status !== "cancelled"),
    aiEnabled: aiConfigured(),
    vatRegistered: Boolean(session.organization.vat_number),
    canPayNow: can(session, "finance.manage"),
  };
}

export type InventoryData = {
  items: ItemRef[];
  projects: ProjectRef[];
  balances: { item_id: string; contract_id: string | null; quantity: number; value: number }[];
  /** costs.view: stock value is shown (Saleh, Dec 2026: the field supervisor sees quantities only) */
  showValue: boolean;
  canManage: boolean;
  /** catalogue products a stock item can be linked to (calibration) */
  products?: { id: string; label: string }[];
};

export async function loadInventory(session: SessionContext): Promise<InventoryData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const seeValue = can(session, "costs.view");
  const [{ data: items }, { data: moves }, projects, products] = await Promise.all([
    supabase.from("inventory_items").select("id, name, unit, is_general, product_id").eq("organization_id", orgId).order("name"),
    seeValue
      ? supabase.rpc("inventory_move_costs", { p_org: orgId }).select("item_id, contract_id, quantity, unit_cost").limit(20000)
      : supabase.from("inventory_movements").select("item_id, contract_id, quantity").eq("organization_id", orgId).limit(20000),
    projectsMap(supabase, orgId, can(session, "quotes.view") || can(session, "projects.view")),
    can(session, "purchases.manage") ? loadProductOptions(session) : Promise.resolve([]),
  ]);
  return {
    items: items ?? [],
    projects: [...projects.values()],
    balances: stockBalances((moves ?? []).map((m) => ({ ...m, quantity: n(m.quantity), unit_cost: seeValue ? n((m as { unit_cost?: unknown }).unit_cost) : 0 }))),
    showValue: seeValue,
    canManage: can(session, "purchases.manage"),
    products,
  };
}

export type ProjectCost = ProjectRef & {
  /** the final stage confirmed (loaded with the revenue): before it the profit line says «الفرق حتى الآن» */
  handedOver?: boolean;
  estimated: number | null; materials: number; expenses: number; subcontractors: number; petty: number; pending: number;
  /** materials + expenses + petty cash — what the material estimate is compared with (overrun alerts too) */
  materialsActual: number;
  /** full actual cost: materialsActual + subcontractors earned + in-house labour (when shown) — the same figure as profit uses */
  actual: number;
  /** in-house labour: scheduled work days (up to today) × the team's loaded cost per day — totals only, costs.view + hr.view (null without them) */
  labour?: number | null;
  /** maintenance covered by the warranty (the company pays; repairs charged to the client are not our cost) */
  maintenance?: number;
  /** success partners' rewards paid on this project (a cost once paid) */
  commission?: number;
  /** purchase VAT recovered in closed quarters that had been carried as this project's cost (taken off) */
  vatRecovered?: number;
  /** a repair's cost taken off the subcontractor who declined it, approved (piece 4هـ-2): lowers the subcontractors' cost */
  backcharged?: number;
  /** accepted contracts only, finance.view: revenue before VAT (the same rule as /reports) — the card's actual profit */
  revenue?: number | null;
};

/**
 * §3.10 estimated vs actual per project: quote material cost vs recorded purchases + transfers.
 * `only` = one contract id (the project page): every query is filtered to it in the database —
 * each project's figures are computed on their own, so the result for it is the same.
 */
export async function loadProjectCosts(session: SessionContext, only?: string, opts: { revenue?: boolean } = {}): Promise<ProjectCost[]> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const seeCosts = can(session, "costs.view");
  // Promise.resolve: a query builder runs again on every .then(); a real promise runs it once and can be shared
  let contractsQ = supabase.from("contracts").select("id, number, client_id, status, quote_id, quote_version, total, title").eq("organization_id", orgId).neq("status", "cancelled");
  // stock cost is costs.view only (Saleh, Dec 2026): read through the function
  let movesQ = supabase.rpc("inventory_move_costs", { p_org: orgId }).select("contract_id, quantity, unit_cost").not("contract_id", "is", null);
  let purchasesQ = supabase.from("purchases").select("id, number, contract_id, status, total, subtotal, vat, supplier_vat, invoice_date, recorded_at, vat_in_cost").eq("organization_id", orgId).not("contract_id", "is", null);
  let agreementsQ = supabase.from("subcontractor_agreements").select("id, contract_id").eq("organization_id", orgId);
  let pettyQ = supabase.from("petty_cash_entries").select("contract_id, amount").eq("organization_id", orgId).eq("kind", "expense").not("contract_id", "is", null);
  // repair cost is costs.view only (column not selectable by users) — read through the function
  let repairsQ = supabase.rpc("maintenance_costs", { p_org: orgId }).eq("covered", true).gt("cost", 0);
  // expense lines of recorded project purchases (filtered in the database through the purchase)
  let expenseQ = supabase.from("purchase_lines").select("purchase_id, amount, purchases!inner(contract_id, status)").eq("organization_id", orgId).eq("kind", "expense").eq("purchases.status", "recorded").not("purchases.contract_id", "is", null);
  let rewardsQ = supabase.from("commission_payments").select("contract_id, amount").eq("organization_id", orgId);
  // approved repair deductions (piece 4هـ-2): only where his work is read (purchases.view + costs.view), so a
  // viewer never sees the deduction without the work it comes off (bug-hunter)
  let backchargesQ = seeCosts && can(session, "purchases.view") ? supabase.from("subcontractor_backcharges").select("contract_id, amount").eq("organization_id", orgId).eq("status", "approved") : null;
  let adCostsQ = supabase.from("addendum_costs").select("contract_id, material_cost, addenda!inner(status)").eq("organization_id", orgId).eq("addenda.status", "accepted");
  if (only) {
    contractsQ = contractsQ.eq("id", only);
    movesQ = movesQ.eq("contract_id", only);
    purchasesQ = purchasesQ.eq("contract_id", only);
    agreementsQ = agreementsQ.eq("contract_id", only);
    pettyQ = pettyQ.eq("contract_id", only);
    repairsQ = repairsQ.eq("contract_id", only);
    expenseQ = expenseQ.eq("purchases.contract_id", only);
    adCostsQ = adCostsQ.eq("contract_id", only);
    rewardsQ = rewardsQ.eq("contract_id", only);
    backchargesQ = backchargesQ?.eq("contract_id", only) ?? null;
  }
  const contractsP = Promise.resolve(contractsQ.order("created_at", { ascending: false }));
  const agreementsP = Promise.resolve(agreementsQ);
  const [{ data: contracts }, { data: clients }, { data: moves }, { data: purchases }, { data: subWork }, { data: subAgreements }, { data: petty }, { data: repairs }, { data: labourRows }, { data: expenseLines }, estimates, { data: rewards }, { data: vatRows, error: vatErr }, { data: backcharges, error: bcErr }] = await Promise.all([
    contractsP,
    supabase.from("clients").select("id, name").eq("organization_id", orgId),
    movesQ.limit(20000),
    purchasesQ.limit(20000),
    only
      ? agreementsP.then(async ({ data }) => {
          const ids = (data ?? []).map((g) => g.id);
          return ids.length ? supabase.from("subcontractor_work").select("agreement_id, amount, net, vat, work_date").in("agreement_id", ids).limit(20000) : { data: [] as SubWorkCostRow[] };
        })
      : supabase.from("subcontractor_work").select("agreement_id, amount, net, vat, work_date").eq("organization_id", orgId).limit(20000),
    agreementsP,
    pettyQ.limit(20000),
    repairsQ.limit(20000),
    // in-house labour from the schedule (database function: totals only, but built from salaries → hr.view too)
    seeCosts && can(session, "hr.view") ? supabase.rpc("project_labour_costs", { p_org: orgId }) : Promise.resolve({ data: null }),
    expenseQ,
    // estimated material cost from each contract's quote version (costs.view only, enforced by RLS)
    seeCosts
      ? contractsP.then(async ({ data: list }) => {
          if (!list?.length) return new Map<string, number>();
          const [{ data: versions }, { data: adCosts }] = await Promise.all([
            supabase.from("quote_versions").select("id, quote_id, version").in("quote_id", list.map((c) => c.quote_id)),
            // + accepted additional works' estimated materials (addendum_costs, costs.view)
            adCostsQ,
          ]);
          const vid = new Map((versions ?? []).map((v) => [`${v.quote_id}|${v.version}`, v.id]));
          const ids = list.map((c) => vid.get(`${c.quote_id}|${c.quote_version}`)).filter(Boolean) as string[];
          const { data: costs } = ids.length ? await supabase.from("quote_version_costs").select("quote_version_id, lines").in("quote_version_id", ids) : { data: [] };
          const byVersion = new Map((costs ?? []).map((c) => [c.quote_version_id, (c.lines as unknown as Line[]).filter((l) => l.group === "material").reduce((s, l) => s + l.cost, 0)]));
          const extra = new Map<string, number>();
          for (const a of (adCosts ?? []) as { contract_id: string; material_cost: number }[]) extra.set(a.contract_id, (extra.get(a.contract_id) ?? 0) + n(a.material_cost));
          return new Map(list.map((c) => [c.id, (byVersion.get(vid.get(`${c.quote_id}|${c.quote_version}`) ?? "") ?? 0) + (extra.get(c.id) ?? 0)]).filter(([, v]) => (v as number) > 0) as [string, number][]);
        })
      : Promise.resolve(new Map<string, number>()),
    // success partners' rewards paid (RLS: costs.view / finance.view / marketers.manage)
    rewardsQ.limit(20000),
    // quarters closed as «حصّلتها»: the recovered VAT that had been carried as each project's cost — computed by
    // the database (the same rule as the profit alerts: material moved out of a project takes its share with it)
    supabase.rpc("project_vat_recovered", { p_org: orgId }),
    // approved repair deductions (piece 4هـ-2) — the same rule as project_actuals
    backchargesQ ? backchargesQ.limit(20000) : Promise.resolve({ data: [] as { contract_id: string; amount: number }[], error: null }),
  ]);
  if (vatErr) throw vatErr;
  if (bcErr) throw bcErr;
  // the VAT and additional works come from the quote version / addenda (quotes.view): without them the
  // value would include VAT — no profit line rather than a wrong one
  const revenue = opts.revenue && can(session, "finance.view") && can(session, "quotes.view") ? await loadRevenue(supabase, orgId, contractsP) : null;
  // handed over = the final stage confirmed by the client: before it the costs are still coming in (ProfitLine running)
  const handed = revenue
    ? await contractsP.then(async ({ data: list }) => {
        if (!list?.length) return new Set<string>();
        const { data, error } = await supabase.from("project_stages").select("contract_id").in("contract_id", list.map((c) => c.id)).eq("is_final", true).eq("status", "confirmed");
        if (error) throw error;
        return new Set((data ?? []).map((s) => s.contract_id));
      })
    : null;
  const vatRecovered = new Map(((vatRows ?? []) as { contract_id: string; amount: number }[]).map((v) => [v.contract_id, Number(v.amount)]));
  return projectCostRows({
    contracts: contracts ?? [], clients: clients ?? [], moves: moves ?? [], purchases: purchases ?? [], subWork: (subWork ?? []).map((w) => ({ agreement_id: w.agreement_id, amount: subWorkCost(w, session.organization.vat_since ?? null) })), agreements: subAgreements ?? [],
    petty: petty ?? [], repairs: repairs ?? [], labour: labourRows ?? null, expenseLines: expenseLines ?? [], estimates, vatRegistered: !!session.organization.vat_number, vatRecovered,
    commissions: rewards ?? [], backcharges: backcharges ?? [],
  }).map((r) => (revenue ? { ...r, revenue: revenue.get(r.id) ?? null, handedOver: !!handed?.has(r.id) } : r));
}

/** Revenue before VAT of the accepted contracts (projectRevenue — the same figures as /reports). */
async function loadRevenue(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, contractsP: PromiseLike<{ data: { id: string; status: string; quote_id: string; quote_version: number; total: number }[] | null }>) {
  const accepted = ((await contractsP).data ?? []).filter((c) => c.status === "accepted");
  if (!accepted.length) return new Map<string, number>();
  const ids = accepted.map((c) => c.id);
  const [versions, addenda, measures] = await Promise.all([
    supabase.from("quote_versions").select("quote_id, version, client_view").in("quote_id", accepted.map((c) => c.quote_id)),
    supabase.from("addenda").select("contract_id, amount").in("contract_id", ids).eq("status", "accepted"),
    supabase.from("contract_measurements").select("contract_id, diff_subtotal").in("contract_id", ids).eq("status", "approved"),
  ]);
  for (const r of [versions, addenda, measures]) if (r.error) throw r.error;
  const sum = (rows: { contract_id: string }[], f: (x: never) => number) => {
    const m = new Map<string, number>();
    for (const x of rows) m.set(x.contract_id, (m.get(x.contract_id) ?? 0) + f(x as never));
    return m;
  };
  const ad = sum(addenda.data ?? [], (x: { amount: number }) => n(x.amount));
  const ms = sum(measures.data ?? [], (x: { diff_subtotal: number }) => n(x.diff_subtotal));
  return new Map(accepted.flatMap((c) => {
    const view = (versions.data ?? []).find((v) => v.quote_id === c.quote_id && v.version === c.quote_version)?.client_view as { vat?: number } | undefined;
    if (!view) return [];
    return [[c.id, projectRevenue({ total: n(c.total), vat: n(view?.vat), addenda: ad.get(c.id) ?? 0, measured: ms.get(c.id) ?? 0 })] as [string, number]];
  }));
}
