import "server-only";
import { documentBank, type BankFields } from "@/lib/bank";
import { notFound } from "next/navigation";
import type { SessionContext } from "@/lib/auth/session";
import type { AddendumDoc } from "@/components/contracts/addendum-document";
import { createClient } from "@/lib/supabase/server";

/** One addendum as a document (staff, under RLS: quotes.view / projects.view + project access). */
export async function loadAddendumDoc(session: SessionContext, number: string): Promise<Omit<AddendumDoc, "org"> & { bank: BankFields }> {
  const supabase = await createClient();
  const { data: a, error } = await supabase
    .from("addenda")
    .select("number, title, description, amount, vat_percent, vat, total, extra_days, status, created_at, accepted_at, accepted_name, accepted_signature, contract_id, bank")
    .eq("organization_id", session.organization.id)
    .eq("number", number)
    .maybeSingle();
  // a failed read is an error (error page, retry), never «not found»
  if (error) throw error;
  if (!a || a.status === "cancelled") notFound();
  const { data: c, error: ce } = await supabase.from("contracts").select("number, client_id, title").eq("id", a.contract_id).maybeSingle();
  if (ce) throw ce;
  if (!c) notFound();
  const { data: client, error: cle } = await supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle();
  if (cle) throw cle;
  return {
    // the account it was sent with; a draft shows the company's current one
    bank: documentBank(!["draft", "pending_approval", "approved", "rejected"].includes(a.status), a.bank, session.organization),
    client: { name: client?.name ?? "—" },
    contract: { number: c.number, title: c.title ?? null },
    addendum: { number: a.number, title: a.title, description: a.description, extra_days: a.extra_days, status: a.status, created_at: a.created_at, accepted_at: a.accepted_at, accepted_name: a.accepted_name, accepted_signature: a.accepted_signature, amount: Number(a.amount), vat_percent: Number(a.vat_percent), vat: Number(a.vat), total: Number(a.total) },
  };
}
