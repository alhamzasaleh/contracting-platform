import "server-only";
import { can, type SessionContext } from "@/lib/auth/session";
import { cashPosition, moveHref, type CashMove, type CashSide } from "@/lib/finance/cash";
import type { CashView } from "@/lib/data/finance";
import type { CashTransfer } from "@/lib/finance/cash-transfer";
import { createClient } from "@/lib/supabase/server";

/** «النقدية» (cash sheet piece 1): the bank and box now, and the internal transfer vouchers between them */
export type CashTransfersData = {
  transfers: CashTransfer[];
  /** each account as the home page shows it (written balance, in / out after it, the movements); null when never written */
  bank: CashView | null;
  box: CashView | null;
  today: string;
  /** finance.manage records; the owner alone cancels */
  canRecord: boolean;
  canCancel: boolean;
  /** finance.manage writes the balances (on the home page) */
  canWriteBalance: boolean;
};

const n = (v: unknown) => Number(v ?? 0);

/** finance.view (the table's RLS says the same); null for anyone else */
export async function loadCashTransfers(session: SessionContext, today: string): Promise<CashTransfersData | null> {
  if (!can(session, "finance.view")) return null;
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: rows, error }, { data: st, error: e1 }] = await Promise.all([
    supabase.from("cash_transfers").select("id, number, direction, amount, moved_on, reason, reference, status, cancel_reason, cancelled_at, created_at").eq("organization_id", orgId).order("moved_on", { ascending: false }).limit(2000),
    supabase.from("finance_settings").select("cash_balance, cash_balance_on, box_balance, box_balance_on").eq("organization_id", orgId).maybeSingle(),
  ]);
  if (error || e1) throw new Error("cash transfers failed");
  let bank: CashTransfersData["bank"] = null;
  let box: CashTransfersData["box"] = null;
  if (st?.cash_balance_on) {
    const since = st.box_balance_on && st.box_balance_on < st.cash_balance_on ? st.box_balance_on : st.cash_balance_on;
    const { data: mv, error: e2 } = await supabase.rpc("cash_movements", { p_org: orgId, p_since: since });
    if (e2) throw new Error("cash movements failed");
    const moves = (mv ?? []).map((m) => ({ day: m.day, account: m.account, amount: n(m.amount), kind: m.kind, number: m.number }) as CashMove);
    const p = cashPosition({ bank: { amount: n(st.cash_balance), on: st.cash_balance_on }, box: st.box_balance_on ? { amount: n(st.box_balance), on: st.box_balance_on } : null }, moves);
    const canSee = { purchases: can(session, "purchases.view"), finance: true, hr: can(session, "hr.view"), projects: can(session, "projects.view"), owner: session.role === "owner" };
    const view = (x: CashSide): CashView => ({ ...x, moves: x.moves.slice(0, 60).map((m) => ({ ...m, href: moveHref(m, canSee) })), more: Math.max(0, x.moves.length - 60) });
    bank = view(p.bank);
    box = p.box ? view(p.box) : null;
  }
  return {
    transfers: (rows ?? []).map((r) => ({ ...r, amount: n(r.amount) }) as CashTransfer),
    bank,
    box,
    today,
    canRecord: can(session, "finance.manage"),
    canCancel: session.role === "owner",
    canWriteBalance: can(session, "finance.manage"),
  };
}

/** one voucher for its print page (finance.view; RLS says the same) */
export async function loadCashTransferVoucher(session: SessionContext, number: string) {
  if (!can(session, "finance.view") || !/^TR-\d{4}-\d{3,6}$/.test(number)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("cash_transfers").select("number, direction, amount, moved_on, reason, reference, bank, status, cancel_reason, cancelled_at").eq("organization_id", session.organization.id).eq("number", number).maybeSingle();
  if (error) throw new Error("cash transfer voucher failed");
  if (!data) return null;
  const { cancelled_at, ...rest } = data;
  return { ...rest, amount: n(rest.amount), cancelled_on: cancelled_at ? new Date(cancelled_at).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) : null } as import("@/components/finance/cash-transfer-voucher").CashTransferVoucherDoc;
}
