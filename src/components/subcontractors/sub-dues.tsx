"use client";
/**
 * A subcontractor's payment schedule tied to the order's stages (owner, Dec 2026): each payment's
 * share, amount and when it falls due — the advance at the client's acceptance, a stage's payment
 * when the client receives that stage. Three states (Sara, Dec 2026): not due yet, owed (with what
 * is left), paid. Shown on his card (staff) and on his own page («دفعاتك»).
 */
import { AlertCircle, CheckCircle2, Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { dueStates } from "@/lib/items/subcontractor";
import { cn, iso } from "@/lib/utils";

export type SubDue = { seq: number; percent: number; amount: number; event: "signing" | "stage"; stage: string | null; due_at: string | null };

/** when one of his payments falls due, the same words on his card, his page and the quote */
export function useSubDueWhen() {
  const t = useTranslations("subs");
  return (d: { event: "signing" | "stage"; stage: string | null }) => (d.event === "signing" ? t("dueSigning") : t("dueStage", { stage: iso(d.stage ?? "") }));
}

export function SubDues({ dues, paid, own = false }: { dues: SubDue[]; /** what he received on this agreement */ paid: number; /** his own page: «دفعاتك» */ own?: boolean }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const when = useSubDueWhen();
  if (!dues.length) return null;
  const states = dueStates(dues, paid);
  return (
    <div className="grid gap-1.5" data-testid="sub-dues">
      <p className="text-[12px] font-bold text-muted-foreground">{t(own ? "duesTitleOwn" : "duesTitle")}</p>
      <ul className="grid gap-1 text-[13px]">
        {dues.map((d, i) => {
          const st = states[i];
          return (
            <li key={d.seq} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-border/60 pt-1" data-testid="sub-due" data-state={st}>
              <span className="flex min-w-0 items-center gap-1.5">
                {st === "paid" ? (
                  <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
                ) : st === "due" ? (
                  <AlertCircle className="size-3.5 shrink-0 text-warning" aria-hidden />
                ) : (
                  <Clock className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
                )}
                <span>
                  {t("dueLine", { seq: d.seq, percent: fmt.number(d.percent, Number.isInteger(d.percent) ? 0 : 2) })} {when(d)}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className={cn("text-[12px]", st === "due" ? "font-semibold text-warning" : "text-muted-foreground")}>
                  {st === "paid" ? t("duePaid") : st === "due" ? t("dueOwed", { date: fmt.date(d.due_at!) }) : t("dueNotYet")}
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
