/**
 * A warranty request forwarded to the subcontractor who did the works
 * (piece 4هـ-1): the database's refusals as the screens name them, and the
 * rules both sides read.
 */

const FORWARD_ERRORS: [string, string][] = [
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
