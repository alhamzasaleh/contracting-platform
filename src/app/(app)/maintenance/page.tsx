import { getTranslations } from "next-intl/server";
import { MaintenanceView } from "@/components/projects/maintenance-view";
import { ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requirePermission } from "@/lib/auth/session";
import { loadMaintenance } from "@/lib/data/maintenance";
import { extendSubLink } from "@/app/(app)/purchases/actions";
import { cancelBackcharge, createMaintenance, decideBackcharge, forwardMaintenance, offerSubOrder, priceExtraWork, recordBackcharge, sendExtraWork, updateMaintenance, withdrawForward, withdrawSubOrder } from "./actions";

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ r?: string; contract?: string }> }) {
  const session = await requirePermission("projects.view");
  const t = await getTranslations("maintenance");
  const { r, contract } = await searchParams;
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProjectsTabs subs={can(session, "purchases.view") && can(session, "costs.view")} />
      <MaintenanceView data={await loadMaintenance(session)} focus={r ?? null} contract={typeof contract === "string" && /^C-\d{4}-\d{3,6}$/.test(contract) ? contract : null} actions={{ update: updateMaintenance, create: createMaintenance, forward: forwardMaintenance, withdraw: withdrawForward, extendLink: extendSubLink, recordBackcharge, decideBackcharge, cancelBackcharge, priceExtra: priceExtraWork, sendExtra: sendExtraWork, offerOrder: offerSubOrder, withdrawOrder: withdrawSubOrder }} />
    </div>
  );
}
