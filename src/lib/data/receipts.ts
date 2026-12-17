import "server-only";
import { notFound } from "next/navigation";
import type { SessionContext } from "@/lib/auth/session";
import { receiptTotals, type ReceiptDoc, type ReceiptItem } from "@/lib/receipts";
import { createClient } from "@/lib/supabase/server";

const n = (v: unknown) => Number(v ?? 0);

/** One voucher with its contract's running totals (RLS: finance.view or quotes.view). */
export async function loadReceipt(session: SessionContext, number: string): Promise<ReceiptDoc> {
  const supabase = await createClient();
  const { data: rec } = await supabase.from("client_receipts").select("contract_id").eq("organization_id", session.organization.id).eq("number", number).maybeSingle();
  if (!rec) notFound();
  const [{ data: c }, { data: all }, { data: ads }, { data: ms }, { data: pays }, { data: allAds }] = await Promise.all([
    supabase.from("contracts").select("number, total, client_id, title, service, supply_only").eq("id", rec.contract_id).single(),
    supabase.from("client_receipts").select("number, label, amount, paid_on, method, reference, created_at, payment_id, addendum_id").eq("contract_id", rec.contract_id),
    supabase.from("addenda").select("total").eq("contract_id", rec.contract_id).eq("status", "accepted"),
    // the quantity settlement the client signed (measurement sheets)
    supabase.from("contract_measurements").select("diff_total").eq("contract_id", rec.contract_id).eq("status", "approved"),
    // the payment's parts, so the voucher names it in the page's language (Dec 2026)
    supabase.from("contract_payments").select("id, seq, due_event, label, kind").eq("contract_id", rec.contract_id),
    supabase.from("addenda").select("id, title").eq("contract_id", rec.contract_id),
  ]);
  if (!c) notFound();
  const { data: client } = await supabase.from("clients").select("name, phone").eq("id", c.client_id).maybeSingle();
  const value = n(c.total) + (ads ?? []).reduce((s, a) => s + n(a.total), 0) + (ms ?? []).reduce((s, m) => s + n(m.diff_total), 0);
  const items: ReceiptItem[] = (all ?? []).map(({ payment_id, addendum_id, ...r }) => ({ ...r, amount: n(r.amount), ...receiptParts(payment_id, addendum_id, pays ?? [], allAds ?? []) }));
  const totals = receiptTotals(items, number, value);
  if (!totals) notFound();
  const o = session.organization;
  return {
    org: { name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, phone: o.phone, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title },
    client: { name: client?.name ?? "—", phone: client?.phone ?? null },
    contract: { number: c.number, value, title: c.title ?? null, service: c.service, supply: !!c.supply_only },
    ...totals,
  };
}

type PayParts = { id: string; seq: number; due_event: string; label: string; kind: string };

/** The same parts `portal_receipts` gives the client page: the voucher is written by the page. */
export function receiptParts(paymentId: string | null, addendumId: string | null, pays: readonly PayParts[], addenda: readonly { id: string; title: string | null }[]): Pick<ReceiptItem, "kind" | "seq" | "due_event" | "name" | "title"> {
  if (addendumId) return { kind: "addendum", title: addenda.find((a) => a.id === addendumId)?.title ?? null };
  const p = pays.find((x) => x.id === paymentId);
  if (!p) return {};
  return { kind: p.kind === "measurement" ? "measurement" : "schedule", seq: p.seq, due_event: p.due_event, name: p.label };
}
