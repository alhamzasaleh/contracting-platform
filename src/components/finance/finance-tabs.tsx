"use client";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shell/app-shell";
import { SectionTabs } from "@/components/ui/section-tabs";

type Key = "tabOverview" | "tabCash" | "tabVat" | "tabOwner" | "tabInvoices" | "tabPartners";

/**
 * «المالية» as one section (owner, Dec 2026): collections and profit, purchase VAT, invoices, success
 * partners — one title above the tabs on each of their pages (Sara, Dec 2026).
 */
export function financeTabs(permissions: readonly string[], owner = false): { href: string; key: Key; exact?: boolean }[] {
  const finance = permissions.includes("finance.view");
  return [
    ...(finance ? [{ href: "/reports", key: "tabOverview" as const, exact: true }] : []),
    // the bank and the box, and the internal transfer vouchers between them (TR-, cash sheet piece 1)
    ...(finance ? [{ href: "/reports?tab=cash", key: "tabCash" as const }] : []),
    ...(finance && permissions.includes("purchases.view") ? [{ href: "/reports?tab=vat", key: "tabVat" as const }] : []),
    // «جاري المالك»: his own money, the owner alone (piece 5د-1)
    ...(finance && owner ? [{ href: "/reports?tab=owner", key: "tabOwner" as const }] : []),
    ...(finance ? [{ href: "/invoices", key: "tabInvoices" as const }] : []),
    ...(finance || permissions.includes("marketers.manage") ? [{ href: "/partners", key: "tabPartners" as const }] : []),
  ];
}

/** The section's title and tabs; a member with one page of it gets that page's own title. */
export function FinanceTabs({ permissions, basePath, vat = false, owner = false, ownerTab = false, cashTab = false, title }: { permissions: readonly string[]; basePath?: string; /** the purchase-VAT tab is open (/reports?tab=vat) */ vat?: boolean; /** «النقدية» is open (/reports?tab=cash) */ cashTab?: boolean; /** the viewer is the owner («جاري المالك» shown) */ owner?: boolean; /** «جاري المالك» is open */ ownerTab?: boolean; /** the page's own title, when the member has only this page */ title?: string }) {
  const t = useTranslations("financeTabs");
  const tabs = financeTabs(permissions, owner);
  if (tabs.length < 2) return title ? <PageHeader title={title} /> : null;
  return (
    <>
      <PageHeader title={t("title")} />
      <SectionTabs basePath={basePath} activeHref={vat ? "/reports?tab=vat" : ownerTab ? "/reports?tab=owner" : cashTab ? "/reports?tab=cash" : undefined} tabs={tabs.map((x) => ({ href: x.href, label: t(x.key), exact: x.exact }))} />
    </>
  );
}
