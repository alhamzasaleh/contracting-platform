/**
 * A warranty request forwarded to the subcontractor who did the works
 * (piece 4هـ-1): the database's refusals as the screens name them, and the
 * rules both sides read.
 */

const FORWARD_ERRORS: [string, string][] = [
  ["phone in the text", "forwardPhone"],
  ["no live link", "forwardNoLink"],
  ["already forwarded", "forwardAlready"],
  ["subcontractor not on this project", "forwardNotOnProject"],
  ["warranty ended", "forwardWarrantyEnded"],
  ["request not covered", "forwardNotCovered"],
  ["request not open", "forwardNotOpen"],
  ["photo not of the request", "invalid"],
  ["not allowed", "noAccess"],
];

export function forwardError(message: string | undefined): string {
  return FORWARD_ERRORS.find(([m]) => message?.includes(m))?.[1] ?? "error";
}

/** The subcontractor's answers refused by the database, as his page names them. */
const ANSWER_ERRORS: [string, string][] = [
  ["already answered", "subAnswered"],
  ["forward not accepted", "subNotAccepted"],
  ["visit day before today", "subVisitPast"],
  ["a reason is required", "subReasonNeeded"],
  ["forward not found", "subForwardGone"],
  ["photo not his", "invalid"],
];
export function answerError(message: string | undefined): string {
  return ANSWER_ERRORS.find(([m]) => message?.includes(m))?.[1] ?? "error";
}

export type ForwardStatus = "sent" | "accepted" | "declined" | "done" | "withdrawn";

/** A forward still with him (the request can't go to anyone else meanwhile). */
export const forwardLive = (s: ForwardStatus) => s === "sent" || s === "accepted" || s === "done";

/**
 * Whether «تحويل للمقاول» is offered on a request: still open, covered by the
 * warranty (the company pays — that is what his warranty is for), warranty
 * running, someone to forward to, nothing live with a subcontractor already.
 */
export function canForward(r: { status: string; covered: boolean | null; warrantyActive?: boolean; forwardTo?: unknown[]; forwards?: { status: ForwardStatus }[] }) {
  return (r.status === "open" || r.status === "in_progress") && r.covered !== false && !!r.warrantyActive
    && (r.forwardTo?.length ?? 0) > 0 && !(r.forwards ?? []).some((f) => forwardLive(f.status));
}

/*
 * A phone number in any form: the client's phone never goes to the subcontractor (Munira's review). Mirrors the
 * database's private.text_has_phone: Arabic / Persian digits read, spaces / dashes / dots / brackets between
 * digits dropped, then nine digits in a row.
 */
const DIGITS = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
const latin = (t: string) => t.replace(/[٠-٩۰-۹]/g, (d) => String(DIGITS.indexOf(d) % 10));
const joined = (t: string) => latin(t).replace(/([0-9])[\s.()-]+(?=[0-9])/g, "$1");
export const textHasPhone = (t: string) => /[0-9]{9,}/.test(joined(t));

/** the client's words without any phone number in them (the dialog's starting text) */
export function withoutPhones(t: string): string {
  if (!textHasPhone(t)) return t;
  // a run of digits (with separators, + / 00 prefixes) that holds nine digits or more is taken out
  return t
    .replace(/\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹\s.()-]{7,}[0-9٠-٩۰-۹]/g, (m) => (/[0-9]{9,}/.test(joined(m)) ? "" : m))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([،,.])/g, "$1")
    .trim();
}
