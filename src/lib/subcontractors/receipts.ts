/**
 * Money a subcontractor gives back (piece 5ج-1, Abdulaziz's sheet) — the rules the screens share with the
 * database's record_sub_receipt. Pure, no I/O.
 *   * on one agreement we are owed: paid (net of earlier receipts) + approved repair deductions − his work
 *   * and never more than we are owed over his whole account (Saleh: «نقداً فقط إذا ما بقي له شي»)
 */
import { paidOf, takenOf } from "@/lib/subcontractors/statement";

const r2 = (x: number) => Math.round(x * 100) / 100;

type Ag = { work: { amount: number }[]; payments: { amount: number }[]; backcharges?: { amount: number; status: string }[]; receipts?: { amount: number; status: string }[] };

/** what we hold of his on one agreement (≥ 0) */
export function owedUsOn(g: Ag): number {
  return r2(Math.max(0, paidOf([g]) + takenOf([g]) - g.work.reduce((a, w) => a + w.amount, 0)));
}

/** what we hold of his over every agreement the viewer sees (≥ 0): his other projects' dues come off it */
export function owedUsOverall(agreements: Ag[]): number {
  const earned = agreements.reduce((a, g) => a + g.work.reduce((b, w) => b + w.amount, 0), 0);
  return r2(Math.max(0, paidOf(agreements) + takenOf(agreements) - earned));
}

/** the most a receipt on this agreement may be: what it holds, within his whole account */
export function receiptMax(g: Ag, all: Ag[]): number {
  return r2(Math.min(owedUsOn(g), owedUsOverall(all)));
}

/**
 * The agreement a «سند قبض» starts on: the one holding most of his money, while he owes us overall.
 * Null = nothing to receive (the button is hidden).
 */
export function receiptTarget<G extends Ag>(agreements: G[]): G | null {
  if (owedUsOverall(agreements) <= 0.005) return null;
  const best = agreements.map((g) => ({ g, v: owedUsOn(g) })).filter((x) => x.v > 0.005).sort((a, b) => b.v - a.v)[0];
  return best?.g ?? null;
}

/** what a receipt settles, as the database decides it: money paid ahead of his work, else a repair cost */
export function receiptAbout(g: Ag): "refund" | "repair" {
  return paidOf([g]) - g.work.reduce((a, w) => a + w.amount, 0) > 0.005 ? "refund" : "repair";
}

/** the database's refusals of a receipt → the screen's message key (null = not one of them) */
export function receiptError(message: string): "receiptOverAll" | "receiptOverHere" | "receiptOverDay" | "futureDate" | "receiptKeyChanged" | "invalid" | "subReceiptAlreadyCancelled" | "receiptRelied" | null {
  if (message.includes("more than he owes us")) return "receiptOverAll";
  if (message.includes("more than owed that day")) return "receiptOverDay";
  if (message.includes("a payment relies on it")) return "receiptRelied";
  if (message.includes("more than owed here")) return "receiptOverHere";
  if (message.includes("future date")) return "futureDate";
  if (message.includes("key changed")) return "receiptKeyChanged";
  if (/invalid (amount|method|reference|proof file)/.test(message)) return "invalid";
  if (message.includes("already cancelled")) return "subReceiptAlreadyCancelled";
  return null;
}

export const SUB_RECEIPT_RE = /^SR-\d{4}-\d{3,6}$/;
