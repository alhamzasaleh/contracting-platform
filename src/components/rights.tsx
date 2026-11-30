"use client";

import { useTranslations } from "next-intl";
import { riyadhYear } from "@/lib/rights";
import { cn } from "@/lib/utils";

/**
 * «جميع الحقوق محفوظة لـ Last Coat © <year>» (owner, Nov 2026) — the one rights line on every page
 * (app, sign-in, public site, client / partner / subcontractor pages). The name is the brand,
 * written in English (`app.name`), after «جميع الحقوق محفوظة», isolated so it never reorders the
 * Arabic line.
 */
export function Rights({ year = riyadhYear(), className }: { year?: number; className?: string }) {
  const t = useTranslations("common");
  const tApp = useTranslations("app");
  return (
    <p className={cn("text-center text-[12px]", className)}>
      {t.rich("rights", { year: String(year), name: tApp("name"), n: (c) => <bdi dir="ltr">{c}</bdi> })}
    </p>
  );
}
