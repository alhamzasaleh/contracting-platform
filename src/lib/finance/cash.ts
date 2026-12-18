/**
 * Bank and box balances that follow the money (owner, Nov 2026). The owner types each balance as
 * it stood at the end of a day (from the bank statement / counting the box); every amount the app
 * recorded after that day is added or taken off: receipts in, supplier / subcontractor / payroll /
 * reward / refund payments out, petty-cash top-ups from the bank into the box (as Qoyod books them:
 * the box holds the custody given to staff), their expenses out of the box. Pure, no I/O.
 */

export type CashAccount = "bank" | "cash";
export type CashMoveKind = "receipt" | "purchase" | "subcontractor" | "reward" | "refund" | "payroll" | "advance" | "other" | "petty_topup" | "petty_return" | "petty_expense" | "vat_refund" | "sub_refund" | "owner" | "transfer";
/** one recorded movement: + in, − out; `number` is null when the viewer can't see its project */
export type CashMove = { day: string; account: CashAccount; amount: number; kind: CashMoveKind; number: string | null };
export type CashSide = { opening: number; on: string; inflow: number; outflow: number; now: number; moves: CashMove[] };
/** `unboxed`: before the box's balance is entered, its movements since the bank's day (left out of the total — said, never silent) */
export type CashPosition = { bank: CashSide; box: CashSide | null; total: number; unboxed: { inflow: number; outflow: number } | null };

const r2 = (x: number) => Math.round(x * 100) / 100;

function side(account: CashAccount, typed: { amount: number; on: string }, moves: readonly CashMove[]): CashSide {
  // the typed balance is the end of its day: only later movements change it
  const after = moves.filter((m) => m.account === account && m.day > typed.on).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const inflow = r2(after.filter((m) => m.amount > 0).reduce((s, m) => s + m.amount, 0));
  const outflow = r2(-after.filter((m) => m.amount < 0).reduce((s, m) => s + m.amount, 0));
  return { opening: r2(typed.amount), on: typed.on, inflow, outflow, now: r2(typed.amount + inflow - outflow), moves: after };
}

export function cashPosition(typed: { bank: { amount: number; on: string }; box: { amount: number; on: string } | null }, moves: readonly CashMove[]): CashPosition {
  const bank = side("bank", typed.bank, moves);
  const box = typed.box ? side("cash", typed.box, moves) : null;
  const loose = typed.box ? null : side("cash", { amount: 0, on: typed.bank.on }, moves);
  const unboxed = loose && loose.moves.length ? { inflow: loose.inflow, outflow: loose.outflow } : null;
  return { bank, box, total: r2(bank.now + (box?.now ?? 0)), unboxed };
}

/** Where a movement opens, for this viewer (the page's own permission), else nothing. */
export function moveHref(m: CashMove, can: { purchases: boolean; finance: boolean; hr: boolean; projects: boolean; owner?: boolean }): string | null {
  const n = m.number ? encodeURIComponent(m.number) : null;
  switch (m.kind) {
    case "receipt":
      return n && can.finance ? `/print/receipts/${n}` : null;
    case "purchase":
      return n && can.purchases ? `/purchases/${n}` : null;
    case "subcontractor":
      return n && can.finance && can.purchases ? `/print/sub-payments/${n}` : null;
    case "sub_refund":
      // money a subcontractor gave back (piece 5ج-1): its receipt voucher, read like his payment vouchers
      return n && can.finance && can.purchases ? `/print/sub-receipts/${n}` : null;
    case "reward":
      return n && can.finance ? `/print/payment-vouchers/${n}` : null;
    case "refund":
      return n && can.projects ? `/print/measurements/${n}` : null;
    case "payroll":
      return can.hr && n ? `/print/payroll/${n}` : null;
    case "advance":
      return can.hr ? "/team/payroll" : null;
    case "other":
      return null;
    case "owner":
      // the owner's own money (piece 5د-1): its number reaches the owner only, who opens «جاري المالك»
      return n && can.owner ? "/reports?tab=owner" : null;
    case "transfer":
      // money moved between the bank and the box (TR-): its printed voucher
      return n && can.finance ? `/print/cash-transfers/${n}` : null;
    case "vat_refund":
      return can.finance && can.purchases ? "/reports?tab=vat" : null;
    case "petty_topup":
    case "petty_return":
    case "petty_expense":
      return can.purchases ? "/purchases/petty-cash" : null;
  }
}
