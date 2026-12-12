"use client";
import { useTranslations } from "next-intl";
import { SectionTabs } from "@/components/ui/section-tabs";

/** «المالية» as one section (owner, Dec 2026): collections and profit, invoices, success partners. */
export function financeTabs(permissions: readonly string[]): { href: string; key: "tabOverview" | "tabInvoices" | "tabPartners"; exact?: boolean }[] {
  const finance = permissions.includes("finance.view");
  return [
    ...(finance ? [{ href: "/reports", key: "tabOverview" as const, exact: true }] : []),
    ...(finance ? [{ href: "/invoices", key: "tabInvoices" as const }] : []),
    ...(finance || permissions.includes("marketers.manage") ? [{ href: "/partners", key: "tabPartners" as const }] : []),
  ];
}

export function FinanceTabs({ permissions, basePath }: { permissions: readonly string[]; basePath?: string }) {
  const t = useTranslations("financeTabs");
  const tabs = financeTabs(permissions);
  if (tabs.length < 2) return null;
  return <SectionTabs basePath={basePath} tabs={tabs.map((x) => ({ href: x.href, label: t(x.key), exact: x.exact }))} />;
}
