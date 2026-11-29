"use client";

import { useTranslations } from "next-intl";
import { riyadhYear } from "@/lib/rights";
import { cn } from "@/lib/utils";

/**
 * «جميع الحقوق محفوظة لـ<company> © <year>» (owner, Nov 2026) — the one rights line on every page
 * (app, sign-in, public site, client / partner / subcontractor pages). The name is isolated so a
 * Latin name never reorders the Arabic line.
 */
export function Rights({ name, year = riyadhYear(), className }: { name: string; year?: number; className?: string }) {
  const t = useTranslations("common");
  return <p className={cn("text-center text-[12px]", className)}>{t.rich("rights", { year: String(year), name, n: (c) => <bdi>{c}</bdi> })}</p>;
}
