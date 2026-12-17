/**
 * The owner's own money in and out of the company, «جاري المالك» (piece 5د-1, Abdulaziz's sheet, Dec 2026).
 * Pure rules shared by the screen and its tests; the database holds the same (private.owner_advances_due,
 * record_owner_movement): what he owes = live advances − live repayments, the oldest advance paid back first.
 */
/** «08/12/2026» for a yyyy-mm-dd day — an advance's day in its reminders (Munira, 5د-2: the year always shown,
 *  reminders run past the year's end); "" for anything else, so a bad value never breaks a text */
export function ownerReminderDay(v: unknown): string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : "";
}

export type OwnerKind = "drawing" | "advance" | "repay" | "deposit";
export type OwnerMove = {
  id: string;
  number: string;
  kind: OwnerKind;
  account: "bank" | "cash";
  amount: number;
  moved_on: string;
  reference: string | null;
  note: string | null;
  due_on: string | null;
  status: "live" | "cancelled";
  cancel_reason: string | null;
  created_at: string;
};
export type OwnerAdvance = { number: string; moved_on: string; due_on: string | null; amount: number; left: number };
export type OwnerFilter = "all" | "drawing" | "advance" | "deposit";

const r2 = (n: number) => Math.round(n * 100) / 100;
const live = (m: OwnerMove) => m.status === "live";
const byDay = (a: OwnerMove, b: OwnerMove) => a.moved_on.localeCompare(b.moved_on) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

export const OWNER_KINDS: readonly OwnerKind[] = ["drawing", "advance", "repay", "deposit"];

/** money out of the company is −, back in is + */
export function ownerSigned(kind: OwnerKind, amount: number): number {
  return kind === "drawing" || kind === "advance" ? -amount : amount;
}

/** what each live advance still owes, the oldest paid back first */
export function ownerAdvances(moves: readonly OwnerMove[]): { owed: number; open: OwnerAdvance[] } {
  let back = moves.filter((m) => live(m) && m.kind === "repay").reduce((s, m) => s + m.amount, 0);
  const open: OwnerAdvance[] = [];
  for (const a of moves.filter((m) => live(m) && m.kind === "advance").sort(byDay)) {
    const paid = Math.min(a.amount, back);
    back = r2(back - paid);
    const left = r2(a.amount - paid);
    if (left > 0.005) open.push({ number: a.number, moved_on: a.moved_on, due_on: a.due_on, amount: a.amount, left });
  }
  return { owed: r2(open.reduce((s, a) => s + a.left, 0)), open };
}

/** a repayment above what he owes is refused (the rest is a deposit) */
export function repayError(moves: readonly OwnerMove[], amount: number): { owed: number } | null {
  const { owed } = ownerAdvances(moves);
  return amount > owed + 0.005 ? { owed } : null;
}

/** the year's totals of live movements, by the voucher's day */
export function ownerYear(moves: readonly OwnerMove[], year: string | "all"): Record<OwnerKind, number> {
  const t: Record<OwnerKind, number> = { drawing: 0, advance: 0, repay: 0, deposit: 0 };
  for (const m of moves) if (live(m) && (year === "all" || m.moved_on.startsWith(`${year}-`))) t[m.kind] = r2(t[m.kind] + m.amount);
  return t;
}

/**
 * The account's balance after this movement: a day on or before the typed balance's day is already in it
 * (`covered`, nothing moves); `negative` warns, never blocks. null when the account has no typed balance.
 */
export function ownerAfter(side: { now: number; on: string } | null, kind: OwnerKind, amount: number, day: string): { after: number; covered: boolean; negative: boolean } | null {
  if (!side) return null;
  const covered = day <= side.on;
  const after = covered ? side.now : r2(side.now + ownerSigned(kind, amount));
  return { after, covered, negative: after < -0.005 };
}

/**
 * What cancelling a voucher does (Sara, 5د-1): its account's balance before and after (null when its day is in the
 * typed balance, or no balance was typed — nothing moves on screen), and what he owes before and after for an
 * advance / repayment.
 */
export function ownerCancelEffect(
  moves: readonly OwnerMove[],
  m: OwnerMove,
  side: { now: number; on: string } | null,
): { balance: { now: number; after: number } | null; owed: { now: number; after: number } | null } {
  const balance = side && m.moved_on > side.on ? { now: side.now, after: r2(side.now - ownerSigned(m.kind, m.amount)) } : null;
  const owed = m.kind === "advance" || m.kind === "repay"
    ? { now: ownerAdvances(moves).owed, after: ownerAdvances(moves.filter((x) => x.id !== m.id)).owed }
    : null;
  return { balance, owed };
}

/** the list: newest first; «advance» shows advances and their repayments */
export function filterOwner(moves: readonly OwnerMove[], kind: OwnerFilter, year: string | "all"): OwnerMove[] {
  return moves
    .filter((m) => (kind === "all" ? true : kind === "advance" ? m.kind === "advance" || m.kind === "repay" : m.kind === kind))
    .filter((m) => year === "all" || m.moved_on.startsWith(`${year}-`))
    .slice()
    .sort((a, b) => byDay(b, a));
}

/** the years that have movements, newest first, with this year always offered */
export function ownerYears(moves: readonly OwnerMove[], thisYear: string): string[] {
  return [...new Set([thisYear, ...moves.map((m) => m.moved_on.slice(0, 4))])].sort().reverse();
}
