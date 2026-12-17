import "server-only";
import { workedOn } from "@/lib/subcontractors/link";
import { can, type SessionContext } from "@/lib/auth/session";
import { projectLabel } from "@/lib/project-label";
import type { MaintenanceStatus } from "@/lib/supabase/database.types";
import { once, rows } from "@/lib/data/query";
import { loadStaffNames } from "@/lib/data/staff";
import { createClient } from "@/lib/supabase/server";

export type MaintenanceItem = {
  /** project = the project's name */
  id: string; number: string; contract: string; project?: string | null; client: string; client_phone: string | null; body: string; photos: string[]; source: "client" | "staff";
  status: MaintenanceStatus; assigned_to: string | null; covered: boolean; cost: number | null; reply: string | null; internal_note: string | null;
  created_at: string; resolved_at: string | null; client_confirmed_at: string | null;
  /** closed / rejected: when, and by which staff member (null = the client confirmed) */
  closed_at?: string | null; closed_by?: string | null;
  /** who did the work on the project (piece 4c — called back to repair his work): purchases.view */
  subs?: { number: string; name: string; scope?: string }[];
  /** the request's photo paths, in the order of `photos` (what staff pick to forward) */
  photo_paths?: string[];
  /** forwarded to a subcontractor (piece 4هـ-1): every forward, oldest first */
  forwards?: MaintenanceForward[];
  /** whom it can go to (projects.manage): the subcontractors on its project */
  /** piece 4هـ-3: whether a deduction from each subcontractor would carry VAT (taxed / none / no_address) and the rate */
  backchargeTax?: Record<string, { tax: "taxed" | "none" | "no_address"; rate: number }>;
  forwardTo?: { id: string; name: string; reachable: boolean; link_live: boolean; /** never revoked: «مدّد الرابط» opens it again (4ح) */ link_extendable?: boolean; /** this user may extend it (the function's own rule) */ can_extend?: boolean; /** his scope of work on the project (Sara) */ scope?: string | null; number?: string }[];
  /** the project's warranty still runs today (Riyadh) */
  warrantyActive?: boolean;
  /** repair costs taken off a subcontractor who declined it (piece 4هـ-2): finance.view, or purchases.view + costs.view */
  backcharges?: MaintenanceBackcharge[];
  /** a supply-and-install order: no additional works (piece 4ز) */
  items?: boolean;
  /** piece 4ز: the request priced to the client as additional works (quotes.view / finance.view) and the work orders to subcontractors (purchases.view + costs.view) */
  extra?: ExtraWork;
};
export type ExtraWork = {
  addendum: { id: string; number: string; title: string; description: string; status: string; amount: number; total: number; /** the expected cost of his work (costs.view) */ cost?: number | null } | null;
  orders: SubOrderView[];
};
export type SubOrderView = {
  id: string; sub_name: string; sub_number: string; scope: string; amount: number; includes_vat: boolean; net: number; vat: number; total: number; /** what it costs us (before his VAT only when we recover it) */ cost: number;
  status: "offered" | "accepted" | "declined" | "withdrawn"; answered_at: string | null; decline_reason: string | null; withdraw_reason: string | null; created_at: string;
};
export type MaintenanceBackcharge = {
  id: string; sub_id: string; sub_name: string; amount: number; note: string | null;
  /** piece 4هـ-3: the repair cost charged and our VAT on it (amount = net + vat), our invoice / credit note numbers */
  net?: number; vat?: number; /** approval issues our tax invoice (even a VAT that rounds to 0.00) */ taxed?: boolean; invoice?: string | null; credit_note?: string | null;
  /** his tax invoice sits on one of its offsets (stage B): cancelling it is refused until it is moved */
  offset_invoiced?: boolean;
  status: "pending" | "approved" | "rejected" | "cancelled"; auto: boolean;
  created_at: string; decided_at: string | null; cancelled_at: string | null; cancel_reason: string | null;
};
export type MaintenanceForward = {
  id: string; sub_id?: string; sub_name: string; sub_number: string; body: string; status: "sent" | "accepted" | "declined" | "done" | "withdrawn";
  visit_on: string | null; decline_reason: string | null; answered_at: string | null; done_at: string | null; done_photos: string[];
  withdraw_reason: string | null; withdrawn_at: string | null; created_at: string;
};
export type WarrantyItem = { number: string; client: string; handover_at: string; warranty_end: string; active: boolean };
export type MaintenancePageData = {
  requests: MaintenanceItem[];
  warranties: WarrantyItem[];
  /** his name opens his page (the subcontractors pages' guard: purchases.view + costs.view) */
  subLinks?: boolean;
  /** who can be assigned: active members only */
  members: { id: string; name: string }[];
  /** names of every member (a suspended assignee / closer keeps his name) */
  names?: Record<string, string>;
  canManage: boolean;
  /** repair cost and «covered by the warranty» (costs.view) */
  canSeeCost: boolean;
  /** piece 4هـ-2: record a deduction (finance.manage + costs.view), decide one (approvals.decide + costs.view), the owner cancels an approved one */
  backcharge?: { record: boolean; decide: boolean; owner: boolean; /** invoices open with finance.view (money documents, #14) */ invoices?: boolean };
  /** signs the ready WhatsApp messages */
  orgName?: string;
  /** piece 4ز: price a request to the client (quotes.manage), offer it to a subcontractor (quotes.manage + costs.view + purchases.view) */
  extraWork?: { price: boolean; order: boolean; seeCost: boolean; companyRegistered?: boolean; minMargin: number | null; vatRate: number; subs: { id: string; number: string; name: string; registered: boolean; link_live: boolean | null }[] };
};

/** every column but `cost` (costs.view only — read through maintenance_costs) */
const MAINTENANCE_COLUMNS =
  "id, organization_id, number, contract_id, body, photos, source, status, assigned_to, covered, reply, internal_note, resolved_at, closed_at, client_confirmed_at, created_at, created_by, updated_at, closed_by";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });

export async function loadMaintenance(session: SessionContext): Promise<MaintenancePageData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const rowsP = once(supabase.from("maintenance_requests").select(MAINTENANCE_COLUMNS).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(300));
  const membershipsP = once(supabase.from("memberships").select("user_id, status").eq("organization_id", orgId));
  // chained onto the requests (their contracts → clients, photo links) and the members (names): ~3 round trips in all
  const contractsP = rowsP.then(({ data }) => {
    const contractIds = [...new Set((data ?? []).map((r) => r.contract_id))];
    // through the function: a field supervisor can't read contracts (and never sees their value)
    return contractIds.length
      ? supabase.rpc("project_contracts", { p_org: orgId }).then(({ data: cs }) => (cs ?? []).filter((c) => contractIds.includes(c.id)).map((c) => ({ id: c.id, number: c.number, client_id: c.client_id, title: c.title, client_name: c.client_name, client_phone: c.client_phone, service: c.service })))
      : [];
  });
  // forwards to subcontractors (piece 4هـ-1), their «done» photos signed with the request's
  const forwardsP = once(supabase.rpc("maintenance_forward_list", { p_org: orgId }));
  const [{ data: list0 }, { data: warranties }, contracts, clients, signed, staff, { data: memberships }, costRows, subsOf, { data: forwards }, choices] = await Promise.all([
    rowsP,
    supabase.rpc("contract_warranties", { p_org: orgId }).then(async (r) => {
      // the project's name next to the client (one client, several projects)
      const list = r.data ?? [];
      const nums = list.map((w) => w.number);
      const titles = nums.length ? ((await supabase.rpc("project_contracts", { p_org: orgId })).data ?? []).filter((c) => nums.includes(c.number)) : [];
      const title = new Map(titles.map((t) => [t.number, t.title]));
      return { data: list.map((w) => ({ ...w, client_name: projectLabel(w.client_name, title.get(w.number)) })) };
    }),
    contractsP,
    // the client's name and phone come with the contract (a field supervisor has no clients.view)
    contractsP.then((cs) => [...new Map(cs.map((c) => [c.client_id, { id: c.client_id, name: c.client_name, phone: c.client_phone }])).values()]),
    Promise.all([rowsP, forwardsP]).then(async ([{ data }, f]) => {
      const paths = [...new Set([...(data ?? []).flatMap((r) => r.photos), ...(f.data ?? []).flatMap((x) => x.done_photos ?? [])])];
      return paths.length ? ((await supabase.storage.from("project-photos").createSignedUrls(paths, 600)).data ?? []) : [];
    }),
    // every member's name (linked employees: «name · job», projects.view — no hr data)
    membershipsP.then(({ data }) => loadStaffNames(supabase, orgId, (data ?? []).map((m) => m.user_id))),
    membershipsP,
    can(session, "costs.view") ? rows(supabase.rpc("maintenance_costs", { p_org: orgId })) : [],
    // who did the work on each project with a request (piece 4c), through the field function (names only)
    can(session, "purchases.view")
      ? rowsP.then(async ({ data }) => {
          const ids = [...new Set((data ?? []).map((r) => r.contract_id))];
          const all = await Promise.all(
            ids.map((c) =>
              // a name hint only: a failed read leaves the line out, never the page (Munira)
              supabase.rpc("project_subcontractors_field", { p_contract: c }).then(({ data: subs, error }) => {
                if (error) console.error("[maintenance] subcontractors", error.code);
                return [c, error ? [] : workedOn(subs ?? [])] as [string, { number: string; name: string; scope?: string }[]];
              }),
            ),
          );
          return new Map(all);
        })
      : new Map<string, { number: string; name: string; scope?: string }[]>(),
    forwardsP,
    can(session, "projects.manage") ? rows(supabase.rpc("maintenance_forward_choices", { p_org: orgId })) : [],
  ]);
  // repair costs taken off a subcontractor (piece 4هـ-2): its own read rule; a failed read says nothing rather than «none»
  const bcRows = can(session, "finance.view") || (can(session, "purchases.view") && can(session, "costs.view"))
    ? await supabase.from("subcontractor_backcharges").select("id, maintenance_id, subcontractor_id, amount, net, vat, taxed, invoice_number, credit_note_number, note, status, auto, created_at, decided_at, cancelled_at, cancel_reason").eq("organization_id", orgId).order("created_at")
    : { data: [], error: null };
  if (bcRows.error) throw new Error(`maintenance backcharges: ${bcRows.error.code}`);
  // the deduction dialog says whether VAT goes on it (piece 4هـ-3): asked only by who may record / decide one
  const mayBackcharge = can(session, "costs.view") && (can(session, "finance.manage") || can(session, "approvals.decide"));
  const declinedSubs = [...new Set((forwards ?? []).filter((f) => f.status === "declined").map((f) => f.subcontractor_id as string))];
  const taxRows = mayBackcharge && declinedSubs.length ? await supabase.rpc("backcharge_tax_of", { p_org: orgId, p_subs: declinedSubs }) : { data: [], error: null };
  if (taxRows.error) throw new Error(`maintenance backcharge tax: ${taxRows.error.code}`);
  const taxOf = Object.fromEntries((taxRows.data ?? []).map((x: { subcontractor_id: string; tax: "taxed" | "none" | "no_address"; rate: number }) => [x.subcontractor_id, { tax: x.tax, rate: Number(x.rate) }]));
  // the owner cancels an approved deduction: refused while his tax invoice sits on one of its offsets (stage B) — said before (Sara)
  const approvedIds = (bcRows.data ?? []).filter((b) => b.status === "approved").map((b) => b.id);
  const heldRows = session.role === "owner" && approvedIds.length
    ? await supabase.from("subcontractor_payments").select("backcharge_id").eq("method", "offset").not("invoice_number", "is", null).in("backcharge_id", approvedIds)
    : { data: [], error: null };
  if (heldRows.error) throw new Error(`maintenance offsets: ${heldRows.error.code}`);
  const invoicedOffset = new Set<string | null | undefined>((heldRows.data ?? []).map((x) => x.backcharge_id));
  // piece 4ز: the request priced to the client and the orders to subcontractors — each read with its own rule, a failed read throws
  const seeAddenda = can(session, "quotes.view") || can(session, "finance.view");
  const seeOrders = can(session, "purchases.view") && can(session, "costs.view");
  const offer = can(session, "quotes.manage") && seeOrders;
  const [adRows, orderRows, costOf, subRows, linkRows, settings] = await Promise.all([
    seeAddenda ? supabase.from("addenda").select("id, number, title, description, status, amount, total, maintenance_request_id").eq("organization_id", orgId).not("maintenance_request_id", "is", null) : Promise.resolve({ data: [], error: null }),
    seeOrders ? supabase.rpc("sub_order_list", { p_org: orgId }) : Promise.resolve({ data: [], error: null }),
    can(session, "costs.view") && seeAddenda ? supabase.from("addendum_costs").select("addendum_id, other_cost").eq("organization_id", orgId) : Promise.resolve({ data: [], error: null }),
    offer ? supabase.from("subcontractors").select("id, number, name, vat_number, vat_since, is_active").eq("organization_id", orgId).eq("is_active", true).order("name") : Promise.resolve({ data: [], error: null }),
    offer && can(session, "purchases.manage") ? supabase.from("subcontractor_portal_links").select("subcontractor_id, expires_at, revoked_at").eq("organization_id", orgId).is("revoked_at", null) : Promise.resolve({ data: null, error: null }),
    can(session, "quotes.manage") ? supabase.from("pricing_settings").select("min_margin_percent, vat_percent").eq("organization_id", orgId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  for (const [what, r] of [["addenda", adRows], ["orders", orderRows], ["addendum costs", costOf], ["subcontractors", subRows], ["links", linkRows]] as const)
    if (r.error) throw new Error(`maintenance ${what}: ${r.error.code}`);
  const otherCost = new Map((costOf.data ?? []).map((c) => [c.addendum_id, Number(c.other_cost)]));
  const liveAd = new Map((adRows.data ?? []).filter((a) => a.status !== "rejected" && a.status !== "cancelled").map((a) => [a.maintenance_request_id as string, a]));
  const ordersOf = new Map<string, SubOrderView[]>();
  for (const o of orderRows.data ?? []) {
    if (!o.maintenance_id) continue;
    ordersOf.set(o.maintenance_id, [...(ordersOf.get(o.maintenance_id) ?? []), {
      id: o.id, sub_name: o.subcontractor_name, sub_number: o.subcontractor_number, scope: o.scope, amount: Number(o.amount), includes_vat: o.price_includes_vat,
      net: Number(o.net), vat: Number(o.vat), total: Number(o.total), cost: Number(o.cost ?? o.net), status: o.status as SubOrderView["status"], answered_at: o.answered_at,
      decline_reason: o.decline_reason, withdraw_reason: o.withdraw_reason, created_at: o.created_at,
    }]);
  }
  const nowIso = new Date().toISOString();
  const liveLink = linkRows.data ? new Set(linkRows.data.filter((l) => l.expires_at > nowIso).map((l) => l.subcontractor_id)) : null;
  const dRiyadh = today();
  const repairCost = new Map(costRows.map((c) => [c.id, c.cost]));
  const list = list0 ?? [];
  const contract = new Map(contracts.map((c) => [c.id, c]));
  const client = new Map(clients.map((c) => [c.id, c]));
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));

  const d = today();
  const activeWarranty = new Set((warranties ?? []).filter((w) => w.warranty_end && w.warranty_end >= d).map((w) => w.number));
  const forwardsOf = new Map<string, MaintenanceForward[]>();
  for (const f of forwards ?? [])
    forwardsOf.set(f.maintenance_id, [...(forwardsOf.get(f.maintenance_id) ?? []), {
      id: f.id, sub_id: f.subcontractor_id, sub_name: f.subcontractor_name, sub_number: f.subcontractor_number, body: f.body, status: f.status as MaintenanceForward["status"],
      visit_on: f.visit_on, decline_reason: f.decline_reason, answered_at: f.answered_at, done_at: f.done_at,
      done_photos: (f.done_photos ?? []).map((x) => url.get(x)).filter((u): u is string => !!u),
      withdraw_reason: f.withdraw_reason, withdrawn_at: f.withdrawn_at, created_at: f.created_at,
    }]);
  const subName = new Map((forwards ?? []).map((f) => [f.subcontractor_id, f.subcontractor_name]));
  const backchargesOf = new Map<string, MaintenanceBackcharge[]>();
  for (const b of bcRows.data ?? [])
    backchargesOf.set(b.maintenance_id, [...(backchargesOf.get(b.maintenance_id) ?? []), {
      id: b.id, sub_id: b.subcontractor_id, sub_name: subName.get(b.subcontractor_id) ?? "—", amount: Number(b.amount), note: b.note,
      net: Number(b.net ?? b.amount), vat: Number(b.vat ?? 0), taxed: b.taxed === true, invoice: b.invoice_number ?? null, credit_note: b.credit_note_number ?? null, offset_invoiced: invoicedOffset.has(b.id),
      status: b.status as MaintenanceBackcharge["status"], auto: b.auto === true, created_at: b.created_at, decided_at: b.decided_at, cancelled_at: b.cancelled_at, cancel_reason: b.cancel_reason,
    }]);
  return {
    requests: list.map((r) => {
      const c = contract.get(r.contract_id);
      const cl = c ? client.get(c.client_id) : undefined;
      const shown = r.photos.filter((x) => url.has(x));
      return {
        id: r.id, number: r.number, contract: c?.number ?? "—", project: c?.title ?? null, client: cl?.name ?? "—", client_phone: cl?.phone ?? null, body: r.body,
        photos: shown.map((x) => url.get(x)!), photo_paths: shown, source: r.source, status: r.status, assigned_to: r.assigned_to,
        covered: r.covered, cost: repairCost.has(r.id) ? Number(repairCost.get(r.id)) : null, reply: r.reply, internal_note: r.internal_note, created_at: r.created_at, resolved_at: r.resolved_at, client_confirmed_at: r.client_confirmed_at,
        closed_at: r.closed_at, closed_by: r.closed_by, subs: subsOf.get(r.contract_id) ?? [],
        forwards: forwardsOf.get(r.id) ?? [],
        forwardTo: choices.filter((x) => x.contract_id === r.contract_id).map((x) => ({ id: x.subcontractor_id, name: x.name, reachable: x.reachable, link_live: x.link_live, link_extendable: x.link_extendable, can_extend: x.can_extend, scope: x.scope, number: x.number })),
        warrantyActive: c ? activeWarranty.has(c.number) : false,
        backcharges: backchargesOf.get(r.id) ?? [],
        backchargeTax: taxOf,
        items: c?.service === "items",
        extra: (() => {
          const a = liveAd.get(r.id);
          return {
            addendum: a ? { id: a.id, number: a.number, title: a.title, description: a.description, status: a.status, amount: Number(a.amount), total: Number(a.total), cost: otherCost.has(a.id) ? otherCost.get(a.id)! : null } : null,
            orders: ordersOf.get(r.id) ?? [],
          };
        })(),
      };
    }),
    warranties: (warranties ?? [])
      .filter((w) => w.handover_at && w.warranty_end)
      .map((w) => ({ number: w.number, client: w.client_name, handover_at: w.handover_at!, warranty_end: w.warranty_end!, active: w.warranty_end! >= d }))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.warranty_end.localeCompare(b.warranty_end)),
    members: (memberships ?? []).filter((m) => m.status === "active").map((m) => ({ id: m.user_id, name: staff.get(m.user_id) ?? "—" })),
    names: Object.fromEntries(staff),
    canManage: can(session, "projects.manage"),
    canSeeCost: can(session, "costs.view"),
    backcharge: {
      record: can(session, "finance.manage") && can(session, "costs.view"),
      decide: can(session, "approvals.decide") && can(session, "costs.view"),
      owner: session.role === "owner",
      invoices: can(session, "finance.view"),
    },
    subLinks: can(session, "purchases.view") && can(session, "costs.view"),
    orgName: session.organization.name,
    extraWork: {
      price: can(session, "quotes.manage") && can(session, "costs.view"),
      companyRegistered: !!session.organization.vat_number,
      order: offer,
      seeCost: can(session, "costs.view"),
      minMargin: settings.data?.min_margin_percent != null ? Number(settings.data.min_margin_percent) : null,
      vatRate: Number(settings.data?.vat_percent ?? 15),
      subs: (subRows.data ?? []).map((x) => ({ id: x.id, number: x.number, name: x.name, registered: !!x.vat_number && !!x.vat_since && x.vat_since <= dRiyadh, link_live: liveLink ? liveLink.has(x.id) : null })),
    },
  };
}
