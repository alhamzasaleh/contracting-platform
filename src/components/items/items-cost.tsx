"use client";
/** The quote's items with their cost to us and the price to the client (costs.view only). */
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { useUnitText } from "@/components/forms/form-kit";

export type ItemCostLine = { name: string; model: string | null; brand: string | null; unit: string; qty: number; /** his price before VAT (versions saved from Dec 2026) */ costNet?: number; unitCost: number; costTotal: number; price: number; total: number; /** typed by the owner (Dec 2026), with what the formula gave */ manual?: boolean; computed?: number };

export function ItemsCostTable({ lines }: { lines: ItemCostLine[] }) {
  const t = useTranslations("items");
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  const m = (x: number) => <span className="font-latin tabular-nums">{fmt.money(x)}</span>;
  if (!Array.isArray(lines) || !lines.length) return null;
  return (
    <section className="grid gap-2 rounded-2xl border border-border bg-surface p-4" data-testid="items-cost">
      <p className="text-[14px] font-bold">{t("costTitle")}</p>
      {/* phones: one card per line, so the price, the computed price and the profit are seen without scrolling (Sara, Dec 2026) */}
      <ul className="grid gap-2 sm:hidden" data-testid="items-cost-cards">
        {lines.map((l, i) => (
          <li key={i} className={`grid gap-1 rounded-xl border p-3 text-[13px] ${l.manual ? "border-warning/60" : "border-border"}`}>
            <p className="font-medium">
              {/* the name isolated: a name ending in Latin («9U») never runs into the quantity (Sara, Dec 2026) */}
              <bdi>{l.name}</bdi>
              <span className="ms-2 inline-block text-muted-foreground tabular-nums">{l.unit === "lump" ? t("lumpQty") : `${fmt.number(l.qty, Number.isInteger(l.qty) ? 0 : 2)} ${unitText(l.unit)}`}</span>
            </p>
            <p className="flex flex-wrap justify-between gap-x-3"><span className="text-muted-foreground">{t("cost")}</span>{m(l.unitCost)}</p>
            <p className="flex flex-wrap justify-between gap-x-3">
              <span className="text-muted-foreground">{t("priceToClient")}</span>
              <span className="text-end">
                {m(l.price)}
                {l.manual && <span className="block text-[12px] text-muted-foreground">{typeof l.computed === "number" ? t("manualWas", { price: fmt.money(l.computed) }) : t("manualTag")}</span>}
              </span>
            </p>
            <p className="flex flex-wrap justify-between gap-x-3"><span className="text-muted-foreground">{t("lineProfit")}</span>{m(l.total - l.costTotal)}</p>
          </li>
        ))}
      </ul>
      <div className="-mx-1 hidden overflow-x-auto px-1 sm:block">
        <table className="w-full min-w-[560px] text-[13px]">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              <th className="py-1.5 text-start font-medium">{t("name")}</th>
              <th className="py-1.5 ps-3 text-end font-medium">{t("qty")}</th>
              <th className="py-1.5 ps-3 text-end font-medium">{t("cost")}</th>
              <th className="py-1.5 ps-3 text-end font-medium">{t("priceToClient")}</th>
              <th className="py-1.5 ps-3 text-end font-medium">{t("lineProfit")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="py-1.5">
                  {l.name}
                  {l.model && <span className="block font-latin text-[11px] text-muted-foreground" dir="ltr">{l.model}</span>}
                </td>
                <td className="py-1.5 ps-3 text-end tabular-nums">{l.unit === "lump" ? t("lumpQty") : `${fmt.number(l.qty, Number.isInteger(l.qty) ? 0 : 2)} ${unitText(l.unit)}`}</td>
                <td className="py-1.5 ps-3 text-end">{m(l.unitCost)}</td>
                <td className="py-1.5 ps-3 text-end">
                  {m(l.price)}
                  {l.manual && (
                    <span className="block text-[12px] text-muted-foreground" data-testid="items-cost-manual">
                      {typeof l.computed === "number" ? t("manualWas", { price: fmt.money(l.computed) }) : t("manualTag")}
                    </span>
                  )}
                </td>
                <td className="py-1.5 ps-3 text-end">{m(l.total - l.costTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lines.some((l) => typeof l.costNet === "number" && l.unitCost - l.costNet > 0.005) && (
        <p className="text-[12px] text-muted-foreground" data-testid="items-cost-sub-vat">{t("costWithSubVat")}</p>
      )}
    </section>
  );
}
