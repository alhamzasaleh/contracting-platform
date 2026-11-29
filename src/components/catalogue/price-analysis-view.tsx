"use client";
import { ArrowDown, ArrowUp, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { chartColours, EChart, type EChartOption } from "@/components/charts/echart";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { cheapestOverPeriod, priceChanges, priceSeries, priceStats, seasonality, type HistoryPoint } from "@/lib/catalogue/price-analysis";

const PERIODS = ["3", "6", "12", "all"] as const;
type Period = (typeof PERIODS)[number];
const SERIES_TONES = ["clay", "basalt", "success", "danger", "muted"] as const;

const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const monthsBack = (today: string, n: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * One pack's prices over time (owner, Nov 2026): a line per supplier, lowest / highest / average
 * of the period and whether today's price is high, every rise and drop, who was cheapest and —
 * with a year of prices — the months that were cheaper (a reading of the past, never a promise).
 */
export function PackPriceAnalysis({ history, current, vatRegistered, today: todayIn }: { history: HistoryPoint[]; current: number | null; vatRegistered: boolean; today?: string }) {
  const t = useTranslations("catalogue");
  const { fmt } = useFormatter();
  const listSep = useListSep();
  const [period, setPeriod] = React.useState<Period>("12");
  const today = todayIn ?? riyadhToday();
  const first = history.reduce((m, h) => (h.since < m ? h.since : m), today);
  const from = period === "all" ? first : monthsBack(today, Number(period));
  const stats = priceStats(history, { from, today, current, vatRegistered });
  const changes = priceChanges(history, vatRegistered).filter((c) => c.date >= from);
  const cheapest = cheapestOverPeriod(history, { from: from < first ? first : from, to: today, vatRegistered });
  const season = seasonality(history, vatRegistered);
  const supplierName = (s: string | null) => s ?? t("noSupplier");

  const option = React.useMemo<EChartOption>(() => {
    const c = chartColours();
    const series = priceSeries(history, vatRegistered).map((s, i) => {
      const pts = s.points.map((p) => [p.date, p.price] as [string, number]);
      if (pts.length) pts.push([today, pts[pts.length - 1][1]]);
      return {
        name: supplierName(s.supplier),
        type: "line",
        step: "end",
        showSymbol: true,
        symbolSize: 6,
        data: pts.filter(([d]) => d >= from || pts.length === 1),
        lineStyle: { width: 2 },
        color: c[SERIES_TONES[i % SERIES_TONES.length]],
      };
    });
    return {
      animationDuration: 500,
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      legend: { top: 0, textStyle: { color: c.muted } },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt.money(v) },
      xAxis: { type: "time", min: from, max: today, axisLabel: { color: c.muted, hideOverlap: true }, axisLine: { lineStyle: { color: c.border } } },
      yAxis: { type: "value", scale: true, axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.border } } },
      series,
    };
    // supplierName only reads translations
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, vatRegistered, from, today, fmt]);

  if (!history.length) return null;
  return (
    <div className="grid gap-3 px-4 py-3" data-testid="price-analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-bold">{t("analysisTitle")}</p>
        <Segmented name="price-period" value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ value: p, label: p === "all" ? t("periodAll") : t("periodMonths", { n: Number(p) }) }))} />
      </div>
      <p className="text-[12px] text-muted-foreground">{vatRegistered ? t("analysisBeforeVat") : t("analysisWithVat")}</p>
      <EChart option={option} height={220} label={t("analysisTitle")} />
      {stats.count > 0 && (
        <dl className="grid grid-cols-3 gap-2 text-[13px]">
          {(["min", "max", "avg"] as const).map((k) => (
            <div key={k} className="rounded-xl bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted-foreground">{t(`stat_${k}`)}</dt>
              <dd className="font-latin font-bold tabular-nums">{fmt.money(stats[k]!)}</dd>
            </div>
          ))}
        </dl>
      )}
      {stats.verdict && current != null && (
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          {t("currentIs", { v: fmt.money(current) })}
          <Badge tone={stats.verdict === "high" ? "danger" : stats.verdict === "low" ? "success" : "neutral"}>{t(`verdict_${stats.verdict}`)}</Badge>
        </p>
      )}
      {cheapest.length > 0 && (
        <p className="text-[13px]">
          {t("cheapestMost", { name: supplierName(cheapest[0].supplier), days: fmt.number(cheapest[0].days) })}
        </p>
      )}
      {season && (season.cheaper.length > 0 || season.dearer.length > 0) && (
        <p className="flex gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[12px]">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {season.cheaper.length > 0 && t("seasonCheaper", { months: season.cheaper.map((m) => fmt.monthName(m)).join(listSep) })}{" "}
            {season.dearer.length > 0 && t("seasonDearer", { months: season.dearer.map((m) => fmt.monthName(m)).join(listSep) })} {t("seasonNote")}
          </span>
        </p>
      )}
      {changes.length > 0 && (
        <div className="grid gap-1">
          <p className="text-[12px] font-bold text-muted-foreground">{t("changesTitle")}</p>
          <ul className="grid gap-1 text-[13px]" data-testid="price-changes">
            {changes.slice(0, 8).map((c) => (
              <li key={`${c.supplierId}-${c.date}`} className="flex flex-wrap items-center justify-between gap-x-3">
                <span>
                  <span className="font-latin">{fmt.date(c.date)}</span> · {supplierName(c.supplier)}
                </span>
                <span className={`inline-flex items-center gap-1 font-latin tabular-nums ${c.diff > 0 ? "text-danger" : "text-success"}`}>
                  {c.diff > 0 ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
                  {fmt.money(c.from)} ← {fmt.money(c.to)} ({fmt.number(c.percent, 1)}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
