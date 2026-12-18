import "server-only";
import { can, type SessionContext } from "@/lib/auth/session";
import { cashPosition, custodyOf, moveHref, type CashMove, type CashSide, type Custody, type CustodyEntry } from "@/lib/finance/cash";
import type { CashView } from "@/lib/data/finance";
import { cancelledDay, type CashTransfer } from "@/lib/finance/cash-transfer";
import { createClient } from "@/lib/supabase/server";

/** «النقدية» (cash sheet piece 1): the bank and box now, and the internal transfer vouchers between them */
export type CashTransfersData = {
  transfers: CashTransfer[];
  /** each account as the home page shows it (written balance, in / out after it, the movements); null when never written */
  bank: CashView | null;
  box: CashView | null;
  /** staff custody apart from the box (cash sheet piece 2) */
  custody: (Custody & { split: number | null }) | null;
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
  const [{ data: rows, error }, { data: st, error: e1 }, { data: pe, error: e3 }, { data: pa, error: e4 }] = await Promise.all([
    supabase.from("cash_transfers").select("id, number, direction, amount, moved_on, reason, reference, status, cancel_reason, cancelled_at, created_at").eq("organization_id", orgId).order("moved_on", { ascending: false }).limit(2000),
    supabase.from("finance_settings").select("cash_balance, cash_balance_on, box_balance, box_balance_on, box_custody").eq("organization_id", orgId).maybeSingle(),
    supabase.from("petty_cash_entries").select("account_id, kind, amount").eq("organization_id", orgId).limit(20000),
    supabase.from("petty_cash_accounts").select("id, name").eq("organization_id", orgId).limit(2000),
  ]);
  if (error || e1 || e3 || e4) throw new Error("cash transfers failed");
  const c = custodyOf((pe ?? []).map((x) => ({ ...x, amount: n(x.amount) }) as CustodyEntry), pa ?? []);
  const custody = c.holders.length || n(st?.box_custody) > 0.005 ? { ...c, split: n(st?.box_custody) > 0.005 ? n(st?.box_custody) : null } : null;
  let bank: CashTransfersData["bank"] = null;
  let box: CashTransfersData["box"] = null;
  if (st?.cash_balance_on) {
    const since = st.box_balance_on && st.box_balance_on < st.cash_balance_on ? st.box_balance_on : st.cash_balance_on;
    const { data: mv, error: e2 } = await supabase.rpc("cash_movements", { p_org: orgId, p_since: since });
    if (e2) throw new Error("cash movements failed");
    const moves = (mv ?? []).map((m) => ({ day: m.day, account: m.account, amount: n(m.amount), kind: m.kind, number: m.number }) as CashMove);
    const p = cashPosition({ bank: { amount: n(st.cash_balance), on: st.cash_balance_on }, box: st.box_balance_on ? { amount: Math.round((n(st.box_balance) - n(st.box_custody)) * 100) / 100, on: st.box_balance_on } : null }, moves);
    const canSee = { purchases: can(session, "purchases.view"), finance: true, hr: can(session, "hr.view"), projects: can(session, "projects.view"), owner: session.role === "owner" };
    const view = (x: CashSide): CashView => ({ ...x, moves: x.moves.slice(0, 60).map((m) => ({ ...m, href: moveHref(m, canSee) })), more: Math.max(0, x.moves.length - 60) });
    bank = view(p.bank);
    box = p.box ? view(p.box) : null;
  }
  return {
    transfers: (rows ?? []).map((r) => ({ ...r, amount: n(r.amount) }) as CashTransfer),
    bank,
    box,
    custody,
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
  return { ...rest, amount: n(rest.amount), cancelled_on: cancelled_at ? cancelledDay(cancelled_at) : null } as import("@/components/finance/cash-transfer-voucher").CashTransferVoucherDoc;
}
