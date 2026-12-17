import type { InvoiceParty } from "@/lib/supabase/database.types";
import { paymentDue } from "@/lib/contracts";

/** An invoice as shown on screens and documents (amounts as numbers; paid from the payment it bills). */
export type InvoiceDoc = {
  number: string; kind: "tax" | "simple"; issue_date: string; due_date: string; description: string;
  seller: InvoiceParty; buyer: InvoiceParty; subtotal: number; vat_percent: number; vat: number; total: number; paid: number;
  contract: string;
  /** the contract's service — «items» = a work order (no contract) */
  service?: string | null;
  /** the project's name (the contract's title) */
  project?: string | null;
  /** issue time (for the ZATCA QR) */
  created_at?: string;
  /** credit notes issued against it (a signed measurement took part of it off) */
  credited?: number;
  /** «subcontractor» = ours to a subcontractor for a repair deduction, settled by offset (piece 4هـ-3); absent = a client's */
  party?: "client" | "subcontractor";
  /** the contract payment it bills (its place in the schedule and when it is due); null / absent for an addendum */
  payment?: InvoicePayment | null;
};
/** count: how many payments the schedule has (null in lists — only an invoice's own page reads it) */
/** `service`: the contract's — a work order (items) is due on accepting the quote, never «signing the contract» */
/** `supply`: an items order supplied only (no installation) — its last payment is due «عند الاستلام» */
export type InvoicePayment = { seq: number; count: number | null; label: string; due_event: string | null; kind: string | null; service?: string | null; supply?: boolean };

export type InvoiceLineTexts = {
  payment: (n: number, count: number | null) => string;
  measurement: string;
  eventName: (e: string) => string;
  eventDue: (e: string, service?: string | null) => string;
  due: (when: string) => string;
  /** «عند استلام مرحلة …» */
  stageDue: (stage: string) => string;
};

/**
 * The invoice's line for a contract payment (owner, Dec 2026), as the contract's schedule says it:
 * «الدفعة 1 من 4» + «الأولى — تستحق عند توقيع العقد». A payment due on other terms («أخرى») shows its
 * own wording as typed; the measurement settlement its own name. Used by the document, the lists,
 * the client page and the official invoice sent to Qoyod.
 */
export function invoiceLine(p: InvoicePayment, x: InvoiceLineTexts): { title: string; sub: string | null; line: string } {
  if (p.kind === "measurement") return { title: x.measurement, sub: null, line: x.measurement };
  const d = paymentDue({ label: p.label, due_event: p.due_event }, x.eventName, (s) => x.due(x.stageDue(s)));
  const title = x.payment(p.seq, p.count);
  const sub = d.event ? [d.name, x.due(x.eventDue(p.service === "items" && p.supply && d.event === "handover" ? "handoverSupply" : d.event, p.service))].filter(Boolean).join(" · ") : d.text;
  return { title, sub, line: sub ? `${title} · ${sub}` : title };
}

/** The Arabic texts (Qoyod's official invoice is written in Arabic whatever the user's language). */
export function arabicInvoiceTexts(m: { invoice: Record<string, string>; contract: Record<string, string>; items: Record<string, string> }): InvoiceLineTexts {
  const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
  return {
    payment: (n, count) => (count ? fill(m.invoice.itemPayment, { n, count }) : fill(m.invoice.itemPaymentNo, { n })),
    measurement: m.invoice.itemMeasurement,
    eventName: (e) => m.contract[`event_${e}`] ?? e,
    eventDue: (e, service) => (service === "items" ? m.items[`on_${e}`] : undefined) ?? m.contract[`due_${e}`] ?? e,
    due: (when) => fill(m.invoice.dueWhen, { when }),
    stageDue: (stage) => fill(m.contract.due_stage, { stage }),
  };
}
export type InvoiceStatus = "paid" | "partial" | "overdue" | "due";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Paid on an invoice: what was received, or its whole amount once the payment is marked paid
 * (rows marked paid before amounts were recorded have no amount). */
export function invoicePaid(total: number, p: { amount: number; full: boolean } | undefined, credited = 0): number {
  if (!p) return 0;
  // paid in full = the invoice less what credit notes took off it
  return p.full ? Math.max(r2(total - credited), p.amount) : p.amount;
}

export function invoiceStatus(i: { total: number; paid: number; due_date: string; credited?: number }, today: string): InvoiceStatus {
  if (i.paid + (i.credited ?? 0) >= i.total - 0.005) return "paid";
  if (i.due_date < today) return "overdue";
  return i.paid > 0.005 ? "partial" : "due";
}

export const invoiceRemaining = (i: { total: number; paid: number; credited?: number }) => Math.max(0, r2(i.total - i.paid - (i.credited ?? 0)));
