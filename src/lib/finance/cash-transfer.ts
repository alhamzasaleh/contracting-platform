/**
 * «سند تحويل داخلي» (TR-, cash sheet piece 1, Abdulaziz's sheet, Dec 2026): cash drawn from the bank into the
 * box, or deposited from the box into the bank. One side goes down by what the other goes up: the company's cash
 * total never moves. Pure rules shared by the screen and its tests; the database records (record_cash_transfer)
 * and the bank / box follow it (cash_movements kind `transfer`).
 */
export type TransferDirection = "to_cash" | "to_bank";
export type CashTransfer = {
  id: string;
  number: string;
  direction: TransferDirection;
  amount: number;
  moved_on: string;
  reason: string;
  reference: string | null;
  status: "live" | "cancelled";
  cancel_reason: string | null;
  cancelled_at: string | null;
  created_at: string;
};
export type TransferFilter = "all" | TransferDirection;
type Side = { now: number; on: string } | null;
export type SideAfter = { after: number; covered: boolean; negative: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;

export const TRANSFER_DIRECTIONS: readonly TransferDirection[] = ["to_cash", "to_bank"];

/** what each account gets: drawn from the bank (to_cash) = bank −, box +; deposited (to_bank) = the other way */
export function transferSigned(direction: TransferDirection, amount: number): { bank: number; cash: number } {
  return direction === "to_cash" ? { bank: -amount, cash: amount } : { bank: amount, cash: -amount };
}

/**
 * Each account's balance after the voucher. A day on or before an account's written balance day is already in
 * that balance (`covered`, nothing moves); `negative` warns, never blocks. null for an account never written.
 * `source` = the account the money leaves (its going below zero is confirmed in the dialog).
 */
export function transferAfter(
  sides: { bank: Side; box: Side },
  direction: TransferDirection,
  amount: number,
  day: string,
): { bank: SideAfter | null; box: SideAfter | null; source: "bank" | "cash" } {
  const signed = transferSigned(direction, amount);
  const one = (side: Side, delta: number): SideAfter | null => {
    if (!side) return null;
    const covered = day <= side.on;
    const after = covered ? side.now : r2(side.now + delta);
    return { after, covered, negative: after < -0.005 };
  };
  return { bank: one(sides.bank, signed.bank), box: one(sides.box, signed.cash), source: direction === "to_cash" ? "bank" : "cash" };
}

/** what cancelling a voucher does to each balance (null for a side whose written day already holds it) */
export function transferCancelEffect(t: CashTransfer, sides: { bank: Side; box: Side }): { bank: { now: number; after: number; negative: boolean } | null; box: { now: number; after: number; negative: boolean } | null } {
  const signed = transferSigned(t.direction, t.amount);
  // the same rule as recording (Sara): a balance going below zero is said in red and confirmed
  const one = (side: Side, delta: number) => {
    if (!side || t.moved_on <= side.on) return null;
    const after = r2(side.now - delta);
    return { now: side.now, after, negative: after < -0.005 };
  };
  return { bank: one(sides.bank, signed.bank), box: one(sides.box, signed.cash) };
}

/** the list: newest first */
export function filterTransfers(list: readonly CashTransfer[], way: TransferFilter, year: string | "all"): CashTransfer[] {
  return list
    .filter((t) => (way === "all" ? true : t.direction === way))
    .filter((t) => year === "all" || t.moved_on.startsWith(`${year}-`))
    .slice()
    .sort((a, b) => b.moved_on.localeCompare(a.moved_on) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}

/** the years that have vouchers, newest first, with this year always offered */
export function transferYears(list: readonly CashTransfer[], thisYear: string): string[] {
  return [...new Set([thisYear, ...list.map((t) => t.moved_on.slice(0, 4))])].sort().reverse();
}

/** the live vouchers' totals per direction (the list's head, following its filters) */
export function transferTotals(list: readonly CashTransfer[]): { to_cash: number; to_bank: number } {
  const sum = (d: TransferDirection) => r2(list.filter((t) => t.status === "live" && t.direction === d).reduce((a, t) => a + t.amount, 0));
  return { to_cash: sum("to_cash"), to_bank: sum("to_bank") };
}

/** the Riyadh day a voucher was cancelled (the printed voucher's rule; Munira: never the UTC date) */
export function cancelledDay(cancelledAt: string): string {
  return new Date(new Date(cancelledAt).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}
