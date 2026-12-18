/*
 * Custody vouchers (cash sheet piece 3, Abdulaziz): «سند صرف عهدة» for a top-up, «سند استرداد عهدة» for a return,
 * numbered CU- by the database, the holder's balance before it frozen when recorded.
 */

/** the holder's balance after the voucher */
export function custodyAfter(kind: "topup" | "return", before: number, amount: number): number {
  return Math.round((kind === "topup" ? before + amount : before - amount) * 100) / 100;
}

/** the part of a top-up that reimburses what he fronted from his own pocket (his balance before was negative) */
export function reimbursedPart(kind: "topup" | "return", before: number, amount: number): number {
  if (kind !== "topup" || before >= 0) return 0;
  return Math.round(Math.min(amount, -before) * 100) / 100;
}

/**
 * Cancelling a voucher (the owner): the holder's balance once it's gone, and which written balances (bank / box)
 * it was dated on or before — those figures already hold it and don't change (warned, never refused).
 */
export function cancelCustodyEffect(
  v: { kind: "topup" | "return"; amount: number; entry_date: string; cash_side: "bank" | "cash" | null },
  holderBalance: number,
  written: { bank: string | null; box: string | null },
): { after: number; covered: ("bank" | "box")[] } {
  const after = Math.round((v.kind === "topup" ? holderBalance - v.amount : holderBalance + v.amount) * 100) / 100;
  const side = v.cash_side === "cash" ? "box" : "bank";
  const day = written[side];
  return { after, covered: day && v.entry_date <= day ? [side] : [] };
}

/** the database's refusals, in the screen's words */
export function custodyVoucherError(message: string): string | null {
  if (message.includes("voucher cancelled")) return "custodyCancelled";
  if (message.includes("already cancelled")) return "ownerAlreadyCancelled";
  if (message.includes("reason required")) return "reasonShort";
  if (message.includes("sent to qoyod")) return "custodySentQoyod";
  return null;
}
