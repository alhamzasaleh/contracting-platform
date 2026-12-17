/**
 * The short list of subcontractors (piece 3, Abdulaziz's sheet, Dec 2026): one line each, the ones
 * needing action first. Pure: the same figures as his card (`subTotals`) — earned less paid over the
 * projects the viewer sees; a cancelled voucher is in no list of payments, so it counts nowhere.
 */
import type { SubcontractorsData } from "@/lib/data/subcontractors";
import { waReachable } from "@/lib/validation/client-phone";
import { DEFAULT_SUB_PAYDAY, subPayState, type SubPayState } from "@/lib/subcontractors/payday";
import { riyadhDay } from "@/lib/inbox";
import { foldCity } from "@/lib/saudi-cities";
import { phoneForInput } from "@/lib/validation/client-phone";
import { subTotals } from "@/lib/subcontractors/statement";
import { creditSplit } from "@/lib/subcontractors";
import { payWarning, signState } from "@/lib/subcontractors/agreement";

/**
 * late = a payday passed with some of his work unpaid · due = he is owed on the next payday (piece 4d:
 * one weekday, Thursday by default — `subPayState`) · review = an addendum / measurement sheet changed his work
 */
export type SubListFlag = "review" | "due" | "late" | "stopped" | "none" | "noneHere" | null;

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
  /** below zero because of a repair cost taken off him, not money paid ahead: «لنا عنده» (piece 4هـ-2, case 5) */
  owesUs: boolean;
  /** below zero: paid beyond the work (an advance) and what deductions took past what he was owed (round 3) */
  credit: { ahead: number; owesUs: number };
  flag: SubListFlag;
  /** the AD- / MS- number to review */
  review: string | null;
  /** his paydays (piece 4d): late since a payday that passed, and the next payday's amount */
  pay: SubPayState;
  /** something of his is paid today (today is the payday): it needs action today */
  payToday: boolean;
  /** working on a project with no phone WhatsApp can reach: his payment messages don't reach him (piece 4a) */
  noPhone: boolean;
  /** the voucher he says never reached him (piece 5أ, Sara): a money dispute, needing action */
  reported: string | null;
  /** an agreement of his he wrote a comment on instead of signing (piece 5ب): needs action */
  agreementRemark: string | null;
  /** a running agreement awaiting his signature (piece 5ب): the last priority, never «needs action» by itself */
  unsigned: string | null;
  /** money of ours he holds with nothing of his running to take it from (piece 5ج-1, Sara): to collect, needs action */
  collect: boolean;
  /** his credit note is expected (piece 5ج-2): the VAT and the invoice to name; needs action, after the reviews */
  creditDue: { vat: number; invoice: string } | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
// late money first, then what is paid on the next payday, then what changed his work (piece 4d)
const RANK: Record<string, number> = { late: 0, due: 1, review: 2 };

/** `today` = the Riyadh day (yyyy-mm-dd); `payday` = the subcontractors' weekday (0 = Sunday) */
export function subListRows(data: Pick<SubcontractorsData, "subs" | "agreements" | "allProjects">, today: string = riyadhDay(new Date().toISOString()), payday: number = DEFAULT_SUB_PAYDAY): SubListRow[] {
  const rows = data.subs.map((s): SubListRow => {
    const own = data.agreements.filter((g) => g.subcontractor_id === s.id);
    const t = subTotals(own);
    const review = own.find((g) => g.status === "active" && g.review)?.review ?? null;
    // his paydays over every project the viewer sees, all schedules alike: oldest first (piece 4d)
    const pay = subPayState(
      own.flatMap((g) => g.work.map((w) => ({ day: w.work_date, recorded: w.recorded ?? w.work_date, amount: w.amount }))),
      // an approved repair deduction covers his oldest work like a payment (piece 4هـ-2)
      // money he gave back counts against it (piece 5ج-1): t.paid is net of it
      t.paid + t.taken,
      payday,
      today,
    );
    // a member limited to some projects: «no agreements» would be wrong — none in HIS projects
    // money owed comes first, a stopped subcontractor's too (Munira)
    const flag: SubListFlag = pay.late
      ? "late"
      : pay.next
        ? "due"
        : !s.is_active
          ? "stopped"
          : review
            ? "review"
            : own.length === 0
              ? (data.allProjects === false ? "noneHere" : "none")
              : null;
    // his newest live voucher he says never reached him (a later «استلمتها» closes it)
    const reported = own.flatMap((g) => g.payments).filter((p) => p.ack?.status === "reported")
      .sort((a, b) => (b.paid_on ?? "").localeCompare(a.paid_on ?? ""))[0]?.number ?? null;
    // his agreements' signature (piece 5ب): running ones only
    const running = own.filter((g) => g.status === "active");
    const agreementRemark = running.find((g) => signState(g.versions ?? []).state === "remark")?.number ?? null;
    const unsigned = running.find((g) => payWarning(g, g.versions ?? []) != null)?.number ?? null;
    // his credit notes expected (the database's rule, per agreement): summed, the first invoice named
    const credits = own.filter((g) => g.credit_due);
    const creditDue = credits.length ? { vat: r2(credits.reduce((a, g) => a + g.credit_due!.vat, 0)), invoice: credits[0].credit_due!.invoice_number } : null;
    return {
      creditDue,
      collect: t.due < -0.005 && !own.some((g) => g.status === "active"),
      reported,
      agreementRemark,
      unsigned,
      id: s.id, number: s.number, name: s.name, phone: s.phone, active: s.is_active,
      projects: own.filter((g) => g.status === "active").length,
      earned: t.earned, paid: t.paid, balance: t.due, owesUs: t.due < -0.005 && t.paid <= t.earned + 0.005, credit: creditSplit(t.earned, t.paid, t.taken), flag, review, pay, payToday: pay.next?.payday === today,
      // working on a project, or still owed money (his «paid» message goes to it too — Sara)
      noPhone: s.is_active && (own.some((g) => g.status === "active") || t.due > 0.005) && !waReachable(s.phone),
    };
  });
  // a voucher he says never reached him comes right after late money (Sara, 5أ)
  // his comment on an agreement right after the reviews; an agreement only awaiting his signature last (piece 5ب)
  // his credit note expected after them, before what only awaits his signature (piece 5ج-2)
  // money of ours to collect with nothing running to take it from right after his credit note (Sara, 5ج-1 round 2)
  const rank = (r: SubListRow) => Math.min(RANK[r.flag ?? ""] ?? (r.noPhone ? 3 : r.unsigned ? 8 : 9), r.reported ? 0.5 : 9, r.agreementRemark ? 2.5 : 9, r.creditDue ? 2.7 : 9, r.collect ? 2.8 : 9);
  // stopped and settled go last; a stopped one still owed money — or holding ours — stays among the others (Munira, Sara)
  const settledStop = (r: SubListRow) => Number(!r.active && Math.abs(r.balance) <= 0.005);
  return rows.sort(
    (a, b) =>
      settledStop(a) - settledStop(b) ||
      rank(a) - rank(b) ||
      b.balance - a.balance ||
      a.name.localeCompare(b.name, "ar"),
  );
}

/** the list's header: what we owe them (positive balances only — the cash-flow rule), work done, paid */
export function subListTotals(rows: SubListRow[]) {
  return {
    owed: r2(rows.reduce((a, r) => a + Math.max(0, r.balance), 0)),
    /** what they hold of ours in advance (said apart: never netted against what another is owed) */
    ahead: r2(rows.reduce((a, r) => a + r.credit.ahead, 0)),
    /** below zero because of repair deductions: money they owe us back, never «paid ahead» (Sara, 4هـ-2) */
    owesUs: r2(rows.reduce((a, r) => a + r.credit.owesUs, 0)),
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
    // late money, or his payday is today; what is paid next week isn't an action yet (piece 4d)
    if (view === "review") return r.flag === "late" || r.payToday || (r.active && r.review != null) || r.noPhone || r.reported != null || r.agreementRemark != null || r.creditDue != null || r.collect;
    if (!r.active) return r.balance > 0.005;
    return true;
  });
}
