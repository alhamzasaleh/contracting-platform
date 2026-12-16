"use client";

import { DEFAULT_SUB_PAYDAY } from "@/lib/subcontractors/payday";
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronLeft, HardHat, Plus } from "lucide-react";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DocNo } from "@/components/doc-no";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SubDialog, type SubActions } from "@/components/purchases/sub-petty-views";
import type { SubcontractorsData } from "@/lib/data/subcontractors";
import { subListFilter, subListRows, subListTotals, type SubListView } from "@/lib/subcontractors/list";
import { cn, ltr } from "@/lib/utils";

/**
 * «مقاولو الباطن» under «المشاريع» (owner, Dec 2026 — piece 3, Abdulaziz's sheet): one short line per
 * subcontractor, the ones needing action first; each opens his own page.
 */
export function SubList({ data, base = "", actions, initialView = "all" }: { data: SubcontractorsData; base?: string; actions?: Pick<SubActions, "saveSub" | "findPhone">; /** `?view=owed` from the payday notice (piece 4d) */ initialView?: SubListView }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const rows = React.useMemo(() => subListRows(data, data.today, data.payday), [data]);
  const totals = subListTotals(rows);
  const [view, setView] = React.useState<SubListView>(initialView);
  const [q, setQ] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const count = (v: SubListView) => subListFilter(rows, v, "").length;
  const views = (["all", "owed", "review", "stopped"] as const).filter((v) => v === "all" || count(v) > 0);
  const shown = subListFilter(rows, view, q);
  return (
    // data-editor: the floating assistant steps aside up to 1150 px — it covered the first row's amount (Sara)
    <div className="grid gap-4 [&>*]:min-w-0" data-editor>
      <section className="@container grid gap-1 rounded-3xl bg-basalt p-5 text-gypsum" data-testid="sub-list-totals">
        <p className="text-[13px] opacity-80">{t("listOwed")}</p>
        <p className="font-latin text-[max(22px,min(8cqi,32px))] font-extrabold whitespace-nowrap tabular-nums">{fmt.money(totals.owed)}</p>
        {/* only what adds up (Sara, Dec 2026): what we owe, and apart what they hold of ours in advance */}
        {totals.ahead > 0.005 && <p className="text-[12px] opacity-80" data-testid="sub-list-ahead">{t("listAheadAll", { amount: fmt.money(totals.ahead) })}</p>}
        {totals.owesUs > 0.005 && <p className="text-[12px] opacity-80" data-testid="sub-list-owes-us">{t("listOwesUsAll", { amount: fmt.money(totals.owesUs) })}</p>}
        {/* when they are paid (Sara, 4d): the weekday, set in the home's «الرصيد ومواعيد الصرف» */}
        <p className="text-[12px] opacity-80" data-testid="sub-list-payday">{t("listPayday", { day: String(data.payday ?? DEFAULT_SUB_PAYDAY) })}</p>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {views.length > 1 ? (
          <div role="radiogroup" aria-label={t("listTitle")} className="flex flex-wrap gap-2">
            {views.map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                onClick={() => setView(v)}
                data-testid={`sub-view-${v}`}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[14px] whitespace-nowrap transition-colors",
                  view === v ? "border-transparent bg-basalt font-bold text-gypsum" : "border-border bg-surface text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`view_${v}`)}
                {v !== "all" && <span className="font-latin tabular-nums opacity-80">{fmt.number(count(v))}</span>}
              </button>
            ))}
          </div>
        ) : <span />}
        <div className="flex flex-wrap items-center gap-2">
          {rows.length > 6 && (
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("listSearch")} aria-label={t("listSearch")} className="w-full sm:w-64" data-testid="sub-search" />
          )}
          {data.canManage && actions?.saveSub && (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Plus /> {t("newSub")}
            </Button>
          )}
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<HardHat />} title={t("emptyTitle")} description={t("emptyBody")} />
      ) : shown.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("listEmptyFilter")}</p>
      ) : (
        <ul className="grid gap-2" data-testid="sub-list">
          {shown.map((r) => (
            <li key={r.id}>
              <Link
                href={`${base}/projects/subcontractors/${r.number}`}
                className="@container flex flex-wrap items-center gap-x-4 gap-y-2 rounded-3xl border border-border bg-surface px-5 py-4 transition-colors hover:border-primary/40"
                data-testid="sub-row"
              >
                <span className="grid min-w-0 flex-1 basis-[12rem] gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 text-[15px] font-bold">
                    {r.name} <span className="text-[12px] font-normal text-muted-foreground"><DocNo>{r.number}</DocNo></span>
                  </span>
                  <span className="text-[13px] text-muted-foreground">{t("listProjects", { n: r.projects })}</span>
                </span>
                {r.flag && (
                  <Badge tone={r.flag === "review" ? "warning" : r.flag === "late" ? "danger" : "neutral"} data-testid="sub-flag">
                    {r.flag === "review"
                      ? t("flag_review", { number: ltr(r.review ?? "") })
                      : r.flag === "due"
                        ? r.payToday ? t("flag_dueToday") : t("flag_due", { date: fmt.payDay(r.pay.next!.payday) })
                        : r.flag === "late"
                          ? t("flag_late", { date: fmt.payDay(r.pay.late!.since), n: r.pay.late!.days })
                          : t(`flag_${r.flag}`)}
                  </Badge>
                )}
                {/* money comes first, but a review behind it is never hidden (Sara) */}
                {r.review && r.flag !== "review" && r.active && (
                  <Badge tone="warning" data-testid="sub-flag-review">{t("flag_alsoReview", { number: ltr(r.review) })}</Badge>
                )}
                {!r.active && r.flag !== "stopped" && <Badge tone="neutral">{t("flag_stopped")}</Badge>}
                {r.noPhone && <Badge tone="warning" data-testid="sub-flag-no-phone">{t("flag_noPhone")}</Badge>}
                {r.reported && <Badge tone="warning" data-testid="sub-flag-reported">{t("flag_reported", { number: ltr(r.reported) })}</Badge>}
                {r.agreementRemark && <Badge tone="warning" data-testid="sub-flag-agreement-remark">{t("flag_agreementRemark", { number: ltr(r.agreementRemark) })}</Badge>}
                {r.creditDue && <Badge tone="warning" data-testid="sub-flag-credit">{t("flag_creditDue", { vat: fmt.money(r.creditDue.vat) })}</Badge>}
                {r.unsigned && !r.agreementRemark && <Badge tone="neutral" data-testid="sub-flag-unsigned">{t("flag_unsigned")}</Badge>}
                <span className="ms-auto flex items-center gap-2 text-end">
                  <span className="grid">
                    {r.balance < -0.005 ? (
                      <span className="font-latin text-[14px] font-bold whitespace-nowrap tabular-nums text-info">{[r.credit.ahead > 0.005 && t("listAhead", { amount: fmt.money(r.credit.ahead) }), r.credit.owesUs > 0.005 && t("listOwesUs", { amount: fmt.money(r.credit.owesUs) })].filter(Boolean).join(" · ")}</span>
                    ) : r.balance <= 0.005 ? (
                      <span className="text-[13px] text-muted-foreground" data-testid="sub-nothing">{t("listNothing")}</span>
                    ) : (
                      <>
                        <span className="text-[12px] text-muted-foreground">{t("due")}</span>
                        <span className="font-latin text-[16px] font-extrabold whitespace-nowrap tabular-nums">{fmt.money(r.balance)}</span>
                      </>
                    )}
                  </span>
                  <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {adding && actions?.saveSub && <SubDialog initial={{ services: [], is_active: true }} onClose={() => setAdding(false)} save={actions.saveSub} findPhone={actions.findPhone} base={base} />}
    </div>
  );
}
