/**
 * Piece 4ز: a maintenance request the warranty doesn't cover, priced to the client as additional works and
 * given to a subcontractor as a paid work order. Pure rules shared by the screen and its tests; the database
 * holds the same (private.sub_order_split, public.offer_sub_order).
 */

/** half a halala away from zero, as Postgres rounds numeric */
const pgRound2 = (x: number) => Math.sign(x) * Math.round(Number((Math.abs(x) * 100).toFixed(6))) / 100;

export type OrderStatus = "offered" | "accepted" | "declined" | "withdrawn";

/** His price as the agreement carries it → what he is paid (with his VAT when registered) and what it costs us:
 *  before his VAT only when we recover it (the company is VAT-registered), else all of it (= private.sub_order_split). */
export function orderSplit(amount: number, includesVat: boolean, registered: boolean, rate: number, companyRegistered = true): { net: number; vat: number; total: number; cost: number } {
  const out = (net: number, vat: number, total: number) => ({ net, vat, total, cost: companyRegistered ? net : total });
  if (!registered || rate <= 0) return out(pgRound2(amount), 0, pgRound2(amount));
  if (includesVat) {
    const net = pgRound2(amount / (1 + rate / 100));
    return out(net, pgRound2(amount - net), pgRound2(amount));
  }
  const vat = pgRound2((amount * rate) / 100);
  return out(pgRound2(amount), vat, pgRound2(amount + vat));
}

/** The order's margin on the client's price before VAT (null when the client's price is 0). */
export function orderMargin(clientNet: number, subNet: number): number | null {
  if (!(clientNet > 0)) return null;
  return ((clientNet - subNet) / clientNet) * 100;
}

/** What a request may do next: price it to the client, send that, order the subcontractor, or nothing. */
export function extraWorkStep(r: {
  covered: boolean; status: string; items?: boolean; warrantyActive?: boolean;
  addendum?: { status: string } | null; orders: { status: OrderStatus }[];
}): "price" | "approve" | "send" | "client" | "order" | "ordered" | "done" | null {
  if (r.covered || r.items) return null;
  const a = r.addendum;
  if (!a) return (r.status === "open" || r.status === "in_progress") && r.warrantyActive !== false ? "price" : null;
  if (a.status === "draft" || a.status === "pending_approval") return "approve";
  if (a.status === "approved") return "send";
  if (a.status === "sent") return "client";
  if (a.status !== "accepted") return null;
  if (r.orders.some((o) => o.status === "accepted")) return "done";
  if (r.orders.some((o) => o.status === "offered")) return "ordered";
  return "order";
}

const ERRORS: [RegExp, string][] = [
  [/not allowed/, "noAccess"],
  [/addendum not accepted/, "orderNotAccepted"],
  [/order already live/, "orderLive"],
  [/no live link/, "noLiveLink"],
  [/subcontractor inactive/, "subInactive"],
  [/phone in the text/, "forwardPhone"],
  [/request covered/, "orderCovered"],
  [/addenda_one_per_request|duplicate key/, "orderAddendumLive"],
  [/order not offered/, "orderAnswered"],
];
/** A refusal of the database → the screen's message key. */
export function orderError(message: string | null | undefined): string {
  const m = message ?? "";
  return ERRORS.find(([re]) => re.test(m))?.[1] ?? "invalid";
}

/** the database's refusals of his answer to an extra-work order on his own page */
export function orderAnswerError(message: string): string {
  if (message.includes("already answered")) return "subOrderAnswered";
  if (message.includes("a reason is required")) return "subReasonNeeded";
  if (message.includes("order not found")) return "subOrderGone";
  if (message.includes("subcontractor inactive")) return "linkInvalid";
  return "error";
}
