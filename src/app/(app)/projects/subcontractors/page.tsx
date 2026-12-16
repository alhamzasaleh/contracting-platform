import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { SubList } from "@/components/subcontractors/sub-list";
import { can, requirePermission } from "@/lib/auth/session";
import { loadSubcontractors } from "@/lib/data/subcontractors";
import { saveSubcontractor, findSubByPhone } from "../../purchases/actions";

/**
 * «مقاولو الباطن» under «المشاريع» (owner, Dec 2026: they work on the projects, not in purchasing —
 * piece 3, Abdulaziz's sheet). Amounts: purchases.view + costs.view, as before; a field supervisor sees
 * his projects' subcontractors (who and how far) in the project file.
 */
export default async function SubcontractorsListPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const session = await requirePermission("purchases.view");
  if (!can(session, "costs.view")) redirect("/projects");
  const t = await getTranslations("subs");
  const { view } = await searchParams;
  return (
    <div className="min-w-0">
      <PageHeader title={t("listTitle")} description={t("listSub")} />
      <ProjectsTabs projects={can(session, "projects.view") || can(session, "quotes.view")} map={can(session, "projects.view")} maintenance={can(session, "projects.view")} subs />
      <SubList data={await loadSubcontractors(session)} actions={{ saveSub: saveSubcontractor, findPhone: findSubByPhone }} initialView={view === "owed" || view === "review" || view === "stopped" ? view : "all"} />
    </div>
  );
}
