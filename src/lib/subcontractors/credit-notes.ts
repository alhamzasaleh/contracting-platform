/**
 * A subcontractor's credit note (piece 5ج-2, Abdulaziz's sheet) — the rules the screens share with the
 * database's record_sub_credit_note. Pure, no I/O. What is expected is the database's
 * (`private.sub_credit_expected`, read through `sub_credits_expected`): the screens never work it out.
 */

const r2 = (x: number) => Math.round(x * 100) / 100;

export type CreditInvoice = { id: string; number: string; invoice_number?: string | null; vat?: number; invoice_date?: string | null; paid_on: string };
type Note = { payment_id: string; vat: number; removed: boolean };

/** his invoices on the agreement a note may lower: with his number and VAT, less the notes already on each */
export function creditInvoices<P extends CreditInvoice>(payments: P[], notes: Note[] = []): (P & { left: number })[] {
  return payments
    .filter((p) => !!p.invoice_number && (p.vat ?? 0) > 0)
    .map((p) => ({ ...p, left: r2((p.vat ?? 0) - notes.filter((n) => !n.removed && n.payment_id === p.id).reduce((a, n) => a + n.vat, 0)) }))
    .filter((p) => p.left > 0.005);
}

/** the dialog's start: the VAT expected, its amount before VAT at the rate (the database's own split) */
export function creditPrefill(vat: number, rate: number): { net: number; vat: number } {
  return { vat: r2(vat), net: rate > 0 ? r2((vat * 100) / rate) : 0 };
}

/** the VAT his amount carries at the rate, and whether a typed VAT fits it (the database allows a halala) */
export function creditVatFits(net: number, vat: number, rate: number): boolean {
  return Math.abs(vat - r2((net * rate) / 100)) <= 0.01 + 1e-9;
}

/** the database's refusals of a note → the screen's message key and the amount it names, if any */
export function creditNoteError(message: string): { key: CreditErrorKey; amount?: number } | null {
  const amount = (m: RegExpMatchArray | null) => (m ? Number(m[1]) : undefined);
  if (message.includes("more than expected")) return { key: "creditOverExpected", amount: amount(message.match(/more than expected:([\d.]+)/)) };
  if (message.includes("more than the invoice")) return { key: "creditOverInvoice", amount: amount(message.match(/more than the invoice:([\d.]+)/)) };
  if (message.includes("nothing expected")) return { key: "creditNothing" };
  if (message.includes("not registered")) return { key: "creditNotRegistered" };
  if (message.includes("vat rate")) return { key: "creditVatRate" };
  if (message.includes("invalid date")) return { key: "creditDate" };
  if (message.includes("number taken")) return { key: "creditNumberTaken" };
  if (message.includes("invalid invoice")) return { key: "creditInvoice" };
  if (message.includes("key changed")) return { key: "receiptKeyChanged" };
  if (message.includes("already removed")) return { key: "creditAlreadyRemoved" };
  if (message.includes("note in a closed quarter")) return { key: "creditClosedQuarter" };
  if (message.includes("reason required")) return { key: "reasonShort" };
  if (/invalid (amount|number|file)/.test(message)) return { key: "invalid" };
  return null;
}
export type CreditErrorKey =
  | "creditOverExpected" | "creditOverInvoice" | "creditNothing" | "creditNotRegistered" | "creditVatRate" | "creditDate"
  | "creditNumberTaken" | "creditInvoice" | "receiptKeyChanged" | "creditAlreadyRemoved" | "creditClosedQuarter" | "reasonShort" | "invalid";
