import { SUPPLY_STAGE, eventsFor, type OrderEvent, type OrderMode, type OrderPayment } from "@/lib/items";
import { subTermsProblems, type SubStage, type SubTerm } from "@/lib/items/subcontractor";

/**
 * Switching an items quote between supply + install and supply only (Saleh, 17 Dec 2026), as one rule
 * the editor applies (Munira, Dec 2026: it was untested, and switching back lost the warranty):
 * - payments keep their shares and move to a moment the new type offers (supply only: on acceptance or
 *   on delivery); one that moved takes its new moment's name — «بعد البرمجة» never stays on a supply order;
 * - supply only has no warranty by default; switching back restores the warranty typed for the
 *   installation, else the service's own (never the supply quote's 0);
 * - his payment terms naming a stage the new type hasn't go back to the client's percentages (said).
 */
export type ModeState<P extends OrderPayment> = {
  mode: OrderMode;
  payments: P[];
  warranty: number;
  /** the warranty an installation takes when switched back to */
  installWarranty: number;
  subTerms: SubTerm[] | null;
};

export function switchOrderMode<P extends OrderPayment>(
  s: ModeState<P>,
  next: OrderMode,
  ctx: { stages: SubStage[]; label: (e: OrderEvent) => string },
): ModeState<P> & { termsReset: boolean } {
  if (next === s.mode) return { ...s, termsReset: false };
  const allowed = eventsFor(next);
  const payments = s.payments.map((p) => {
    if (allowed.includes(p.event)) return p;
    const ev: OrderEvent = p.event === "signing" ? "signing" : "handover";
    return { ...p, event: ev, label: ctx.label(ev) };
  });
  const toSupply = next === "supply";
  const nextStages: SubStage[] = toSupply ? [{ name: SUPPLY_STAGE, payment_event: "handover" }] : ctx.stages;
  const reset = !!s.subTerms && subTermsProblems(s.subTerms, nextStages).length > 0;
  return {
    mode: next,
    payments,
    warranty: toSupply ? 0 : s.installWarranty,
    installWarranty: toSupply ? s.warranty : s.installWarranty,
    subTerms: reset ? null : s.subTerms,
    termsReset: reset,
  };
}
