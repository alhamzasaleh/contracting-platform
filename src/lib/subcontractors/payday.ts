/**
 * Subcontractors' payday (piece 4d, Abdulaziz's sheet; Saleh, Dec 2026: Thursday). Pure.
 *
 * A work line is due from the later of its date and the Riyadh day it was recorded (work entered late
 * with an old date is never late on its first day); it is paid on the first payday strictly after that
 * (the week closes the day before the payday: work due on the payday itself waits a week). Payments cover
 * his lines oldest first (by payday, then work date) over every project the viewer sees; what is left of a
 * line is owed on its payday, late from the day after it. The database mirrors this in
 * `private.sub_payday_state` for the payday notice.
 */

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 0 = Sunday … 6 = Saturday (as `booking_settings.work_days`); Thursday by default */
export const DEFAULT_SUB_PAYDAY = 4;

const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** the first `weekday` strictly after `day` (yyyy-mm-dd) */
export function nextPayday(day: string, weekday: number): string {
  const t = at(day);
  const dow = new Date(t).getUTCDay();
  const ahead = ((weekday - dow + 7) % 7) || 7;
  return iso(t + ahead * DAY);
}

export type PayLine = { /** the work's own date */ day: string; /** the Riyadh day it was recorded */ recorded: string; amount: number };

export type SubPayState = {
  /** earned − paid when positive, else 0 */
  owed: number;
  /** uncovered work whose payday passed: since its oldest payday, days late, amount */
  late: { since: string; days: number; amount: number } | null;
  /** the nearest payday still ahead (today included) and what is owed on it */
  next: { payday: string; amount: number } | null;
  /** every uncovered amount on its payday (late ones on their own, past, payday), oldest first */
  flows: { payday: string; amount: number }[];
};

/** `paid` = everything paid to him over the same projects; `today` = the Riyadh day */
export function subPayState(work: PayLine[], paid: number, weekday: number, today: string): SubPayState {
  const lines = work
    .map((w) => ({ day: w.day, payday: nextPayday(w.day > w.recorded ? w.day : w.recorded, weekday), amount: w.amount }))
    .sort((a, b) => a.payday.localeCompare(b.payday) || a.day.localeCompare(b.day));
  const earned = lines.reduce((a, l) => a + l.amount, 0);
  if (earned - paid <= 0.005) return { owed: 0, late: null, next: null, flows: [] };
  let left = paid;
  const byDay = new Map<string, number>();
  for (const l of lines) {
    const covered = Math.min(left, l.amount);
    left -= covered;
    const rest = l.amount - covered;
    if (rest > 0.005) byDay.set(l.payday, (byDay.get(l.payday) ?? 0) + rest);
  }
  const flows = [...byDay].map(([payday, amount]) => ({ payday, amount: r2(amount) })).sort((a, b) => a.payday.localeCompare(b.payday));
  const past = flows.filter((f) => f.payday < today);
  const ahead = flows.filter((f) => f.payday >= today);
  return {
    owed: r2(earned - paid),
    late: past.length ? { since: past[0].payday, days: Math.round((at(today) - at(past[0].payday)) / DAY), amount: r2(past.reduce((a, f) => a + f.amount, 0)) } : null,
    next: ahead.length ? ahead[0] : null,
    flows,
  };
}

/**
 * A work line's increases (Abdulaziz's decision, Dec 2026): each INCREASE of its amount after it was recorded
 * is a new obligation known on the Riyadh day of the increase (never late on its first day); a decrease
 * takes off the newest increases first, then the line's own part. `a` = amount, `d` = the day it became
 * known. The line's own part = amount − Σ increases, dated by when it was recorded. The database keeps them
 * in `subcontractor_work.raises` (trigger `private.sub_work_raises`, the same rule).
 */
export type WorkRaise = { a: number; d: string };

export function workRaises(raises: WorkRaise[] | null, oldAmount: number, newAmount: number, today: string): WorkRaise[] {
  const out = (raises ?? []).map((p) => ({ ...p }));
  const delta = r2(newAmount - oldAmount);
  if (delta > 0.005) return [...out, { a: delta, d: today }];
  let cut = -delta;
  for (let i = out.length - 1; i >= 0 && cut > 0.005; i--) {
    const take = Math.min(cut, out[i].a);
    out[i].a = r2(out[i].a - take);
    cut = r2(cut - take);
  }
  return out.filter((p) => p.a > 0.005);
}

/** a work row as pay lines: its own part on the day it was recorded, then each increase on its own day */
export function payLines(w: { work_date: string; recorded?: string | null; amount: number; raises?: WorkRaise[] | null }): PayLine[] {
  const recorded = w.recorded ?? w.work_date;
  const raises = (w.raises ?? []).map((p) => ({ day: w.work_date, recorded: p.d, amount: Number(p.a) }));
  const own = r2(w.amount - raises.reduce((s, p) => s + p.amount, 0));
  return [{ day: w.work_date, recorded, amount: own }, ...raises].filter((l, i) => i === 0 || l.amount > 0.005);
}

/** the database's `raises` (jsonb) as increases; anything malformed is none */
export function workRaisesOf(v: unknown): WorkRaise[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((p) => (p && typeof p === "object" && Number.isFinite(Number((p as WorkRaise).a)) && typeof (p as WorkRaise).d === "string"
    ? [{ a: Number((p as WorkRaise).a), d: (p as WorkRaise).d }] : []));
}
