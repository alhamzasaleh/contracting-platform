"use client";

import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { subWarranty, type SubWarrantyRow } from "@/lib/subcontractors/link";

/**
 * His warranty on a project (piece 4c): the project's own — the contract's months from the final
 * handover to the client's end. `own` = his page («ضمان أعمالك»), else the staff card («ضمان أعماله»).
 * Nothing on a contract without a warranty.
 */
export function SubWarrantyLine({ w, today, own = false }: { w: SubWarrantyRow | null | undefined; today: string; own?: boolean }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const x = subWarranty(w, today);
  if (!x) return null;
  const who = own ? "Own" : "";
  return (
    <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground" data-testid="sub-warranty">
      <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {x.kind === "before"
          ? t(`warrantyBefore${who}`, { months: x.months })
          : x.kind === "running"
            ? t(`warrantyRunning${who}`, { months: x.months, from: fmt.date(x.from!), until: fmt.date(x.until!) })
            : t(`warrantyEnded${who}`, { until: fmt.date(x.until!) })}
      </span>
    </p>
  );
}
