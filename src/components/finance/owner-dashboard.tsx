"use client";
import { NativeSelect } from "@/components/ui/native-select";
import { approvalManualLines } from "@/lib/items";
import { AlertTriangle, ArrowUpLeft, Check, CheckCircle2, Clock, Pencil, TrendingDown, X } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { chartColours, EChart, type EChartOption } from "@/components/charts/echart";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, useActionRunner, useListSep } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { OwnerFinance } from "@/lib/data/finance";
import { projectHref, type AgeBucket } from "@/lib/finance";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

const ease = [0.16, 1, 0.3, 1] as const;
const item = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease } } };

export type FinanceActions = {
  decide: (i: Record<string, unknown>) => Promise<ActionResult>;
  saveCash: (i: Record<string, unknown>) => Promise<ActionResult>;
};

/** §3.16 owner home: KPIs, cash-flow forecast, approvals, profit, receivables, delays. Every number links to its details. */
export function OwnerFinanceSections({ f, actions, base = "", aside }: { f: OwnerFinance; actions?: FinanceActions; base?: string; aside?: React.ReactNode }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const kpis = [
    { key: "outstanding", value: f.kpis.outstanding, href: `${base}/reports`, tone: f.kpis.outstanding > 0 ? "warn" : "" },
    { key: "dueSoon", value: f.kpis.dueSoon, href: `${base}/reports`, tone: "" },
    { key: "collectedMonth", value: f.kpis.collectedMonth, href: `${base}/reports`, tone: "" },
  ] as const;
  // the four KPI cards: same height (the row's), padding and number position
  // (the size container sits around the number: containment on the card would stop it sharing the row's tracks)
  // the amount stays on one line (owner, Dec 2026: with a large phone font it broke and the four numbers stood at
  // different heights): its size follows the card's width (cqi), never the font setting, capped at 28px
  const kpiCard = "row-span-3 grid grid-rows-subgrid gap-y-0 rounded-2xl p-4 sm:p-5";
  const kpiNumber = "num whitespace-nowrap text-[max(1rem,min(12cqi,28px))] leading-tight font-extrabold tabular-nums";
  return (
    <>
      {/* two cards a row while each has room for its figure at a readable size; one a row on a narrow (zoomed) phone */}
      <div className="@container">
      <div className="grid grid-cols-1 gap-x-3 gap-y-0 @min-[20rem]:grid-cols-2 sm:gap-x-4 xl:grid-cols-4 [&>*]:mb-3 sm:[&>*]:mb-4">
        {kpis.map((k) => (
          <motion.div key={k.key} variants={item} className="row-span-3 grid grid-rows-subgrid gap-y-0">
            <Link href={k.href} className={cn(kpiCard, "border border-border bg-surface transition-colors hover:border-primary/40")}>
              <p className="text-[13px] text-muted-foreground">{t(k.key)}</p>
              <div className="@container self-end pt-3">
                <p className={cn(kpiNumber, k.tone === "warn" && "text-primary")}>{fmt.wholeMoney(k.value)}</p>
              </div>
              <span />
            </Link>
          </motion.div>
        ))}
        <motion.div variants={item} className="row-span-3 grid grid-rows-subgrid gap-y-0">
          {/* opens the projects page only for projects.view */}
          {(() => {
            const body = (
              <>
                <p className="text-[13px] opacity-80">{t("activeProjects")}</p>
                <div className="@container self-end pt-3">
                  <p className={cn(kpiNumber, "text-gypsum")}>{fmt.number(f.kpis.activeProjects)}</p>
                </div>
                {f.delayed.length > 0 || f.overBudget.length > 0 ? (
                  <p className="mt-1 text-[12px] leading-snug text-ink-muted">{t("attention", { delayed: f.delayed.length, over: f.overBudget.length })}</p>
                ) : (
                  <span />
                )}
              </>
            );
            const cls = cn(kpiCard, "border border-ink bg-ink text-ink-foreground");
            return f.links.projects ? (
              <Link href={`${base}/projects`} className={cls}>
                {body}
              </Link>
            ) : (
              <div className={cls}>{body}</div>
            );
          })()}
        </motion.div>
      </div>
      </div>

      {/* Two independent columns on wide screens (no holes from uneven row heights); below that one column in reading order.
          Main: cash flow, profit, team cost — side: approvals, receivables, alerts, then "set up your account". */}
      <div className="flex flex-col gap-4 sm:gap-5 xl:grid xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
          <div className="order-1 min-w-0 xl:order-none">
            <CashFlow f={f} actions={actions} base={base} />
          </div>
          <div className="order-3 min-w-0 xl:order-none">
            <Profit f={f} base={base} />
          </div>
          <div className="order-7 min-w-0 empty:hidden xl:order-none">
            <TeamCost f={f} base={base} />
            <PartnerRewards f={f} base={base} />
          </div>
        </div>
        <aside className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
          <div className="order-2 min-w-0 xl:order-none">
            <Approvals f={f} decide={actions?.decide} base={base} />
          </div>
          <div className="order-5 min-w-0 xl:order-none">
            <Receivables f={f} base={base} />
          </div>
          <div className="order-6 min-w-0 empty:hidden xl:order-none">
            <Attention f={f} base={base} />
          </div>
          {aside && <div className="order-4 min-w-0 xl:order-none">{aside}</div>}
        </aside>
      </div>
    </>
  );
}

function CashFlow({ f, actions, base = "" }: { f: OwnerFinance; actions?: FinanceActions; base?: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const [week, setWeek] = React.useState<number | null>(null);
  const [editing, setEditing] = React.useState(false);
  const firstShort = f.forecast.findIndex((w) => w.shortfall);
  const option = React.useMemo<EChartOption>(() => {
    const c = chartColours();
    return {
      grid: { left: 8, right: 8, top: 30, bottom: 24, containLabel: true },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt.money(v) },
      legend: { top: 0, textStyle: { color: c.muted }, data: [t("inflow"), t("outflow"), t("balance")] },
      xAxis: { type: "category", inverse: true, data: f.forecast.map((w) => fmt.dayMonth(w.start)), axisLabel: { color: c.muted }, axisLine: { lineStyle: { color: c.border } } },
      yAxis: { type: "value", position: "right", axisLabel: { color: c.muted, formatter: (v: number) => fmt.compactMoney(v) }, splitLine: { lineStyle: { color: c.border } } },
      series: [
        { name: t("inflow"), type: "bar", data: f.forecast.map((w) => w.inflow), itemStyle: { color: c.clay, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 16 },
        { name: t("outflow"), type: "bar", data: f.forecast.map((w) => w.outflow), itemStyle: { color: c.sand, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 16 },
        {
          name: t("balance"), type: "line", smooth: true, symbolSize: 6, data: f.forecast.map((w) => ({ value: w.balance, itemStyle: { color: w.shortfall ? c.danger : c.text } })),
          itemStyle: { color: c.text }, lineStyle: { color: c.text, width: 2 }, markLine: { silent: true, symbol: "none", lineStyle: { color: c.danger, type: "dashed" }, data: [{ yAxis: 0 }], label: { show: false } },
        },
      ],
    };
  }, [f.forecast, fmt, t]);
  const w = week == null ? null : f.forecast[week];
  return (
    <motion.section variants={item} className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-extrabold">{t("cashflow")}</h2>
          <p className="text-[13px] text-muted-foreground">{t("openingNow", { amount: fmt.money(f.cash.total) })}</p>
        </div>
        {f.canManage && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            <Pencil /> {t("editCash")}
          </Button>
        )}
      </div>
      <CashBalances f={f} base={base} onEdit={f.canManage ? () => setEditing(true) : undefined} />
      {firstShort >= 0 ? (
        <p className="mt-3 flex gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("shortfall", { week: fmt.dayMonth(f.forecast[firstShort].start), amount: fmt.money(-f.forecast[firstShort].balance) })}
        </p>
      ) : (
        <p className="mt-3 text-[13px] text-success">{t("noShortfall")}</p>
      )}
      <EChart option={option} height={260} onPick={setWeek} label={t("cashflow")} />
      {w ? (
        <div className="mt-2 grid gap-1 rounded-xl bg-surface-sunken/60 p-3 text-[13px]">
          <p className="font-bold">{t("weekOf", { date: fmt.dayMonth(w.start) })}</p>
          {w.items.length === 0 && <p className="text-muted-foreground">{t("nothingThisWeek")}</p>}
          {w.items.map((x, i) => (
            <p key={i} className="flex justify-between gap-2">
              <span>
                {x.kind === "supplier_unpaid" || x.kind === "purchase" ? (
                  <Link href={`${base}/purchases/${encodeURIComponent(x.label)}`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                    {t(`out_${x.kind}` as "out_payroll", { label: x.label })}
                  </Link>
                ) : x.kind === "client" ? (
                  x.label
                ) : x.kind === "subcontractors" ? (
                  // every figure opens its details (Sara, 4و): who is owed (the list's guard = purchases.view + costs.view)
                  f.links.costs ? (
                    <Link href={`${base}/projects/subcontractors?view=owed`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="flow-subs">
                      {x.label === "late" ? t("out_subsLate") : t("out_subsPayday", { date: fmt.payDay(x.date) })}
                    </Link>
                  ) : x.label === "late" ? t("out_subsLate") : t("out_subsPayday", { date: fmt.payDay(x.date) })
                ) : (
                  t(`out_${x.kind}` as "out_payroll", { label: x.label })
                )}
              </span>
              <span className={cn("shrink-0 font-latin whitespace-nowrap tabular-nums", x.kind === "client" ? "text-success" : "")}>{(x.kind === "client" ? "+ " : "− ") + fmt.money(x.amount)}</span>
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-[12px] text-subtle-foreground">{t("tapWeek")}</p>
      )}
      <p className="mt-1 text-[12px] text-subtle-foreground">{t("forecastNote")}</p>
      {editing && <CashDialog f={f} onClose={() => setEditing(false)} save={actions?.saveCash} />}
    </motion.section>
  );
}

/** Bank and box today: the balance typed (end of its day) + what came in − what went out after it, each movement linked. */
function CashBalances({ f, base, onEdit }: { f: OwnerFinance; base: string; onEdit?: () => void }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  return (
    // «#cash»: the «النقدية» tab links here to write a balance
    <div id="cash" className="mt-3 grid scroll-mt-24 gap-2 sm:grid-cols-2">
      <CashTile title={t("bankNow")} side={f.cash.bank} base={base} />
      {f.cash.box ? (
        <CashTile title={t("boxNow")} side={f.cash.box} base={base} />
      ) : (
        <div className="grid content-start gap-2 rounded-xl bg-surface-sunken/60 p-3 text-[13px]">
          <p className="font-bold">{t("boxNow")}</p>
          <p className="text-muted-foreground">{t("boxNotSet")}</p>
          {f.cash.unboxed && (
            <p className="text-warning-foreground">{t("unboxed", { inflow: fmt.money(f.cash.unboxed.inflow), outflow: fmt.money(f.cash.unboxed.outflow) })}</p>
          )}
          {onEdit && (
            <Button size="sm" variant="secondary" className="justify-self-start" onClick={onEdit}>
              <Pencil /> {t("boxSet")}
            </Button>
          )}
        </div>
      )}
      {f.cash.custody && (f.cash.custody.holders.length > 0 || f.cash.custody.split) && <CustodyTile custody={f.cash.custody} base={base} />}
    </div>
  );
}

/**
 * Staff custody apart from the box (cash sheet piece 2, criteria 9–11): what holders have in hand (part of the
 * total), who fronted money from his own pocket (owed to him, never cash), and the custody taken out of the last box
 * figure when the split came in.
 */
export function CustodyTile({ custody, base }: { custody: NonNullable<OwnerFinance["cash"]["custody"]>; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState(false);
  const owed = custody.holders.filter((h) => h.balance < 0);
  const href = custody.href ? `${base}${custody.href}` : null;
  return (
    <div className="col-span-full grid content-start gap-1 rounded-xl bg-surface-sunken/60 p-3 text-[13px]" data-testid="cash-custody">
      <p className="font-bold">{t("custodyNow")}</p>
      <p className="num text-[20px] font-extrabold">{fmt.money(custody.held)}</p>
      {/* one line per person, named (Sara): «علينا لسعد 200، صرفها من جيبه» */}
      {owed.map((h) => (
        <p key={h.id} className="font-semibold text-danger" data-testid="custody-owed">
          {t.rich("custodyOwedOne", { name: h.name, amount: fmt.money(-h.balance), b: (c) => <bdi>{c}</bdi> })}
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-x-4">
        {custody.holders.length > 0 && (
          <button type="button" className="text-[12px] font-semibold text-primary hover:underline pointer-coarse:min-h-11" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="custody-toggle">
            {open ? t("custodyHide") : t("custodyShow", { n: custody.holders.length })}
          </button>
        )}
        {href && (
          <Link href={href} className="text-[12px] font-semibold text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {t("custodyPage")}
          </Link>
        )}
      </div>
      {open && (
        <ul className="mt-1 grid max-w-md gap-1 border-t border-border pt-2">
          {custody.holders.map((h) => (
            <li key={h.id} className="flex justify-between gap-2">
              <span className="min-w-0">
                {href ? (
                  <Link href={`${href}#acc-${encodeURIComponent(h.id)}`} className="hover:text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                    <bdi>{h.name}</bdi>
                  </Link>
                ) : (
                  <bdi>{h.name}</bdi>
                )}
              </span>
              {/* owed to him: said in words, not a red minus (Sara) */}
              <span className="num shrink-0 tabular-nums">{h.balance < 0 ? t("custodyHas", { amount: fmt.money(-h.balance) }) : fmt.money(h.balance)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CashTile({ title, side, base, testId }: { title: string; side: OwnerFinance["cash"]["bank"]; base: string; testId?: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState(false);
  const count = side.moves.length + side.more;
  return (
    <div className="grid content-start gap-1 rounded-xl bg-surface-sunken/60 p-3 text-[13px]" data-testid={testId}>
      <p className="font-bold">{title}</p>
      <p className={cn("num text-[20px] font-extrabold", side.now < 0 && "text-danger")}>{fmt.money(side.now)}</p>
      <p className="text-muted-foreground">
        {t("typedOn", { amount: fmt.money(side.opening), date: fmt.date(side.on) })}

        {/* a side with nothing in it isn't said (Sara: «+ 0.00») */}
        {count > 0 && side.inflow > 0.005 && (
          <>
            {" · "}
            <span className="whitespace-nowrap text-success">+ {fmt.money(side.inflow)}</span>
          </>
        )}
        {count > 0 && side.outflow > 0.005 && (
          <>
            {" · "}
            <span className="whitespace-nowrap">− {fmt.money(side.outflow)}</span>
          </>
        )}
      </p>
      {/* the box written before the split: the custody taken out of that figure, on its own line (Sara) */}
      {side.split ? (
        <p className="text-muted-foreground" data-testid="box-split">
          {t("boxSplit", { amount: fmt.money(side.split) })}
        </p>
      ) : null}
      {count > 0 && (
        <button type="button" className="justify-self-start text-[12px] font-semibold text-primary hover:underline pointer-coarse:min-h-11" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? t("hideMoves") : t("showMoves", { n: count })}
        </button>
      )}
      {open && (
        <ul className="mt-1 grid gap-1 border-t border-border pt-2">
          {side.moves.map((m, i) => {
            const label = t(`move_${m.kind}` as "move_receipt", { number: m.number ? ltr(m.number) : "" });
            return (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0">
                  <span className="text-subtle-foreground">{fmt.dayMonth(m.day)} · </span>
                  {m.href ? (
                    <Link href={`${base}${m.href}`} className="hover:text-primary hover:underline">
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </span>
                <span className={cn("num shrink-0 tabular-nums", m.amount > 0 && "text-success")}>{(m.amount > 0 ? "+ " : "− ") + fmt.money(Math.abs(m.amount))}</span>
              </li>
            );
          })}
          {side.more > 0 && <li className="text-subtle-foreground">{t("moreMoves", { n: side.more })}</li>}
        </ul>
      )}
    </div>
  );
}

function CashDialog({ f, onClose, save }: { f: OwnerFinance; onClose: () => void; save?: FinanceActions["saveCash"] }) {
  const t = useTranslations("finance");
  const { run, pending } = useActionRunner();
  // the balances as typed (end of their day) — never today's computed figure: saving them again (e.g. only the
  // payday) must not move their day, or movements recorded later that day would be lost. A new amount takes
  // today's end as its day unless the owner picks one; the computed figure is shown as the hint to copy.
  const [bank, setBank] = React.useState(String(f.cash.bank.opening));
  const [bankOn, setBankOn] = React.useState(f.cash.bank.on);
  const [bankDay, setBankDay] = React.useState(false);
  const [box, setBox] = React.useState(f.cash.box ? String(f.cash.box.opening) : "");
  const [boxOn, setBoxOn] = React.useState(f.cash.box?.on ?? f.today);
  const [boxDay, setBoxDay] = React.useState(false);
  const [payday, setPayday] = React.useState(String(f.cash.payday));
  const [subPayday, setSubPayday] = React.useState(f.cash.subPayday ?? 4);
  const { fmt } = useFormatter();
  const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
  const boxTyped = box.trim() !== "";
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("editCash")}
      description={t("editCashHint")}
      pending={pending}
      onSubmit={() =>
        run(
          save &&
            (() =>
              save({
                cash_balance: num(bank),
                cash_balance_on: bankOn,
                box_balance: boxTyped ? num(box) : null,
                box_balance_on: boxTyped ? boxOn : null,
                payday: Math.min(28, Math.max(1, Math.round(num(payday)))),
                sub_payday: subPayday,
              })),
          { onSuccess: onClose },
        )
      }
    >
      <div className="field-row grid gap-3 sm:grid-cols-2">
        <Field id="cash-b" label={t("bankBalance")} hint={t("computedNow", { amount: fmt.money(f.cash.bank.now) })}>
          <NumberInput
            value={bank}
            onChange={(e) => {
              setBank(e.target.value);
              if (!bankDay) setBankOn(f.today);
            }}
          />
        </Field>
        <Field id="cash-d" label={t("balanceDate")} hint={t("endOfDay")}>
          <Input
            id="cash-d"
            type="date"
            value={bankOn}
            max={f.today}
            onChange={(e) => {
              setBankDay(true);
              setBankOn(e.target.value);
            }}
            dir="ltr"
          />
        </Field>
      </div>
      <div className="field-row grid gap-3 sm:grid-cols-2">
        <Field id="cash-x" label={t("boxBalance")} hint={
            // the figure written before the split still holds custody: writing it again as is would count it twice (Abdulaziz)
            f.cash.box?.split
              ? t("boxHasCustody", { split: fmt.money(f.cash.box.split), now: fmt.money(f.cash.box.now) })
              : f.cash.box
                ? t("computedNow", { amount: fmt.money(f.cash.box.now) })
                : undefined
          } optional={t("optional")}>
          <NumberInput
            value={box}
            onChange={(e) => {
              setBox(e.target.value);
              if (!boxDay) setBoxOn(f.today);
            }}
          />
        </Field>
        <Field id="cash-xd" label={t("balanceDate")} hint={t("endOfDay")}>
          <Input
            id="cash-xd"
            type="date"
            value={boxOn}
            max={f.today}
            disabled={!boxTyped}
            onChange={(e) => {
              setBoxDay(true);
              setBoxOn(e.target.value);
            }}
            dir="ltr"
          />
        </Field>
      </div>
      <div className="field-row grid gap-3 sm:grid-cols-2">
        <Field id="cash-p" label={t("payday")} hint={t("paydayHint")}>
          <NumberInput value={payday} onChange={(e) => setPayday(e.target.value)} />
        </Field>
        {/* the subcontractors' weekly payday (piece 4d) */}
        <Field id="cash-sp" label={t("subPayday")} hint={t("subPaydayHint")}>
          <NativeSelect id="cash-sp" value={String(subPayday)} onChange={(e) => setSubPayday(Number(e.target.value))} data-testid="sub-payday">
            {[6, 0, 1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                {t("weekday", { day: String(d) })}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
    </FormDialog>
  );
}

function Approvals({ f, decide, base }: { f: OwnerFinance; decide?: FinanceActions["decide"]; base: string }) {
  return <ApprovalsCard approvals={f.approvals} canDecide={f.canDecide} decide={decide} base={base} />;
}

/** Pending approvals, approve/reject in one tap (also on the home of approvers without finance.view). */
export function ApprovalsCard({ approvals, canDecide, decide, base }: { approvals: OwnerFinance["approvals"]; canDecide: boolean; decide?: FinanceActions["decide"]; base: string }) {
  const f = { approvals, canDecide };
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  return (
    <motion.section variants={item} className="flex flex-col gap-3 rounded-2xl bg-ink p-5 text-ink-foreground sm:p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-[19px] font-extrabold text-gypsum">{t("approvals")}</h2>
        <span className="num flex size-7 items-center justify-center rounded-full bg-clay text-[13px] font-bold text-gypsum">{fmt.number(f.approvals.length)}</span>
      </div>
      {f.approvals.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl bg-ink-2 px-4 py-10 text-center">
          <CheckCircle2 className="size-8 text-clay" strokeWidth={1.5} />
          <p className="text-sm">{t("noApprovals")}</p>
        </div>
      ) : (
        <ul className="grid gap-2">
          {f.approvals.map((a) => {
            const d = a.details as { number?: string; total?: number; title?: string; margin?: number; discountPercent?: number; pay_now_from?: "bank" | "cash"; minMargin?: number; contract?: string | null; project?: string | null; reason?: string | null; note?: string | null };
            return (
              <li key={a.id} className="grid gap-2 rounded-2xl bg-ink-2 p-3">
                <p className="text-[14px] font-bold text-gypsum">
                  {a.kind === "quote_margin" && approvalManualLines(d).length && typeof d.margin === "number" && typeof d.minMargin === "number" && d.margin >= d.minMargin
                    ? t("ap_quote_margin_line")
                    : t(`ap_${a.kind}` as "ap_purchase_limit")}
                </p>
                <p className="text-[12px] text-ink-muted">
                  {d.number && <DocNo>{d.number}</DocNo>}
                  {d.title && ` · ${d.title}`}
                  {typeof d.total === "number" && ` · ${fmt.money(d.total)}`}
                  {/* the quote's own margin unless it is above the minimum and a typed line is the reason (owner, Dec 2026) */}
                  {a.kind === "quote_margin" && typeof d.margin === "number" && !(approvalManualLines(d).length && typeof d.minMargin === "number" && d.margin >= d.minMargin) && ` · ${t("marginIs", { n: fmt.number(d.margin, 1) })}`}
                  {a.kind === "quote_margin" && approvalManualLines(d).map((l) => ` · ${t("manualLineIs", { name: l.name, price: fmt.money(l.price), computed: fmt.money(l.computed), n: fmt.number(l.margin, 1), min: fmt.number(Number(d.minMargin ?? 20), 0) })}`).join("")}
                  {a.kind === "quote_discount" && typeof d.discountPercent === "number" && ` · ${t("discountIs", { n: fmt.number(d.discountPercent, 1) })}`}
                  {a.kind === "purchase_limit" && d.pay_now_from && ` · ${t(d.pay_now_from === "cash" ? "paidOnApprovalCash" : "paidOnApprovalBank")}`}
                </p>
                {/* a repair cost to take off a subcontractor: on which project, why he declined, what it cost (Sara, 4هـ-2) */}
                {a.kind === "sub_backcharge" && (d.project || d.reason || d.note) && (
                  <p className="text-[12px] text-ink-muted" data-testid="ap-backcharge-why">
                    {[d.project ? `${d.contract ? `${ltr(d.contract)} · ` : ""}${d.project}` : null, d.reason ? t("bcDeclined", { reason: d.reason }) : null, d.note].filter(Boolean).join(" · ")}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {f.canDecide && decide && (
                    <>
                      <Button size="sm" loading={pending} onClick={() => run(() => decide({ approval_id: a.id, decision: "approved" }))}>
                        <Check /> {t("approve")}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-ink-foreground hover:bg-ink-3 hover:text-gypsum" disabled={pending} onClick={() => run(() => decide({ approval_id: a.id, decision: "rejected" }))}>
                        <X /> {t("reject")}
                      </Button>
                    </>
                  )}
                  {a.link && (
                    <Link href={`${base}${a.link}`} className="ms-auto text-[12px] text-ink-muted underline hover:text-gypsum pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                      {t("details")}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </motion.section>
  );
}

function Profit({ f, base }: { f: OwnerFinance; base: string }) {
  const sep = useListSep();
  const t = useTranslations("finance");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const rows = f.profits.slice(0, 10);
  const option = React.useMemo<EChartOption>(() => {
    const c = chartColours();
    return {
      grid: { left: 8, right: 8, top: 30, bottom: 24, containLabel: true },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt.money(v) },
      legend: { top: 0, textStyle: { color: c.muted }, data: [t("expectedProfit"), t("actualProfit")] },
      xAxis: { type: "category", inverse: true, data: rows.map((r) => r.client), axisLabel: { color: c.muted, interval: 0, overflow: "truncate", width: 70 }, axisLine: { lineStyle: { color: c.border } } },
      yAxis: { type: "value", position: "right", axisLabel: { color: c.muted, formatter: (v: number) => fmt.compactMoney(v) }, splitLine: { lineStyle: { color: c.border } } },
      series: [
        { name: t("expectedProfit"), type: "bar", data: rows.map((r) => r.expected ?? 0), itemStyle: { color: c.sand, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
        { name: t("actualProfit"), type: "bar", data: rows.map((r) => ({ value: r.actual, itemStyle: { color: r.losing ? c.danger : c.clay } })), itemStyle: { color: c.clay, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
      ],
    };
  }, [rows, fmt, t]);
  const byService = ["gypsum", "interior", "exterior", "items"]
    .map((s) => {
      const rs = f.profits.filter((r) => r.service === s);
      return { s, revenue: rs.reduce((a, r) => a + r.revenue, 0), expected: rs.reduce((a, r) => a + (r.expected ?? 0), 0), actual: rs.reduce((a, r) => a + r.actual, 0) };
    })
    .filter((x) => x.revenue > 0);
  const [picked, setPicked] = React.useState<number | null>(null);
  const p = picked == null ? null : rows[picked];
  return (
    <motion.section variants={item} className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <h2 className="text-[19px] font-extrabold">{t("profit")}</h2>
      <p className="text-[13px] text-muted-foreground">{t("profitHint")}</p>
      {rows.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">{t("noProjects")}</p>
      ) : (
        <>
          <EChart option={option} height={240} onPick={setPicked} label={t("profit")} />
          {p && <PickedProfit p={p} href={projectHref(p.number, f.links)} base={base} />}
          {f.profits.some((r) => r.losing) && (
            <p className="mt-2 flex gap-2 text-[13px] text-danger">
              <TrendingDown className="size-4 shrink-0" /> {t("losing", { list: f.profits.filter((r) => r.losing).map((r) => r.client).join(sep) })}
            </p>
          )}
          {byService.length > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {byService.map((x) => (
                <div key={x.s} className="rounded-xl bg-surface-sunken/60 p-3 text-[13px]">
                  <p className="font-bold">{tp(`kind_${x.s}`)}</p>
                  <p className="text-muted-foreground">
                    {t("expectedProfit")}: <span className="font-latin tabular-nums">{fmt.money(x.expected)}</span>
                  </p>
                  <p>
                    {t("actualProfit")}: <span className="font-latin font-bold tabular-nums">{fmt.money(x.actual)}</span>
                  </p>
                </div>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] text-subtle-foreground">{t(f.labourHidden ? "profitNoteHidden" : "profitNote")}</p>
        </>
      )}
    </motion.section>
  );
}

const BUCKETS: AgeBucket[] = ["0_30", "31_60", "61_90", "90_plus"];

function Receivables({ f, base }: { f: OwnerFinance; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const max = Math.max(1, ...BUCKETS.map((b) => f.ageing[b]));
  return (
    <motion.section variants={item} className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-extrabold">{t("receivables")}</h2>
        <Link href={`${base}/reports`} className="text-[12px] text-primary underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t("collect")}
        </Link>
      </div>
      <div className="mt-3 grid grid-cols-4 items-end gap-2" style={{ height: 80 }}>
        {BUCKETS.map((b) => (
          <div key={b} className="flex h-full flex-col justify-end gap-1 text-center">
            <div className={cn("rounded-t-md", f.ageing[b] <= 0 ? "bg-border" : b === "0_30" ? "bg-sand" : b === "31_60" ? "bg-clay/60" : "bg-clay")} style={{ height: `${Math.max(4, (f.ageing[b] / max) * 60)}px` }} />
          </div>
        ))}
      </div>
      {/* amounts never shrink under 13 px: in a narrow card they go two a row (Sara, Dec 2026) */}
      <div className="@container mt-1">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] @min-[22rem]:grid-cols-4 @min-[22rem]:text-center">
          {BUCKETS.map((b) => (
            <div key={b} className="min-w-0">
              <p className="text-muted-foreground">{t(`age_${b}`)}</p>
              <p className="font-latin text-[13px] font-bold whitespace-nowrap tabular-nums">{fmt.compactMoney(f.ageing[b])}</p>
            </div>
          ))}
        </div>
      </div>
      <ul className="mt-3 grid gap-1 text-[13px]">
        {f.receivables.slice(0, 5).map((r) => (
          <li key={r.client} className="flex justify-between gap-2 border-t border-border/60 pt-1">
            <span className="truncate">{r.client}</span>
            <span className="font-latin font-bold tabular-nums">{fmt.money(r.outstanding)}</span>
          </li>
        ))}
        {f.receivables.length === 0 && <li className="text-muted-foreground">{t("noReceivables")}</li>}
      </ul>
    </motion.section>
  );
}

/** Success partners' rewards due now (to pay) and expected (paid once their contracts are fully paid). */
function PartnerRewards({ f, base }: { f: OwnerFinance; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  if (!f.rewards || (f.rewards.due <= 0 && f.rewards.expected <= 0)) return null;
  return (
    <motion.section variants={item} className="grid gap-1 rounded-2xl border border-border bg-surface p-5 text-[13px]" data-testid="home-rewards">
      <Link href={`${base}/partners`} className="text-[14px] font-bold hover:text-primary">
        {t("rewardsTitle")}
      </Link>
      <p className="num text-[22px] font-extrabold tabular-nums">{fmt.money(f.rewards.due)}</p>
      <p className="text-muted-foreground">{t("rewardsDue", { n: f.rewards.dueCount, expected: fmt.money(f.rewards.expected) })}</p>
    </motion.section>
  );
}

/** Our team's fixed monthly cost not charged to any project this month (covered by the overhead %). Totals only. */
function TeamCost({ f, base }: { f: OwnerFinance; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  if (!f.teamCost) return null;
  return (
    <motion.section variants={item} className="grid gap-1 rounded-2xl border border-border bg-surface p-5 text-[13px]">
      {f.links.schedule ? (
        <Link href={`${base}/schedule`} className="text-[14px] font-bold hover:text-primary">
          {t("teamIdleTitle")}
        </Link>
      ) : (
        <p className="text-[14px] font-bold">{t("teamIdleTitle")}</p>
      )}
      <p className="num text-[22px] font-extrabold tabular-nums">{fmt.money(f.teamCost.unabsorbed)}</p>
      <p className="text-muted-foreground">{t("teamIdleOf", { allocated: fmt.money(f.teamCost.allocated), monthly: fmt.money(f.teamCost.toDate) })}</p>
      <p className="text-[12px] text-subtle-foreground">{t("teamIdleHint")}</p>
    </motion.section>
  );
}

function Attention({ f, base }: { f: OwnerFinance; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  if (!f.delayed.length && !f.overBudget.length) return null;
  return (
    <motion.section variants={item} className="grid gap-2 rounded-2xl border border-warning/40 bg-warning-soft/50 p-5 text-[13px]">
      {/* a line opens its page only when the viewer may open it (projects.view / costs.view + purchases.view) */}
      {f.delayed.map((d) => (
        <MaybeLink key={d.number} href={f.links.projects ? `${base}/projects/${d.number}` : null}>
          <Clock className="size-4 shrink-0" /> {t("delayed", { client: d.client, days: d.days, progress: d.progress })}
        </MaybeLink>
      ))}
      {f.overBudget.map((o) => (
        <MaybeLink key={o.number} href={f.links.costs ? `${base}/purchases/costs` : null}>
          <AlertTriangle className="size-4 shrink-0" /> {t("overBudget", { client: o.client, n: fmt.number((o.ratio - 1) * 100, 0) })}
        </MaybeLink>
      ))}
    </motion.section>
  );
}

function MaybeLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <p className="flex items-center gap-2">{children}</p>;
  return (
    <Link href={href} className="flex items-center gap-2 hover:underline">
      {children} <ArrowUpLeft className="ms-auto size-3.5 ltr:-scale-x-100" />
    </Link>
  );
}

/** The project picked on the profit chart: opens the contract (quotes.view) or the project (projects.view), else plain. */
function PickedProfit({ p, href, base }: { p: OwnerFinance["profits"][number]; href: string | null; base: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const body = (
    <>
      <span className="font-bold">
        {p.client} · <DocNo>{p.number}</DocNo>
      </span>
      <span>
        {t("revenue")}: {fmt.money(p.revenue)} · {t("actualProfit")}: {fmt.money(p.actual)}
        {p.actualMargin != null && ` (${fmt.number(p.actualMargin, 1)}%)`}
      </span>
    </>
  );
  const cls = "mt-1 flex flex-wrap justify-between gap-2 rounded-xl bg-surface-sunken/60 p-3 text-[13px]";
  return href ? (
    <Link href={`${base}${href}`} className={cn(cls, "hover:bg-surface-sunken")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
