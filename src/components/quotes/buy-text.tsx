"use client";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { useUnitText } from "@/components/forms/form-kit";
import type { BuyPart } from "@/lib/quotes/materials";

/** 18 → "18", 3.6 → "3.6", 0.333 → "0.33" */
export function useQtyNumber() {
  const { fmt } = useFormatter();
  return React.useCallback((x: number) => fmt.number(x, Number.isInteger(x) ? 0 : Number.isInteger(x * 10) ? 1 : 2), [fmt]);
}

/**
 * «عبوتين × 18 لتر + عبوة وحدة × 4 لتر» — what to buy, with units, in the reader's language; a whole
 * count of a counted unit takes its plural (Sara, Dec 2026: «2 عبوة», «5 عبوة»).
 */
export function useBuyText() {
  const t = useTranslations("engine");
  const unitText = useUnitText();
  const qn = useQtyNumber();
  return React.useCallback(
    (parts: BuyPart[]) =>
      parts
        .map((p) => {
          const counted = Number.isInteger(p.count) && t.has(`count_${p.unit}`) ? t(`count_${p.unit}`, { n: p.count }) : null;
          if (p.size != null) return counted ? t("buyPartCounted", { counted, size: qn(p.size), sizeUnit: unitText(p.sizeUnit) }) : t("buyPart", { count: qn(p.count), unit: unitText(p.unit), size: qn(p.size), sizeUnit: unitText(p.sizeUnit) });
          return counted ?? t("buyCount", { count: qn(p.count), unit: unitText(p.unit) });
        })
        .join(" + "),
    [t, unitText, qn],
  );
}
