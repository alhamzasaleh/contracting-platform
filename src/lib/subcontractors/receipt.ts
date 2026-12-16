/**
 * Piece 5أ (Abdulaziz's sheet, Dec 2026): the subcontractor's answer on a voucher from his page.
 * «استلمتها» is final; «ما وصلتني بعد» once, and he may confirm after it. Nothing about his money moves.
 */
export type ReceiptAck = { status: "received" | "reported"; received_at: string | null; reported_at: string | null; note: string | null; user_agent?: string | null };

/**
 * Vouchers issued from this moment are said «بانتظار تأكيده» to staff while he hasn't answered; older ones
 * can be confirmed all the same, without anyone asking (Riyadh midnight of the day the piece was published).
 */
export const SUB_RECEIPT_CUTOFF = "2026-12-17T00:00:00+03:00";

/** What a voucher line says about his answer: his confirmation, his report, still waiting (new vouchers only), or nothing. */
export function receiptState(createdAt: string | null | undefined, ack: ReceiptAck | null | undefined): "received" | "reported" | "awaiting" | null {
  if (ack?.status === "received") return "received";
  if (ack?.status === "reported") return "reported";
  if (receiptAsked(createdAt)) return "awaiting";
  return null;
}

/** Issued after the piece was published: his page asks him with two buttons; older ones get a small link (no pressing — Sara). */
export function receiptAsked(at: string | null | undefined): boolean {
  return !!at && new Date(at).getTime() >= new Date(SUB_RECEIPT_CUTOFF).getTime();
}

/**
 * The newest voucher he hasn't answered at all gets the one clay «استلمتها» on his page (never one he said
 * didn't reach him — Sara), among those he is asked about; the others are outline.
 */
export function newestUnanswered(payments: { number: string; paid_on: string; at?: string | null; ack?: ReceiptAck | null }[]): string | null {
  const open = payments.filter((p) => !p.ack && receiptAsked(p.at));
  if (!open.length) return null;
  return [...open].sort((a, b) => (a.paid_on === b.paid_on ? String(b.at ?? b.number).localeCompare(String(a.at ?? a.number)) : a.paid_on < b.paid_on ? 1 : -1))[0].number;
}

/** The database's refusals, in the page's words. */
export function receiptError(message: string): string {
  if (message.includes("already received")) return "subReceiptAlready";
  if (message.includes("already reported")) return "subReceiptReported";
  if (message.includes("invalid note")) return "subReceiptNote";
  if (message.includes("payment not found")) return "subReceiptNotFound";
  return "error";
}

/** «6:05 م» never splits from its time on a large font (Sara): a no-break space before the day-half mark. */
export const keepTime = (s: string) => s.replace(/\s+(?=(?:ص|م|AM|PM|am|pm)(?:$|[\s,،]))/g, "\u00a0");
