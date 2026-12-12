import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { SectionTabs } from "@/components/ui/section-tabs";
import { can, requirePermission } from "@/lib/auth/session";
import { catalogueTabs } from "@/lib/catalogue-tabs";
import { createClient } from "@/lib/supabase/server";

export default async function CatalogueLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePermission("catalogue.view");
  const t = await getTranslations("catalogue");
  const costs = can(session, "costs.view");
  // projects handed over (final stage received): actual consumption shows from three on
  let handed = 0;
  if (costs) {
    const supabase = await createClient();
    const { count } = await supabase.from("project_stages").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id).eq("is_final", true).eq("status", "confirmed");
    handed = count ?? 0;
  }
  const tabs = catalogueTabs({ costs, handed }).map((x) => ({ ...x, label: t(x.key), sub: x.sub?.map((s) => ({ ...s, label: t(s.key) })) }));
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <SectionTabs tabs={tabs} />
      {children}
    </div>
  );
}
