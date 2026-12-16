/**
 * The short list of subcontractors (piece 3, Abdulaziz's sheet, Dec 2026): one line each, the ones
 * needing action first. Pure: the same figures as his card (`subTotals`) — earned less paid over the
 * projects the viewer sees; a cancelled voucher is in no list of payments, so it counts nowhere.
 */
import type { SubcontractorsData } from "@/lib/data/subcontractors";
import { waReachable } from "@/lib/validation/client-phone";
import { dueStates } from "@/lib/items/subcontractor";
import { riyadhDay } from "@/lib/inbox";
import { foldCity } from "@/lib/saudi-cities";
import { phoneForInput } from "@/lib/validation/client-phone";
import { subTotals } from "@/lib/subcontractors/statement";

/**
 * review = an addendum / measurement sheet changed his work · due = a stage payment fell due unpaid ·
 * late = he is owed, and his oldest work not covered by payments (first in, first paid) on a weekly
 * agreement is 7 days old, on a by-progress one 14 (Sara / Munira, Dec 2026)
 */
export type SubListFlag = "review" | "due" | "late" | "stopped" | "none" | "noneHere" | null;

/** days his unpaid work waits before it reads «late», by its agreement's schedule */
export const LATE_AFTER = { weekly: 7, progress: 14 } as const;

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
  /** late: how long his oldest work not yet covered by payments has waited */
  lateDays: number | null;
  /** working on a project with no phone WhatsApp can reach: his payment messages don't reach him (piece 4a) */
  noPhone: boolean;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
// money owed late first, then what changed his work (Sara, Dec 2026)
const RANK: Record<string, number> = { due: 0, late: 1, review: 2 };
const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** `today` = the Riyadh day (yyyy-mm-dd) */
export function subListRows(data: Pick<SubcontractorsData, "subs" | "agreements" | "allProjects">, today: string = riyadhDay(new Date().toISOString())): SubListRow[] {
  const rows = data.subs.map((s): SubListRow => {
    const own = data.agreements.filter((g) => g.subcontractor_id === s.id);
    const t = subTotals(own);
    const review = own.find((g) => g.status === "active" && g.review)?.review ?? null;
    let dueSince: string | null = null;
    for (const g of own) {
      if (g.schedule !== "stages" || !g.dues?.length) continue;
      const paid = g.payments.reduce((a, p) => a + p.amount, 0);
      dueStates(g.dues, paid).forEach((st, i) => {
        // the Riyadh day it fell due (a due at 01:30 Riyadh is that day, not UTC's day before — Munira)
        const due = g.dues![i].due_at;
        const at = due ? riyadhDay(due) : null;
        if (st === "due" && at && (!dueSince || at < dueSince)) dueSince = at;
      });
    }
    // late (Munira, Dec 2026): his oldest work the payments haven't covered yet — first in, first paid —
    // over his weekly / by-progress agreements (closed ones too: the money is still his), only while he is owed
    let lateDays: number | null = null;
    if (t.due > 0.005) {
      const plain = own.filter((g) => g.schedule !== "stages");
      let paid = plain.reduce((a, g) => a + g.payments.reduce((b, p) => b + p.amount, 0), 0);
      const work = plain
        .flatMap((g) => g.work.map((w) => ({ day: w.work_date, amount: w.amount, after: LATE_AFTER[g.schedule as keyof typeof LATE_AFTER] })))
        .sort((a, b) => a.day.localeCompare(b.day));
      // every work not covered counts: a by-progress one under 14 days never hides a weekly one past 7 (Munira)
      for (const w of work) {
        if (paid >= w.amount - 0.005) {
          paid -= w.amount;
          continue;
        }
        paid = 0;
        const days = daysBetween(w.day, today);
        if (days >= w.after && (lateDays == null || days > lateDays)) lateDays = days;
      }
    }
    // a member limited to some projects: «no agreements» would be wrong — none in HIS projects
    // money owed comes first, a stopped subcontractor's too (Munira)
    const flag: SubListFlag = dueSince
      ? "due"
      : lateDays != null
        ? "late"
        : !s.is_active
          ? "stopped"
          : review
            ? "review"
            : own.length === 0
              ? (data.allProjects === false ? "noneHere" : "none")
              : null;
    return {
      id: s.id, number: s.number, name: s.name, phone: s.phone, active: s.is_active,
      projects: own.filter((g) => g.status === "active").length,
      earned: t.earned, paid: t.paid, balance: t.due, flag, review, dueSince, lateDays,
      // working on a project, or still owed money (his «paid» message goes to it too — Sara)
      noPhone: s.is_active && (own.some((g) => g.status === "active") || t.due > 0.005) && !waReachable(s.phone),
    };
  });
  // stopped and settled go last; a stopped one still owed money stays among the others (Munira)
  const settledStop = (r: SubListRow) => Number(!r.active && r.balance <= 0.005);
  return rows.sort(
    (a, b) =>
      settledStop(a) - settledStop(b) ||
      (RANK[a.flag ?? ""] ?? (a.noPhone ? 3 : 9)) - (RANK[b.flag ?? ""] ?? (b.noPhone ? 3 : 9)) ||
      b.balance - a.balance ||
      a.name.localeCompare(b.name, "ar"),
  );
}

/** the list's header: what we owe them (positive balances only — the cash-flow rule), work done, paid */
export function subListTotals(rows: SubListRow[]) {
  return {
    owed: r2(rows.reduce((a, r) => a + Math.max(0, r.balance), 0)),
    /** what they hold of ours in advance (said apart: never netted against what another is owed) */
    ahead: r2(rows.reduce((a, r) => a + Math.max(0, -r.balance), 0)),
    earned: r2(rows.reduce((a, r) => a + r.earned, 0)),
    paid: r2(rows.reduce((a, r) => a + r.paid, 0)),
  };
}

export type SubListView = "all" | "owed" | "review" | "stopped";

const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

export function subListMatches(r: SubListRow, q: string) {
  // «055 333 4444» finds 0553334444: spaces are dropped from a number typed (Abdulaziz)
  const typed = digits(q).trim();
  const query = foldCity(/^[\d\s+-]+$/.test(typed) ? typed.replace(/\s/g, "") : typed);
  return !query || foldCity([r.name, r.number, r.phone ?? "", phoneForInput(r.phone)].join(" ")).includes(query);
}

/** chips: all (active) · owed something · to review · stopped */
export function subListFilter(rows: SubListRow[], view: SubListView, q: string) {
  // a search looks through every subcontractor, whatever the chip (Abdulaziz)
  if (q.trim()) return rows.filter((r) => subListMatches(r, q));
  return rows.filter((r) => {
    if (view === "stopped") return !r.active;
    // what we still owe a stopped subcontractor is never hidden
    if (view === "owed") return r.balance > 0.005;
    // no phone to reach him: one tap to fix, after the money (Sara)
    if (view === "review") return r.flag === "due" || r.flag === "late" || (r.active && r.review != null) || r.noPhone;
    if (!r.active) return r.balance > 0.005;
    return true;
  });
}
