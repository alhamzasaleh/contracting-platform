import { PageHeader } from "@/components/shell/app-shell";
import { ProjectsTabs } from "@/components/projects/project-views";
import { ProjectsMapView } from "@/components/projects/projects-map";
import { SAMPLE_PROJECTS } from "../../../sample-projects";

export default function P() {
  return (
    <>
      <PageHeader title="خريطة المشاريع" />
      <ProjectsTabs base="/dev/preview" />
      <ProjectsMapView projects={SAMPLE_PROJECTS} base="/dev/preview" canSetSite />
    </>
  );
}
