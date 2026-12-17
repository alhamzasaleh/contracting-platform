"use client";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { useUnitText } from "@/components/forms/form-kit";

/** what a supply-only order delivers — names and quantities, never prices */
export type SupplyItemRow = { name: string; model?: string | null; brand?: string | null; unit: string; qty: number };

/**
 * The items of a supply-only order to check one by one (Sara, round 2): the supervisor before sending
 * the delivery, the client before signing for it. Read only, no prices, readable at arm's length.
 */
export function SupplyItems({ items, hint }: { items: SupplyItemRow[]; hint?: string }) {
  const t = useTranslations("items");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  if (!items.length) return null;
  return (
    <div className="grid gap-1.5" data-testid="supply-items">
      {hint && <p className="text-[13px] font-semibold">{hint}</p>}
      <ul className="grid divide-y divide-border rounded-2xl border border-border bg-surface">
        {items.map((it, i) => (
          <li key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-[14px]">
            <span className="min-w-0">
              {it.name}
              {(it.brand || it.model) && <span className="text-muted-foreground"> · {[it.brand, it.model].filter(Boolean).join(" ")}</span>}
            </span>
            <span className="shrink-0 whitespace-nowrap font-semibold">
              {it.unit === "lump" ? t("lumpQty") : <><span className="font-latin tabular-nums">{fmt.number(it.qty)}</span> {unitText(it.unit)}</>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
