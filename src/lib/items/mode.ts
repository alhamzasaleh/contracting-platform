import { SUPPLY_STAGE, eventsFor, type OrderEvent, type OrderMode, type OrderPayment } from "@/lib/items";
import { subTermsProblems, type SubStage, type SubTerm } from "@/lib/items/subcontractor";

/**
 * Switching an items quote between supply + install and supply only (Saleh, 17 Dec 2026), as one rule
 * the editor applies (Munira, Dec 2026: it was untested, and switching back lost the warranty):
 * - payments keep their shares and move to a moment the new type offers (supply only: on acceptance or
 *   on delivery); one that moved takes its new moment's name — «بعد البرمجة» never stays on a supply order;
 *   payments that end on the same moment become one (Sara, Dec 2026: two «الدفعة الأخيرة» on one delivery);
 * - supply only has no warranty by default; switching back restores the warranty typed for the
 *   installation, else the service's own (never the supply quote's 0);
 * - his payment terms naming a stage the new type hasn't go back to the client's percentages (said);
 * - switching back restores the installation's payments and his terms as they were (Sara, Dec 2026).
 */
export type ModeState<P extends OrderPayment> = {
  mode: OrderMode;
  payments: P[];
  warranty: number;
  /** the warranty an installation takes when switched back to */
  installWarranty: number;
  subTerms: SubTerm[] | null;
  /** the installation's payments and his terms, kept while on supply only */
  installPayments?: P[] | null;
  installTerms?: SubTerm[] | null;
};

export type ModeSwitch<P extends OrderPayment> = ModeState<P> & {
  /** his terms went back to the client's percentages */
  termsReset: boolean;
  /** payments on the same moment were joined into one */
  merged: boolean;
};

const r2 = (x: number) => Math.round(x * 100) / 100;

export function switchOrderMode<P extends OrderPayment>(
  s: ModeState<P>,
  next: OrderMode,
  ctx: { stages: SubStage[]; label: (e: OrderEvent) => string },
): ModeSwitch<P> {
  if (next === s.mode) return { ...s, termsReset: false, merged: false };
  if (next === "install") {
    // back: the installation as it was before (payments, his terms), else as now
    const terms = s.subTerms ?? (s.installTerms && subTermsProblems(s.installTerms, ctx.stages).length === 0 ? s.installTerms : null);
    return {
      mode: next, payments: s.installPayments ?? s.payments, warranty: s.installWarranty, installWarranty: s.installWarranty,
      subTerms: terms, installPayments: null, installTerms: null, termsReset: false, merged: false,
    };
  }
  const allowed = eventsFor(next);
  const moved = s.payments.map((p) => {
    if (allowed.includes(p.event)) return { p, moved: false };
    const ev: OrderEvent = p.event === "signing" ? "signing" : "handover";
    return { p: { ...p, event: ev, label: ctx.label(ev) }, moved: true };
  });
  // one payment per moment: shares added up, named as the one already there (else the moment's name)
  const payments: P[] = [];
  for (const m of moved) {
    const at = payments.findIndex((x) => x.event === m.p.event);
    if (at < 0) {
      payments.push(m.p);
      continue;
    }
    const keep = moved.find((x) => x.p.event === m.p.event && !x.moved);
    payments[at] = { ...payments[at], percent: r2(payments[at].percent + m.p.percent), label: keep ? keep.p.label : payments[at].label };
  }
  const stages: SubStage[] = [{ name: SUPPLY_STAGE, payment_event: "handover" }];
  const reset = !!s.subTerms && subTermsProblems(s.subTerms, stages).length > 0;
  return {
    mode: next,
    payments,
    warranty: 0,
    installWarranty: s.warranty,
    subTerms: reset ? null : s.subTerms,
    installPayments: s.payments,
    installTerms: s.subTerms,
    termsReset: reset,
    merged: payments.length < s.payments.length,
  };
}
