/**
 * His own page (piece 2d, Abdulaziz's sheet, Dec 2026) — pure rules shared by the page and his statement.
 */
import { agreementTotal } from "@/lib/subcontractors";

type PortalSub = { vat_number: string | null; vat_since: string | null };
type PortalWork = { quantity_m2: number | null; percent: number | null; amount: number };

/** Registered for VAT on that day (= the staff rule `agreementVat`: a number and its day). */
const registeredOn = (sub: PortalSub, day: string) => !!sub.vat_number && !!sub.vat_since && sub.vat_since <= day;

/**
 * The agreement's value as the staff card shows it: recorded work as recorded + what is left at today's VAT
 * (`agreementTotal`) — never rate × quantity, which left his VAT out (6,000 for 6,900).
 */
export function portalAgreementValue(
  g: { basis: "lump" | "per_m2"; rate: number; quantity_m2: number | null; price_includes_vat: boolean; work: PortalWork[] },
  sub: PortalSub,
  rate: number,
  today: string,
): number {
  const vat = { rate, inclusive: g.price_includes_vat, since: sub.vat_number ? sub.vat_since : null };
  return agreementTotal({ basis: g.basis, rate: g.rate, quantity_m2: g.quantity_m2, vat }, g.work, today);
}

/**
 * The words beside his price (`rate`: before / including VAT) and under the value (`value`: «شامل الضريبة
 * المستحقة», or «شامل الضريبة» for a stages order). Nothing for a subcontractor not registered, and nothing
 * on a lump sum whose question (does its price include VAT?) is still open — it is the owner's to answer.
 */
export function portalVatWords(
  g: { basis: "lump" | "per_m2"; schedule: string; price_includes_vat: boolean; vat_review: boolean },
  sub: PortalSub,
  today: string,
): { rate: "ex" | "inc" | null; value: "due" | "inc" | null } {
  if (!registeredOn(sub, today) || g.vat_review) return { rate: null, value: null };
  if (g.schedule === "stages") return { rate: "inc", value: "inc" };
  return { rate: g.price_includes_vat ? "inc" : "ex", value: "due" };
}
