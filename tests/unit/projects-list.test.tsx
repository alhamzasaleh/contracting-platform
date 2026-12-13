import { describe, expect, it, vi } from "vitest";
import { ProjectsList, projectGroup } from "@/components/projects/project-views";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { SAMPLE_PROJECTS } from "@/app/dev/preview/sample-projects";
import { render } from "./helpers/render";
import { MONEY_TEXT } from "./helpers/money-text";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/projects", useSearchParams: () => new URLSearchParams() }));

const base = SAMPLE_PROJECTS[0];

/** One list for contracts and projects (owner, Dec 2026). */
describe("projects list", () => {
  it("groups by the contract's state", () => {
    expect(projectGroup({ status: "draft", done: false })).toBe("draft");
    expect(projectGroup({ status: "sent", done: false })).toBe("sent");
    expect(projectGroup({ status: "cancelled", done: false })).toBe("cancelled");
    expect(projectGroup({ status: "accepted", done: false })).toBe("running");
    expect(projectGroup({ status: "accepted", done: true })).toBe("warranty");
    expect(projectGroup({ done: false })).toBe("running");
  });
  it("opens on the running projects, offers the other states, and shows no progress for a draft", () => {
    const html = render(<ProjectsList projects={[base, { ...base, id: "d", number: "C-2026-099", status: "draft" }]} />);
    expect(html).toContain("قيد التنفيذ");
    expect(html).toContain("مسودات");
    expect(html).not.toContain("C-2026-099"); // filtered to running on open
  });
  it("a list of one state has no filter", () => {
    const html = render(<ProjectsList projects={[base]} />);
    expect(html).not.toContain('role="radiogroup"');
  });
  it("the field home lists today's projects with the visit state", () => {
    const html = render(
      <DashboardView data={{ userName: "م", finance: null, setup: [], todayProjects: [{ ...base, visitedToday: false, late: true }] }} />,
    );
    expect(html).toContain('data-testid="today-projects"');
    expect(html).toContain("ما فيه زيارة اليوم");
    expect(html).toContain(`/projects/${base.number}`);
  });
  it("says so when nothing runs today", () => {
    const html = render(<DashboardView data={{ userName: "م", finance: null, setup: [], todayProjects: [] }} />);
    expect(html).toContain("ما عندك مشاريع جارية اليوم.");
  });
  it("a home without finance.view shows no money figure (Sara, Dec 2026)", () => {
    const html = render(<DashboardView data={{ userName: "م", finance: null, setup: [], todayProjects: [] }} />);
    expect(html).not.toMatch(MONEY_TEXT);
    expect(html).not.toMatch(/المرحلة \d/);
  });
});

import { matchesProject } from "@/components/projects/project-views";
describe("projects list search (Sara, Dec 2026)", () => {
  const p = { client: "أبو محمد العتيبي", title: "فيلا النرجس", number: "C-2026-004" };
  it("finds by client, project name or number, whatever the spelling of alef / teh marbuta", () => {
    expect(matchesProject(p, "ابو محمد")).toBe(true);
    expect(matchesProject(p, "النرجسه")).toBe(false);
    expect(matchesProject(p, "فيلا النرجس")).toBe(true);
    expect(matchesProject(p, "2026-004")).toBe(true);
    expect(matchesProject(p, "C-2026-005")).toBe(false);
    expect(matchesProject(p, "  ")).toBe(true);
    // an Arabic keyboard on the iPad types ٢٠٢٦
    expect(matchesProject(p, "٢٠٢٦-٠٠٤")).toBe(true);
    expect(matchesProject(p, "۲۰۲۶")).toBe(true);
  });
  it("the search box shows once the list is long", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...base, id: `p${i}`, number: `C-2026-0${10 + i}` }));
    expect(render(<ProjectsList projects={many} />)).toContain('data-testid="projects-search"');
    expect(render(<ProjectsList projects={[base]} />)).not.toContain('data-testid="projects-search"');
  });
});
