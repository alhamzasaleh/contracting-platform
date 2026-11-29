"use client";
import { Scale } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import type { SupplierComparison } from "@/lib/catalogue/price-analysis";

/**
 * What a project buys, against today's supplier prices (costs.view): per material the preferred
 * supplier vs the cheapest, and what buying each from its cheapest supplier would save.
 */
export function SupplierComparisonCard({ data, compact = false, remaining = false }: { data: SupplierComparison; compact?: boolean; remaining?: boolean }) {
  const t = useTranslations("purchases");
  const { fmt } = useFormatter();
  const sep = useListSep();
  const rows = data.items.filter((r) => r.cheapest);
  if (!rows.length) return null;
  const dearer = rows.filter((r) => r.saving > 0);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const over = (x: { validUntil?: string | null } | null) => (x?.validUntil && x.validUntil < today ? ` (${t("compareQuoteOver")})` : "");
  return (
    <section className={`grid gap-2 rounded-2xl border border-border bg-surface ${compact ? "p-4" : "p-5"}`} data-testid="supplier-comparison">
      <p className="flex items-center gap-2 text-[14px] font-bold">
        <Scale className="size-4 text-primary" /> {t("compareTitle")}
      </p>
      <p className="text-[12px] text-muted-foreground">{remaining ? t("compareHintLeft") : t("compareHint")}</p>
      <ul className="grid gap-1.5 text-[13px]">
        {rows.map((r) => (
          <li key={r.key} className="grid gap-0.5 border-b border-border pb-1.5 last:border-0">
            <span className="min-w-0 truncate font-medium">{r.label}</span>
            <span className="flex flex-wrap justify-between gap-x-3 text-[12px] text-muted-foreground">
              <span>
                {r.preferred ? t("comparePreferred", { name: r.preferred.supplier ?? "—", v: fmt.money(r.preferred.price) }) + over(r.preferred) : t("compareNoPreferred")}
              </span>
              <span className={r.saving > 0 ? "font-bold text-success" : undefined}>
                {r.saving > 0
                  ? t("compareCheaper", { name: r.cheapest!.supplier ?? "—", v: fmt.money(r.cheapest!.price), saving: fmt.money(r.saving) }) + over(r.cheapest)
                  : t("compareIsCheapest", { name: r.cheapest!.supplier ?? "—", v: fmt.money(r.cheapest!.price) }) + over(r.cheapest)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {dearer.length > 0 ? (
        <p className="rounded-xl bg-success-soft px-3 py-2 text-[13px] text-success" data-testid="split-saving">
          {t("compareSplit", { saving: fmt.money(data.splitSaving), suppliers: data.suppliers.join(sep) })}
        </p>
      ) : (
        <p className="text-[12px] text-muted-foreground">{t("compareAllBest")}</p>
      )}
      {data.uncompared > 0 && <p className="text-[12px] text-muted-foreground">{t("compareUncompared", { n: fmt.number(data.uncompared) })}</p>}
    </section>
  );
}
