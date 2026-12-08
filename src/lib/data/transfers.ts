import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { TRANSFER_FLAGS, type TransferFlag, type TransferProofItem, type TransferRead } from "@/lib/transfers";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Transfer receipts waiting for finance (and those rejected in the last 7 days) (owner, Nov 2026): of one contract (contract page) or of the
 * whole organization (collections). Confirmed ones stay too (all of one contract's, the last 30 days' on the
 * collections page), so the client's file is reachable after it was recorded (owner, Dec 2026). finance.view + the member's projects (RLS); the file itself
 * opens through /api/transfer-proofs/<id>.
 */
export async function loadTransferProofs(supabase: Supabase, orgId: string, contractId?: string): Promise<TransferProofItem[]> {
  let q = supabase
    .from("transfer_proofs")
    .select("id, payment_id, addendum_id, amount, transfer_date, reference, flags, status, reject_reason, created_at, decided_at, recorded, file_type, ai, by_staff")
    .eq("organization_id", orgId)
    // waiting, and those rejected this week (the client is told from the owner's WhatsApp)
    // confirmed ones keep the client's file reachable: all of one contract's, the last 30 days' on the collections page
    .or(
      `status.eq.pending,${contractId ? "status.eq.confirmed" : `and(status.eq.confirmed,decided_at.gte.${new Date(Date.now() - 30 * 86_400_000).toISOString()})`},and(status.eq.rejected,decided_at.gte.${new Date(Date.now() - 7 * 86_400_000).toISOString()})`,
    )
    .order("created_at");
  if (contractId) q = q.eq("contract_id", contractId);
  const { data, error } = await q;
  // a failed read must not look like «no receipts» (the receipts waiting would vanish silently)
  if (error) throw error;
  return (data ?? []).map((t) => {
    const ai = (t.ai ?? null) as TransferRead | null;
    return {
      id: t.id,
      target: t.payment_id ?? `ad:${t.addendum_id}`,
      amount: Number(t.amount),
      date: t.transfer_date,
      reference: t.reference,
      flags: (t.flags ?? []).filter((f): f is TransferFlag => (TRANSFER_FLAGS as readonly string[]).includes(f)),
      status: t.status,
      reason: t.reject_reason,
      created_at: t.created_at,
      decided_at: t.decided_at,
      recorded: t.recorded,
      file_type: t.file_type,
      by_staff: t.by_staff === true,
      read: ai ? { amount: ai.amount ?? null, date: ai.date ?? null, reference: ai.reference ?? null, beneficiary_iban: ai.beneficiary_iban ?? null, beneficiary_name: ai.beneficiary_name ?? null } : null,
    };
  });
}
