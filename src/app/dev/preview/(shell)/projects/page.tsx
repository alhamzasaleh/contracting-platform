import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { ProjectsList, ProjectsTabs } from "@/components/projects/project-views";
import type { ProjectListItem } from "@/lib/data/projects";
import { SAMPLE_PROJECTS } from "../../sample-projects";

/** the list also holds drafts, contracts with the client and a cancelled one (quotes.view) */
const LIST: ProjectListItem[] = [
  ...SAMPLE_PROJECTS.map((p) => ({ ...p, status: "accepted" as const })),
  { id: "k5", number: "C-2026-008", client: "عبدالله العتيبي", title: "فيلا حي النرجس", service: "interior", start_date: "2026-12-14", duration_days: 10, status: "sent", progress: 0, stage: null, stageStatus: null, lastVisit: null, newNotes: 0, done: false },
  { id: "k6", number: "C-2026-009", client: "سارة القحطاني", service: "gypsum", start_date: "2026-12-20", duration_days: 12, status: "draft", progress: 0, stage: null, stageStatus: null, lastVisit: null, newNotes: 0, done: false },
  { id: "k7", number: "C-2026-010", client: "نايف الدوسري", service: "exterior", start_date: "2026-11-10", duration_days: 8, status: "cancelled", progress: 0, stage: null, stageStatus: null, lastVisit: null, newNotes: 0, done: false },
];

export default async function P() {
  const t = await getTranslations("projects");
  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProjectsTabs base="/dev/preview" subs />
      <ProjectsList projects={LIST} base="/dev/preview" />
    </>
  );
}
