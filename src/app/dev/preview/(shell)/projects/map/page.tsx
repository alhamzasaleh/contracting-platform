import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { ProjectsTabs } from "@/components/projects/project-views";
import { ProjectsMapView } from "@/components/projects/projects-map";
import { SAMPLE_PROJECTS } from "../../../sample-projects";

export default async function P() {
  const t = await getTranslations("maps");
  return (
    <>
      <PageHeader title={t("projectsMap")} description={t("projectsMapSub")} />
      <ProjectsTabs base="/dev/preview" subs />
      <ProjectsMapView projects={SAMPLE_PROJECTS} base="/dev/preview" canSetSite />
    </>
  );
}
