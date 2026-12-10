import { DashboardView } from "@/components/dashboard/dashboard-view";
import { todayProjects } from "@/lib/project-file";
import { SAMPLE_SHELL } from "../../../sample";
import { SAMPLE_PROJECTS } from "../../../sample-projects";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const now = new Date().toISOString();

/** Home of a field supervisor: «مشاريعي اليوم» (projects.manage without finance.view). */
export default function PreviewHomeField() {
  const list = SAMPLE_PROJECTS.map((p, i) => ({ ...p, start_date: "2026-01-01", lastVisit: i === 0 ? now : p.lastVisit }));
  return (
    <DashboardView
      data={{
        userName: SAMPLE_SHELL.user.name,
        basePath: "/dev/preview",
        finance: null,
        todayProjects: todayProjects(list, today),
        setup: [],
      }}
    />
  );
}
