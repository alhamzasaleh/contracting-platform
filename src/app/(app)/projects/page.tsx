import { getTranslations } from "next-intl/server";
import { ProjectsList, ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requireAnyPermission } from "@/lib/auth/session";
import { loadProjects } from "@/lib/data/projects";

/** One list for contracts and projects: drafts and sent contracts with quotes.view, accepted ones with projects.view. */
export default async function ProjectsPage() {
  const session = await requireAnyPermission(["projects.view", "quotes.view"]);
  const t = await getTranslations("projects");
  const field = can(session, "projects.view");
  return (
    <div className="min-w-0">
      <PageHeader title={t("title")} description={t("subtitle")} />
      {(field || (can(session, "purchases.view") && can(session, "costs.view"))) && <ProjectsTabs projects={field} maintenance={field} subs={can(session, "purchases.view") && can(session, "costs.view")} />}
      <ProjectsList projects={await loadProjects(session, { all: can(session, "quotes.view") })} />
    </div>
  );
}
