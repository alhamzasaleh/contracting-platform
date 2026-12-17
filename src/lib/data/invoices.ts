import "server-only";
import { snapshotBank, type BankFields } from "@/lib/bank";
import { notFound } from "next/navigation";
import { can, type SessionContext } from "@/lib/auth/session";
import { invoicePaid, type InvoiceDoc } from "@/lib/invoices";
import { createClient } from "@/lib/supabase/server";

export type InvoiceListItem = InvoiceDoc & { id: string; client: string; creditNotes?: { number: string; amount: number; paid_on: string }[]; qoyod: "none" | "queued" | "done" | "failed"; qoyodJob: string | null };
export type InvoicesPageData = { invoices: InvoiceListItem[]; qoyodEnabled: boolean; vatRegistered: boolean; canFinance: boolean };

const n = (v: unknown) => Number(v ?? 0);

type Receipt = { number: string; amount: number; paid_on: string };

async function build(session: SessionContext, filter?: { number: string }): Promise<{ items: InvoiceListItem[]; qoyodEnabled: boolean; receipts: Receipt[] }> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  let q = supabase.from("invoices").select("*").in("party", ["client", "subcontractor"]).eq("organization_id", orgId).order("issue_date", { ascending: false }).order("number", { ascending: false }).limit(500);
  if (filter) q = q.eq("number", filter.number);
  const [{ data: rows }, { data: qs }] = await Promise.all([q, supabase.from("qoyod_settings").select("enabled").eq("organization_id", orgId).maybeSingle()]);
  const list = rows ?? [];
  const payIds = list.flatMap((i) => (i.payment_id ? [i.payment_id] : []));
  const adIds = list.flatMap((i) => (i.addendum_id ? [i.addendum_id] : []));
  const cIds = [...new Set(list.map((i) => i.contract_id))];
  const entityIds = [...payIds, ...adIds];
  const one = filter && list.length === 1 ? list[0] : null;
  const invIds = list.map((i) => i.id);
  const [{ data: pays }, { data: ads }, { data: cons }, { data: jobs }, { data: receipts }, { data: credits }, { data: schedule }] = await Promise.all([
    payIds.length ? supabase.from("contract_payments").select("id, paid_amount, status, seq, label, due_event, kind").in("id", payIds) : Promise.resolve({ data: [] }),
    adIds.length ? supabase.from("addenda").select("id, paid_amount, payment_status").in("id", adIds) : Promise.resolve({ data: [] }),
    cIds.length ? supabase.from("contracts").select("id, number, title, service, supply_only").in("id", cIds) : Promise.resolve({ data: [] }),
    entityIds.length && can(session, "finance.view") ? supabase.from("qoyod_sync_jobs").select("id, entity_id, status").eq("kind", "invoice").in("entity_id", entityIds) : Promise.resolve({ data: [] }),
    // one invoice's page: the receipt vouchers for the payment it bills (same round as the rest)
    // (ours to a subcontractor bills neither: settled by offset, no receipt voucher — Munira)
    one && (one.payment_id || one.addendum_id)
      ? (one.payment_id ? supabase.from("client_receipts").select("number, amount, paid_on").eq("payment_id", one.payment_id) : supabase.from("client_receipts").select("number, amount, paid_on").eq("addendum_id", one.addendum_id!)).order("created_at")
      : Promise.resolve({ data: [] as Receipt[] }),
    // credit notes against these invoices (a signed measurement took part off)
    invIds.length ? supabase.from("credit_notes").select("invoice_id, number, total, issue_date").in("party", ["client", "subcontractor"]).in("invoice_id", invIds) : Promise.resolve({ data: [] as { invoice_id: string; number: string; total: number; issue_date: string }[] }),
    // how many payments the contract's schedule has («الدفعة 1 من 4»; the measurement settlement isn't one of them)
    // only an invoice's own page (lists say «الدفعة 1» without it; a list's many contracts would pass the API's row limit)
    one?.payment_id ? supabase.from("contract_payments").select("contract_id, kind").eq("contract_id", one.contract_id) : Promise.resolve({ data: [] as { contract_id: string; kind: string }[] }),
  ]);
  const scheduleCount = new Map<string, number>();
  if (one?.payment_id && !schedule) throw new Error("schedule read failed");
  for (const r of schedule ?? []) if (r.kind !== "measurement") scheduleCount.set(r.contract_id, (scheduleCount.get(r.contract_id) ?? 0) + 1);
  const payOf = new Map((pays ?? []).map((p) => [p.id, p]));
  const creditedOn = new Map<string, number>();
  for (const c of credits ?? []) creditedOn.set(c.invoice_id, (creditedOn.get(c.invoice_id) ?? 0) + n(c.total));
  // marked paid = paid in full (also rows from before amounts were recorded: paid_amount null)
  const paidIn = new Map<string, { amount: number; full: boolean }>([
    ...(pays ?? []).map((p) => [p.id, { amount: n(p.paid_amount), full: p.status === "paid" }] as const),
    ...(ads ?? []).map((a) => [a.id, { amount: n(a.paid_amount), full: a.payment_status === "paid" }] as const),
  ]);
  const cnum = new Map((cons ?? []).map((c) => [c.id, c.number]));
  const cservice = new Map((cons ?? []).map((c) => [c.id, (c as { service?: string | null }).service ?? null]));
  const csupply = new Map((cons ?? []).map((c) => [c.id, !!(c as { supply_only?: boolean | null }).supply_only]));
  const ctitle = new Map((cons ?? []).map((c) => [c.id, (c as { title?: string | null }).title ?? null]));
  const job = new Map((jobs ?? []).map((j) => [j.entity_id, j]));
  return {
    qoyodEnabled: !!qs?.enabled,
    receipts: (receipts ?? []).map((r) => ({ number: r.number, amount: n(r.amount), paid_on: r.paid_on })),
    items: list.map((i) => {
      const ent = (i.payment_id ?? i.addendum_id)!;
      const j = job.get(ent);
      return {
        id: i.id, party: i.party === "subcontractor" ? "subcontractor" : "client", number: i.number, kind: i.kind, issue_date: i.issue_date, due_date: i.due_date, description: i.description,
        seller: i.seller, buyer: i.buyer, subtotal: n(i.subtotal), vat_percent: n(i.vat_percent), vat: n(i.vat), total: n(i.total),
        paid: invoicePaid(n(i.total), paidIn.get(ent), creditedOn.get(i.id) ?? 0), credited: creditedOn.get(i.id) ?? 0,
        payment: (() => {
          const p = i.payment_id ? payOf.get(i.payment_id) : null;
          return p ? { seq: p.seq, count: scheduleCount.get(i.contract_id) ?? null, label: p.label, due_event: p.due_event, kind: p.kind, service: cservice.get(i.contract_id) ?? null, supply: csupply.get(i.contract_id) ?? false } : null;
        })(),
        creditNotes: (credits ?? []).filter((c) => c.invoice_id === i.id).map((c) => ({ number: c.number, amount: n(c.total), paid_on: c.issue_date })), created_at: i.created_at, contract: cnum.get(i.contract_id) ?? "—", service: cservice.get(i.contract_id) ?? null, project: ctitle.get(i.contract_id) ?? null, client: i.buyer?.name ?? "—",
        qoyod: !j ? "none" : j.status === "done" ? "done" : j.status === "failed" ? "failed" : "queued", qoyodJob: j?.status === "done" ? j.id : null,
      };
    }),
  };
}

export async function loadInvoices(session: SessionContext): Promise<InvoicesPageData> {
  const { items, qoyodEnabled } = await build(session);
  return { invoices: items, qoyodEnabled, vatRegistered: !!session.organization.vat_number, canFinance: can(session, "finance.view") };
}

/** ours to a subcontractor (4هـ-3): where it came from — his page and the maintenance request, each as far as the reader may see it */
export type InvoiceSource = { sub: { number: string; name: string; phone: string | null } | null; request: string | null };
export type InvoicePageItem = InvoiceListItem & { qoyodEnabled: boolean; receipts: { number: string; amount: number; paid_on: string }[]; bank: BankFields; source?: InvoiceSource };

export async function loadInvoice(session: SessionContext, number: string): Promise<InvoicePageItem> {
  const [{ items, qoyodEnabled, receipts }, { data: kept, error }] = await Promise.all([
    build(session, { number }),
    // the account it was issued with (never the company's current one)
    (await createClient()).from("invoices").select("bank").in("party", ["client", "subcontractor"]).eq("organization_id", session.organization.id).eq("number", number).maybeSingle(),
  ]);
  if (error) throw error;
  if (!items[0]) notFound();
  return { ...items[0], qoyodEnabled, receipts, bank: snapshotBank(kept?.bank), source: items[0].party === "subcontractor" ? await subSource(session, number) : undefined };
}

/** The deduction behind our invoice to a subcontractor: his record (purchases.view) and the request (projects.view) — RLS decides, a hidden one is null. */
async function subSource(session: SessionContext, number: string): Promise<InvoiceSource> {
  const supabase = await createClient();
  const { data: inv, error } = await supabase.from("invoices").select("backcharge_id, subcontractor_id").eq("organization_id", session.organization.id).eq("party", "subcontractor").eq("number", number).maybeSingle();
  if (error) throw error;
  if (!inv) return { sub: null, request: null };
  const [{ data: sub }, { data: bc }] = await Promise.all([
    inv.subcontractor_id ? supabase.from("subcontractors").select("number, name, phone").eq("id", inv.subcontractor_id).maybeSingle() : Promise.resolve({ data: null }),
    inv.backcharge_id ? supabase.from("subcontractor_backcharges").select("maintenance_id").eq("id", inv.backcharge_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const { data: mr } = bc?.maintenance_id ? await supabase.from("maintenance_requests").select("number").eq("id", bc.maintenance_id).maybeSingle() : { data: null };
  return { sub: sub ? { number: sub.number, name: sub.name, phone: sub.phone ?? null } : null, request: mr?.number ?? null };
}
