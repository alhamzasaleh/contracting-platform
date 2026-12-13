"use client";
/**
 * A subcontractor's payment schedule tied to the order's stages (owner, Dec 2026): each payment's
 * share, amount and when it falls due — the advance at the client's acceptance, a stage's payment
 * when the client receives that stage. Shown on his card (staff) and on his own page.
 */
import { CheckCircle2, Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { iso } from "@/lib/utils";

export type SubDue = { seq: number; percent: number; amount: number; event: "signing" | "stage"; stage: string | null; due_at: string | null };

export function SubDues({ dues }: { dues: SubDue[] }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  if (!dues.length) return null;
  return (
    <div className="grid gap-1.5" data-testid="sub-dues">
      <p className="text-[12px] font-bold text-muted-foreground">{t("duesTitle")}</p>
      <ul className="grid gap-1 text-[13px]">
        {dues.map((d) => (
          <li key={d.seq} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-border/60 pt-1" data-testid="sub-due">
            <span className="flex min-w-0 items-center gap-1.5">
              {d.due_at ? <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden /> : <Clock className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />}
              <span>
                {t("dueLine", { seq: d.seq, percent: fmt.number(d.percent, Number.isInteger(d.percent) ? 0 : 2) })}{" "}
                {d.event === "signing" ? t("dueSigning") : t("dueStage", { stage: iso(d.stage ?? "") })}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <span className="text-[12px] text-muted-foreground">{d.due_at ? t("dueOn", { date: fmt.date(d.due_at) }) : t("dueNotYet")}</span>
              <span className="font-latin whitespace-nowrap tabular-nums">{fmt.money(d.amount)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
