"use client";
/**
 * A subcontractor's payment schedule tied to the order's stages (owner, Dec 2026): each payment's
 * share, amount and when it falls due — the advance at the client's acceptance, a stage's payment
 * when the client receives that stage. Three states (Sara, Dec 2026): not due yet, owed (with what
 * is left), paid. Shown on his card (staff) and on his own page («دفعاتك»).
 */
import { AlertCircle, CalendarClock, CheckCircle2, Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import { SUPPLY_STAGE } from "@/lib/items";
import { useFormatter } from "@/components/formatter-provider";
import { dueStates } from "@/lib/items/subcontractor";
import { DEFAULT_SUB_PAYDAY, nextPayday } from "@/lib/subcontractors/payday";
import { riyadhDay } from "@/lib/inbox";
import { cn, iso } from "@/lib/utils";

export type SubDue = { seq: number; percent: number; amount: number; event: "signing" | "stage"; stage: string | null; due_at: string | null };

/** when one of his payments falls due, the same words on his card, his page and the quote */
export function useSubDueWhen() {
  const t = useTranslations("subs");
  // «توريد فقط»: the one delivery is «when the client receives the items», never a stage's name (Sara, Dec 2026)
  return (d: { event: "signing" | "stage"; stage: string | null }) => (d.event === "signing" ? t("dueSigning") : d.stage === SUPPLY_STAGE ? t("dueReceipt") : t("dueStage", { stage: iso(d.stage ?? "") }));
}

export function SubDues({ dues, paid, taken = 0, own = false, payday, today }: {
  dues: SubDue[]; /** what he received on this agreement */ paid: number;
  /** repair costs taken off him on it (piece 4هـ-2): they settle his oldest dues too, said as such — never «مدفوعة» */
  taken?: number; /** his own page: «دفعاتك» */ own?: boolean;
  /** the subcontractors' weekday and the Riyadh day (piece 4d): an owed payment says its payday, late only once it passed (Sara) */
  payday?: number; today?: string;
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const when = useSubDueWhen();
  if (!dues.length) return null;
  const states = dueStates(dues, paid + taken);
  const byPay = taken > 0 ? dueStates(dues, paid) : states;
  return (
    <div className="grid gap-1.5" data-testid="sub-dues">
      <p className="text-[12px] font-bold text-muted-foreground">{t(own ? "duesTitleOwn" : "duesTitle")}</p>
      <ul className="grid gap-1 text-[13px]">
        {dues.map((d, i) => {
          const st = states[i];
          // its payday: the first after the day it fell due (piece 4d)
          const pd = st === "due" && today && d.due_at ? nextPayday(riyadhDay(d.due_at), payday ?? DEFAULT_SUB_PAYDAY) : null;
          const late = pd != null && pd < today!;
          return (
            <li key={d.seq} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-border/60 pt-1" data-testid="sub-due" data-state={st}>
              <span className="flex min-w-0 items-center gap-1.5">
                {st === "paid" ? (
                  <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
                ) : st === "due" && (late || !pd) ? (
                  <AlertCircle className={cn("size-3.5 shrink-0", late ? "text-danger" : "text-warning")} aria-hidden />
                ) : st === "due" ? (
                  // due and waiting for its payday: a calendar, apart from «not due yet» (Sara, 4و)
                  <CalendarClock className="size-3.5 shrink-0 text-primary" aria-hidden />
                ) : (
                  <Clock className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
                )}
                <span>
                  {t("dueLine", { seq: d.seq, percent: fmt.number(d.percent, Number.isInteger(d.percent) ? 0 : 2) })} {when(d)}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className={cn("text-[12px]", late ? "font-semibold text-danger" : st === "due" && !pd ? "font-semibold text-warning" : st === "due" ? "font-semibold" : "text-muted-foreground")}>
                  {st === "paid" ? (byPay[i] === "paid" ? t("duePaid") : t(own ? "dueTakenOwn" : "dueTaken")) : st === "due" ? (pd ? t(late ? "dueLateFrom" : "dueOnPayday", { date: fmt.payDay(pd) }) : t("dueOwed", { date: fmt.date(d.due_at!) })) : t("dueNotYet")}
                </span>
                <span className="font-latin whitespace-nowrap tabular-nums">{fmt.money(d.amount)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
