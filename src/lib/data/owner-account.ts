import "server-only";
import type { SessionContext } from "@/lib/auth/session";
import type { OwnerMove } from "@/lib/finance/owner-account";
import { cashPosition, type CashMove } from "@/lib/finance/cash";
import { createClient } from "@/lib/supabase/server";

/** «جاري المالك» (piece 5د-1): his movements and the bank / box now, for the dialog's «البنك بعدها» line */
export type OwnerAccountData = {
  moves: OwnerMove[];
  /** today's balance and its typed day per account; null when it was never typed */
  bank: { now: number; on: string } | null;
  box: { now: number; on: string } | null;
  today: string;
};

const n = (v: unknown) => Number(v ?? 0);

/** the owner only (the table's RLS says the same); null for anyone else */
export async function loadOwnerAccount(session: SessionContext, today: string): Promise<OwnerAccountData | null> {
  if (session.role !== "owner") return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: rows, error }, { data: st }] = await Promise.all([
    supabase.from("owner_movements").select("id, number, kind, account, amount, moved_on, reference, note, due_on, status, cancel_reason, created_at").eq("organization_id", orgId).order("moved_on", { ascending: false }).limit(2000),
    supabase.from("finance_settings").select("cash_balance, cash_balance_on, box_balance, box_balance_on").eq("organization_id", orgId).maybeSingle(),
  ]);
  if (error) throw new Error("owner movements failed");
  let bank: OwnerAccountData["bank"] = null;
  let box: OwnerAccountData["box"] = null;
  if (st?.cash_balance_on) {
    const since = st.box_balance_on && st.box_balance_on < st.cash_balance_on ? st.box_balance_on : st.cash_balance_on;
    const { data: mv, error: e2 } = await supabase.rpc("cash_movements", { p_org: orgId, p_since: since });
    if (e2) throw new Error("cash movements failed");
    const moves = (mv ?? []).map((m) => ({ day: m.day, account: m.account, amount: n(m.amount), kind: m.kind, number: m.number }) as CashMove);
    const p = cashPosition({ bank: { amount: n(st.cash_balance), on: st.cash_balance_on }, box: st.box_balance_on ? { amount: n(st.box_balance), on: st.box_balance_on } : null }, moves);
    bank = { now: p.bank.now, on: p.bank.on };
    box = p.box ? { now: p.box.now, on: p.box.on } : null;
  }
  return {
    moves: (rows ?? []).map((r) => ({ ...r, amount: n(r.amount) }) as OwnerMove),
    bank,
    box,
    today,
  };
}

/** one voucher for its print page (the owner only; RLS says the same) */
export async function loadOwnerVoucher(session: SessionContext, number: string) {
  if (session.role !== "owner" || !/^OD-\d{4}-\d{3,6}$/.test(number)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("owner_movements").select("number, kind, account, amount, moved_on, reference, note, due_on, status, cancel_reason, cancelled_at").eq("organization_id", session.organization.id).eq("number", number).maybeSingle();
  if (error) throw new Error("owner voucher failed");
  if (!data) return null;
  const { cancelled_at, ...rest } = data;
  return { ...rest, amount: n(rest.amount), cancelled_on: cancelled_at ? new Date(cancelled_at).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) : null } as import("@/components/finance/owner-voucher").OwnerVoucherDoc;
}
