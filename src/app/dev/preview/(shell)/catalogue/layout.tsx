import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { SectionTabs } from "@/components/ui/section-tabs";
import { catalogueTabs } from "@/lib/catalogue-tabs";

export default async function PreviewCatalogueLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("catalogue");
  const tabs = catalogueTabs({ costs: true, handed: 3 }).map((x) => ({ ...x, label: t(x.key), sub: x.sub?.map((s) => ({ ...s, label: t(s.key) })) }));
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <SectionTabs basePath="/dev/preview" tabs={tabs} />
      {children}
    </div>
  );
}
