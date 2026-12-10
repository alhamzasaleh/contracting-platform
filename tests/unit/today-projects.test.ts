import { describe, expect, it } from "vitest";
import { todayProjects } from "@/lib/project-file";

const p = (over: Record<string, unknown>) => ({
  id: "x", number: "C-2026-001", client: "ع", service: "gypsum" as const, start_date: "2026-12-01", duration_days: 10,
  status: "accepted" as const, progress: 20, stage: "تركيب", stageStatus: "in_progress" as const, lastVisit: null, newNotes: 0, done: false, ...over,
});

describe("todayProjects", () => {
  it("lists running projects that have started, unvisited and late first", () => {
    const out = todayProjects([
      p({ id: "a", lastVisit: "2026-12-10T06:00:00Z" }),
      p({ id: "b" }),
      p({ id: "c", late: true }),
      p({ id: "d", start_date: "2026-12-20" }),
      p({ id: "e", done: true }),
      p({ id: "f", status: "sent" }),
    ], "2026-12-10");
    expect(out.map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(out.find((x) => x.id === "a")?.visitedToday).toBe(true);
    expect(out.find((x) => x.id === "b")?.visitedToday).toBe(false);
  });
  it("judges today's visit by the Riyadh day", () => {
    // 22:30 UTC on the 9th = 01:30 on the 10th in Riyadh
    expect(todayProjects([p({ lastVisit: "2026-12-09T22:30:00Z" })], "2026-12-10")[0].visitedToday).toBe(true);
    expect(todayProjects([p({ lastVisit: "2026-12-09T20:30:00Z" })], "2026-12-10")[0].visitedToday).toBe(false);
  });
});
