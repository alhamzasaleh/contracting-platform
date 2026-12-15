/**
 * The short list of subcontractors (piece 3, Abdulaziz's sheet, Dec 2026): one line each, the ones
 * needing action first. Pure: the same figures as his card (`subTotals`) — earned less paid over the
 * projects the viewer sees; a cancelled voucher is in no list of payments, so it counts nowhere.
 */
import type { SubcontractorsData } from "@/lib/data/subcontractors";
import { dueStates } from "@/lib/items/subcontractor";
import { foldCity } from "@/lib/saudi-cities";
import { phoneForInput } from "@/lib/validation/client-phone";
import { subTotals } from "@/lib/subcontractors/statement";

/** review = an addendum / measurement sheet changed his work · due = a stage payment fell due unpaid */
export type SubListFlag = "review" | "due" | "stopped" | "none" | null;

export type SubListRow = {
  id: string;
  number: string;
  name: string;
  phone: string | null;
  active: boolean;
  /** active agreements (projects he works on now) */
  projects: number;
  earned: number;
  paid: number;
  /** earned − paid: > 0 still owed to him, < 0 paid ahead */
  balance: number;
  flag: SubListFlag;
  /** the AD- / MS- number to review */
  review: string | null;
  /** the oldest stage payment due and not paid: the day it fell due */
  dueSince: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const RANK: Record<string, number> = { review: 0, due: 1 };

export function subListRows(data: Pick<SubcontractorsData, "subs" | "agreements">): SubListRow[] {
  const rows = data.subs.map((s): SubListRow => {
    const own = data.agreements.filter((g) => g.subcontractor_id === s.id);
    const t = subTotals(own);
    const review = own.find((g) => g.status === "active" && g.review)?.review ?? null;
    let dueSince: string | null = null;
    for (const g of own) {
      if (g.schedule !== "stages" || !g.dues?.length) continue;
      const paid = g.payments.reduce((a, p) => a + p.amount, 0);
      dueStates(g.dues, paid).forEach((st, i) => {
        const at = g.dues![i].due_at?.slice(0, 10) ?? null;
        if (st === "due" && at && (!dueSince || at < dueSince)) dueSince = at;
      });
    }
    const flag: SubListFlag = !s.is_active ? "stopped" : review ? "review" : dueSince ? "due" : own.length === 0 ? "none" : null;
    return {
      id: s.id, number: s.number, name: s.name, phone: s.phone, active: s.is_active,
      projects: own.filter((g) => g.status === "active").length,
      earned: t.earned, paid: t.paid, balance: t.due, flag, review, dueSince,
    };
  });
  return rows.sort(
    (a, b) =>
      Number(!a.active) - Number(!b.active) ||
      (RANK[a.flag ?? ""] ?? 9) - (RANK[b.flag ?? ""] ?? 9) ||
      b.balance - a.balance ||
      a.name.localeCompare(b.name, "ar"),
  );
}

/** the list's header: what we owe them (positive balances only — the cash-flow rule), work done, paid */
export function subListTotals(rows: SubListRow[]) {
  return {
    owed: r2(rows.reduce((a, r) => a + Math.max(0, r.balance), 0)),
    earned: r2(rows.reduce((a, r) => a + r.earned, 0)),
    paid: r2(rows.reduce((a, r) => a + r.paid, 0)),
  };
}

export type SubListView = "all" | "owed" | "review" | "stopped";

const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

export function subListMatches(r: SubListRow, q: string) {
  const query = foldCity(digits(q));
  return !query || foldCity([r.name, r.number, r.phone ?? "", phoneForInput(r.phone)].join(" ")).includes(query);
}

/** chips: all (active) · owed something · to review · stopped */
export function subListFilter(rows: SubListRow[], view: SubListView, q: string) {
  return rows.filter((r) => {
    if (!subListMatches(r, q)) return false;
    if (view === "stopped") return !r.active;
    if (!r.active) return false;
    if (view === "owed") return r.balance > 0.005;
    if (view === "review") return r.flag === "review" || r.flag === "due";
    return true;
  });
}
